/**
 * Task assignment, submission and review rules.
 *
 * Every threshold here is business policy rather than a constant of nature, so
 * each is env-overridable — the values below are the defaults the requirements
 * specify, not a hardcoded ceiling. A malformed override falls back to the
 * default and says so rather than silently disabling the rule.
 */

import { logger } from '../utils/logger';
import { isSameZonedDay, zonedDayEndInstant, zonedDayStart } from './workingHours';

const readNumber = (name: string, fallback: number, min: number, max: number): number => {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;

  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    logger.warn(`${name}="${raw}" is not a number in ${min}..${max}; using ${fallback}`);
    return fallback;
  }
  return parsed;
};

/**
 * Assigned hours on a single day beyond which a team member is considered full.
 * `TASK_DAILY_HOUR_CAP`, default 6.
 */
export const dailyHourCap = (): number => readNumber('TASK_DAILY_HOUR_CAP', 6, 1, 24);

/** Shown verbatim when an assignment would exceed the cap for today. */
export const FULLY_LOADED_MESSAGE = 'This team member is fully loaded for today.';

/**
 * How long a reviewer has to respond once work enters review.
 * `TASK_REVIEW_SLA_HOURS`, default 24.
 */
export const reviewSlaHours = (): number => readNumber('TASK_REVIEW_SLA_HOURS', 24, 1, 720);

/**
 * Grace after the due date during which a submission is still on time and needs
 * no explanation. `TASK_SUBMISSION_GRACE_MINUTES`, default 0 — the requirement
 * asks for the window to be configurable, not for one to be granted by default.
 */
export const submissionGraceMinutes = (): number =>
  readNumber('TASK_SUBMISSION_GRACE_MINUTES', 0, 0, 10_080);

/** Deadline for reviewer feedback, from the moment work entered review. */
export const reviewDeadlineFrom = (enteredReviewAt: Date): Date =>
  new Date(enteredReviewAt.getTime() + reviewSlaHours() * 60 * 60 * 1000);

/**
 * The instant a task is actually due.
 *
 * Due dates are entered as a calendar day — `<input type="date">` on every task
 * form — and stored as that day's UTC midnight. Comparing `now > dueDate`
 * therefore made a task overdue at the *start* of its due date rather than the
 * end: a task due tomorrow was already late by tomorrow morning, and one due
 * today was late all day. That is the reported "a task due tomorrow shows as
 * delayed".
 *
 * A stored midnight is read as "the whole of that day", so the deadline is the
 * last instant of that day in the organisation's zone. A due date carrying a
 * real time of day is left exactly as it was given — somebody meant that time.
 */
export const taskDeadline = (dueDate: Date | string, timeZone: string): Date => {
  const due = new Date(dueDate);

  // A date-only value round-trips through UTC midnight. Anything else is a
  // deliberate time and is honoured verbatim.
  const isDateOnly =
    due.getUTCHours() === 0 &&
    due.getUTCMinutes() === 0 &&
    due.getUTCSeconds() === 0 &&
    due.getUTCMilliseconds() === 0;

  if (!isDateOnly) return due;

  // The last instant of that calendar day in the organisation's zone. Read as a
  // UTC calendar day, which is how the date-only value was written.
  return zonedDayEndInstant(due, timeZone);
};

/** Has the task's deadline passed? False when it has no due date at all. */
export const isPastDue = (
  dueDate: Date | string | null | undefined,
  timeZone: string,
  now: Date = new Date(),
): boolean => {
  if (!dueDate) return false;
  return now > taskDeadline(dueDate, timeZone);
};

/**
 * Is a submission late? True only once the due date plus the grace window has
 * passed — that is the point at which the assignee owes a reason.
 */
export const isSubmissionLate = (
  dueDate: Date | null | undefined,
  submittedAt: Date,
  timeZone: string,
): boolean => {
  if (!dueDate) return false;
  const deadline = new Date(
    taskDeadline(dueDate, timeZone).getTime() + submissionGraceMinutes() * 60 * 1000,
  );
  return submittedAt > deadline;
};

/**
 * Bounds of the organisation's calendar day that `date` falls in.
 *
 * Read in the organisation's zone rather than the server's, for the same reason
 * attendance is: a UTC-hosted server serving an India-based team would otherwise
 * treat "a day" as 05:30 to 05:30, straddling two working days and counting
 * hours against the wrong one.
 */
export const dayBounds = (date: Date, timeZone: string): { start: Date; end: Date } => {
  const start = zonedDayStart(date, timeZone);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return { start, end };
};

/** Is `date` the same organisation-local day as now? The cap only bites for today. */
export const isToday = (date: Date, timeZone: string, now: Date = new Date()): boolean =>
  isSameZonedDay(date, now, timeZone);

/**
 * The day a task loads: the day the work is scheduled for.
 *
 * An explicit assign date wins, because that is someone saying which day the
 * work is for. Absent one, the due date is that day — a task due next Friday is
 * Friday's work, not today's. Only when neither is given does it fall to today.
 *
 * This is what the daily cap was getting wrong. The due date was never consulted
 * here: a create that sent only `dueDate` (which two of the three task-creation
 * screens do) had its assign date collapsed to today before the cap was checked,
 * so scheduling anything for a future day was refused with "fully loaded for
 * today" — and then stored loading today as well, so the error compounded with
 * every task booked ahead.
 */
export const scheduledDayFor = (
  assignDate: Date | null,
  dueDate: Date | null,
  now: Date = new Date(),
): Date => assignDate ?? dueDate ?? now;

/**
 * The longest span the cap will spread work over. A task due in three years is
 * a data-entry slip rather than a three-year task, and walking its span day by
 * day would cost more than the answer is worth. Beyond this the work is treated
 * as landing on its start day, where it is visible.
 */
export const MAX_SPAN_DAYS = 366;

/**
 * Every working day a task occupies.
 *
 * A task with an assign date and a later due date is not one day's work booked
 * on one day — it is work spread over the days between them. Charging the whole
 * estimate to a single day is wrong in both directions: it blocks that day
 * against other work, and it leaves the rest of the span looking free.
 *
 * Weekends are skipped, so work scheduled Friday to Monday lands on Friday and
 * Monday rather than being diluted across four days, two of which nobody works.
 * Public holidays are not, because they live in the database and this stays a
 * pure function — the effect is that a span containing a holiday spreads
 * slightly thinner than it truly should, which understates the load rather than
 * overstating it, and so never refuses work it should have allowed.
 *
 * A span that is entirely weekend still returns its start day: work booked for
 * a Saturday is unusual, but it is real and has to be counted somewhere.
 */
export const scheduledDaysFor = (
  assignDate: Date | null,
  dueDate: Date | null,
  timeZone: string,
  now: Date = new Date(),
): Date[] => {
  const start = zonedDayStart(assignDate ?? dueDate ?? now, timeZone);
  const rawEnd = zonedDayStart(dueDate ?? assignDate ?? now, timeZone);

  // A due date before the assign date is a mistake somewhere upstream; the work
  // is charged to the day it starts rather than to a negative span.
  const end = rawEnd < start ? start : rawEnd;

  const days: Date[] = [];
  for (
    const cursor = new Date(start);
    cursor <= end && days.length < MAX_SPAN_DAYS;
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  ) {
    const weekday = cursor.getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    days.push(new Date(cursor));
  }

  return days.length > 0 ? days : [start];
};

/** What a task charges to each day of its span. */
export const dailyShareFor = (estimatedHours: number, spanDays: number): number =>
  spanDays > 0 ? estimatedHours / spanDays : estimatedHours;
