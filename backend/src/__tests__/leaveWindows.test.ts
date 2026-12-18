/**
 * When an absence may be dated.
 *
 * The rule the report asks for: a planned absence needs notice and cannot be
 * backdated at all; an emergency can be dated to a day already past, because
 * that is what makes it an emergency. Which type it is decides which rule
 * applies, and nothing else does.
 */
import {
  PLANNED_NOTICE_DAYS,
  backdateAllowanceDays,
  earliestStartDateFor,
  noticeRequiredDays,
  validateLeaveDates,
} from '../constants/leaveWindows';

/** The date-only value (UTC midnight) `days` from today — how leave dates are stored and measured. */
const day = (days: number): Date => {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + days));
};

describe('the planned-absence notice period', () => {
  it('is three days by default', () => {
    expect(PLANNED_NOTICE_DAYS).toBe(3);
  });

  it.each(['casual', 'sick', 'earned', 'paid', 'unpaid', 'grace'])(
    'applies to %s',
    (type) => {
      expect(noticeRequiredDays(type)).toBe(PLANNED_NOTICE_DAYS);
    },
  );

  it('applies to a type nobody has listed, rather than letting it through', () => {
    // The strict rule is the default on purpose: a category invented in a policy
    // must not quietly get the permissive treatment.
    expect(noticeRequiredDays('sabbatical')).toBe(PLANNED_NOTICE_DAYS);
  });

  it('refuses a planned absence starting sooner than the notice period', () => {
    // Today is the 10th, so the 12th is too soon; this is the reported case.
    expect(validateLeaveDates(day(2), day(2), 'casual')).toMatch(/notice/i);
  });

  it('accepts one starting exactly at the notice boundary', () => {
    expect(validateLeaveDates(day(PLANNED_NOTICE_DAYS), day(PLANNED_NOTICE_DAYS), 'casual')).toBeNull();
  });

  it('accepts one further out still', () => {
    expect(validateLeaveDates(day(30), day(32), 'casual')).toBeNull();
  });

  it('refuses a past date outright', () => {
    // Casual used to be backdatable by two days. That is withdrawn: an absence
    // taken first and filed afterwards was never planned.
    expect(backdateAllowanceDays('casual')).toBe(0);
    expect(validateLeaveDates(day(-1), day(-1), 'casual')).toMatch(/past date/i);
  });
});

describe('the emergency exception', () => {
  it.each(['sos', 'critical'])('lets %s be dated yesterday', (type) => {
    expect(validateLeaveDates(day(-1), day(-1), type)).toBeNull();
  });

  it.each(['sos', 'critical'])('lets %s be dated today', (type) => {
    expect(validateLeaveDates(day(0), day(0), type)).toBeNull();
  });

  it.each(['sos', 'critical'])('asks %s for no notice at all', (type) => {
    expect(noticeRequiredDays(type)).toBe(0);
  });

  it('still caps SOS a day ahead — an emergency three weeks out is a plan', () => {
    expect(validateLeaveDates(day(21), day(21), 'sos')).toMatch(/today or tomorrow/i);
  });

  it('does not cap Critical in the forward direction', () => {
    expect(validateLeaveDates(day(21), day(21), 'critical')).toBeNull();
  });

  it('matches the type exactly, never by prefix', () => {
    // `sosomething` must not inherit the SOS exception.
    expect(noticeRequiredDays('sosomething')).toBe(PLANNED_NOTICE_DAYS);
  });
});

describe('earliestStartDateFor', () => {
  const iso = (d: Date) => d.toISOString().slice(0, 10);

  it('is the notice boundary for a planned type', () => {
    expect(earliestStartDateFor('casual')).toBe(iso(day(PLANNED_NOTICE_DAYS)));
  });

  it('is the backdating boundary for an emergency type', () => {
    expect(earliestStartDateFor('sos')).toBe(iso(day(-1)));
  });
});

describe('range sanity, whatever the type', () => {
  it('refuses an end before the start', () => {
    expect(validateLeaveDates(day(10), day(5), 'casual')).toMatch(/end date/i);
  });
});
