/**
 * How far into the past — and, for emergency types, how far into the future — a
 * leave request may be dated.
 *
 * `leaveType` is a free string on the Leave model — the available types are data,
 * seeded per-department into LeavePolicy — so these rules match on the normalised
 * type name rather than an enum.
 *
 * Policy:
 *   - A PLANNED absence needs notice. It cannot start before today, and it
 *     cannot start sooner than `PLANNED_NOTICE_DAYS` from now: leave you knew
 *     about is leave your team can be told about. Casual leave used to be
 *     backdatable by two days; the current requirement withdraws that, because a
 *     planned absence taken first and filed afterwards is not planned.
 *   - An EMERGENCY is the exception, and only an emergency. SOS and Critical may
 *     be dated yesterday or today — that is what makes them emergencies — and
 *     SOS is additionally capped a day ahead in the other direction: an
 *     emergency dated three weeks out is not an emergency, and routing it
 *     through the auto-approving SOS path would let it skip approval entirely.
 *
 * The rules constrain only the START of the range. `maxConsecutiveDays` on the
 * policy governs length.
 */

interface LeaveWindow {
  /** Whole days the start date may precede today. */
  backdateDays: number;
  /**
   * Whole days of notice required before the absence starts. 0 for the
   * emergency types, which by definition cannot give any.
   */
  noticeDays: number;
  /** Whole days the start date may follow today; Infinity for no limit. */
  forwardDays: number;
}

const NO_FORWARD_LIMIT = Number.POSITIVE_INFINITY;

/**
 * Notice a planned absence must give. Applying on the 10th, the earliest start
 * is the 13th.
 *
 * Env-overridable because it is a policy number rather than a fact: a malformed
 * value falls back to the default rather than silently disabling the rule.
 */
export const PLANNED_NOTICE_DAYS = ((): number => {
  const raw = process.env.LEAVE_PLANNED_NOTICE_DAYS;
  if (raw === undefined || raw.trim() === '') return 3;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 60 ? parsed : 3;
})();

/**
 * Explicit aliases per rule. The same seeded policy reaches us as `casual`,
 * `Casual Leave`, or `casual-leave`, so normalisation strips case and separators
 * — but matching stays an exact lookup against this list, never a substring or
 * prefix test. A `startsWith('sos')` shortcut would silently capture any future
 * unrelated type that happens to share the prefix.
 */
const WINDOW_BY_ALIAS: Record<string, LeaveWindow> = {};

const defineWindow = (aliases: string[], window: LeaveWindow): void => {
  for (const alias of aliases) WINDOW_BY_ALIAS[alias] = window;
};

// The emergency types, and only these. Datable to yesterday because that is
// what an emergency looks like when it is filed: the thing happened, then it was
// reported. SOS is additionally capped a day ahead — an emergency scheduled
// three weeks out is a plan.
defineWindow(
  ['sos', 'sosleave', 'emergency', 'emergencyleave', 'medical', 'medicalleave'],
  { backdateDays: 1, noticeDays: 0, forwardDays: 1 },
);

defineWindow(
  ['critical', 'criticalleave'],
  { backdateDays: 1, noticeDays: 0, forwardDays: NO_FORWARD_LIMIT },
);

/**
 * Applied when the leave type matches no alias above — every planned type:
 * casual, sick, earned, paid, unpaid, grace, and anything a policy adds later.
 *
 * Defaulting this way is deliberate. A new absence type invented in a policy
 * gets the strict rule rather than the permissive one, so forgetting to list it
 * here cannot quietly open a backdating hole.
 */
const DEFAULT_WINDOW: LeaveWindow = {
  backdateDays: 0,
  noticeDays: PLANNED_NOTICE_DAYS,
  forwardDays: NO_FORWARD_LIMIT,
};

const normalizeLeaveType = (leaveType: unknown): string =>
  typeof leaveType === 'string' ? leaveType.trim().toLowerCase().replace(/[\s_-]+/g, '') : '';

/** The dating window that applies to this leave type. */
export const leaveWindowFor = (leaveType: unknown): LeaveWindow =>
  WINDOW_BY_ALIAS[normalizeLeaveType(leaveType)] ?? DEFAULT_WINDOW;

/** Whole days a leave of this type may be backdated. */
export const backdateAllowanceDays = (leaveType: unknown): number =>
  leaveWindowFor(leaveType).backdateDays;

/** Whole days of notice this leave type must give. 0 for the emergency types. */
export const noticeRequiredDays = (leaveType: unknown): number =>
  leaveWindowFor(leaveType).noticeDays;

/**
 * Today as a date-only value (UTC midnight). Callers pass the ORGANISATION's
 * today (services/orgClock); the server-local fallback exists only for callers
 * that have no clock to hand, and is wrong for a UTC-hosted India deployment
 * between 00:00 and 05:30 IST.
 */
const dateOnlyToday = (today?: Date): Date => {
  if (today) return new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
};

const plusDays = (day: Date, days: number): Date => new Date(day.getTime() + days * 86_400_000);

/**
 * The earliest date this leave type may start, as `YYYY-MM-DD`.
 *
 * Served to the client so the date picker's `min` matches the rule the server
 * enforces, instead of each side carrying its own copy of the arithmetic.
 */
export const earliestStartDateFor = (leaveType: unknown, today?: Date): string => {
  const window = leaveWindowFor(leaveType);
  const day = plusDays(dateOnlyToday(today), window.noticeDays > 0 ? window.noticeDays : -window.backdateDays);
  return day.toISOString().slice(0, 10);
};

/**
 * Validate the date range of a leave request. Returns an error message, or null
 * when the range is acceptable. `start`/`end` are date-only values (UTC
 * midnight); `today` is the organisation's today.
 */
export const validateLeaveDates = (
  start: Date,
  end: Date,
  leaveType: unknown,
  today?: Date,
): string | null => {
  if (end < start) {
    return 'End date cannot be before start date';
  }

  const { backdateDays, noticeDays, forwardDays } = leaveWindowFor(leaveType);
  const base = dateOnlyToday(today);

  if (start < plusDays(base, -backdateDays)) {
    return backdateDays === 0
      ? 'This absence type cannot be applied for a past date'
      : `This absence type can only be backdated up to ${backdateDays} day${backdateDays === 1 ? '' : 's'}`;
  }

  // Notice. A planned absence has to be filed before it starts, far enough
  // ahead that the work can be covered; the emergency types carry noticeDays 0
  // and skip this entirely, which is the whole distinction between them.
  if (noticeDays > 0 && start < plusDays(base, noticeDays)) {
    return `A planned absence needs ${noticeDays} day${noticeDays === 1 ? '' : 's'} notice — `
      + `the earliest start date is ${earliestStartDateFor(leaveType, today)}. `
      + 'For an emergency, use SOS or Critical.';
  }

  if (Number.isFinite(forwardDays)) {
    // The ceiling is the END of the last permitted day, so a request dated later
    // that same day is still inside the window.
    const ceiling = plusDays(base, forwardDays + 1);
    if (start >= ceiling) {
      return forwardDays === 1
        ? 'This leave type can only be applied for today or tomorrow'
        : `This leave type can only be applied up to ${forwardDays} day${forwardDays === 1 ? '' : 's'} ahead`;
    }
  }

  return null;
};
