/**
 * The task assignment rules, pinned.
 *
 * The scheduling cases are the ones that were live defects: a create that sent
 * only a due date had its scheduled day collapsed to today, so booking work for
 * a future day was refused as "fully loaded for today" — and then stored loading
 * today as well, so the wrong answer compounded with each task booked ahead.
 */
import {
  MAX_SPAN_DAYS,
  dailyShareFor,
  dayBounds,
  isToday,
  isPastDue,
  isSubmissionLate,
  reviewDeadlineFrom,
  taskDeadline,
  scheduledDayFor,
  scheduledDaysFor,
} from '../constants/taskRules';

const IST = 'Asia/Kolkata';
const utc = (iso: string) => new Date(iso);

describe('scheduledDayFor', () => {
  const today = utc('2026-09-01T09:00:00Z');

  it('uses an explicit assign date when one is given', () => {
    const assign = utc('2026-09-04T00:00:00Z');
    const due = utc('2026-09-10T00:00:00Z');
    expect(scheduledDayFor(assign, due, today)).toBe(assign);
  });

  it('falls back to the due date — a task due Friday is Friday\'s work', () => {
    const due = utc('2026-09-04T00:00:00Z');
    // This is the defect: without the due date this returned today, and the
    // future booking was refused against today's load.
    expect(scheduledDayFor(null, due, today)).toBe(due);
  });

  it('falls back to today only when neither date is given', () => {
    expect(scheduledDayFor(null, null, today)).toBe(today);
  });
});

describe('dayBounds', () => {
  it('bounds the organisation day, not the server day', () => {
    // 2026-09-02T00:00Z is 05:30 on the 2nd in India, so the day it belongs to
    // runs from UTC midnight on the 2nd to UTC midnight on the 3rd.
    const { start, end } = dayBounds(utc('2026-09-02T00:00:00Z'), IST);
    expect(start.toISOString()).toBe('2026-09-02T00:00:00.000Z');
    expect(end.toISOString()).toBe('2026-09-03T00:00:00.000Z');
  });

  it('puts a late-evening UTC instant on the local day it belongs to', () => {
    // 20:00 UTC on the 1st is 01:30 on the 2nd in India.
    const { start } = dayBounds(utc('2026-09-01T20:00:00Z'), IST);
    expect(start.toISOString()).toBe('2026-09-02T00:00:00.000Z');
  });
});

describe('isToday', () => {
  const now = utc('2026-09-01T09:00:00Z'); // 14:30 on the 1st in India

  it('is true for another instant on the same local day', () => {
    expect(isToday(utc('2026-09-01T04:00:00Z'), IST, now)).toBe(true);
  });

  it('is false for the next local day, so a future booking is judged on its own load', () => {
    expect(isToday(utc('2026-09-02T00:00:00Z'), IST, now)).toBe(false);
  });

  it('is false for an instant still on the 1st in UTC but already the 2nd locally', () => {
    // 19:00 UTC on the 1st is 00:30 on the 2nd in India. Reading this off the
    // server clock called it today and applied today's cap to tomorrow's work.
    expect(isToday(utc('2026-09-01T19:00:00Z'), IST, now)).toBe(false);
  });
});

describe('taskDeadline', () => {
  it('gives a date-only due date the whole of its day', () => {
    // Stored as UTC midnight of the 3rd; due at the END of the 3rd in India.
    expect(taskDeadline(utc('2026-09-03T00:00:00Z'), IST).toISOString())
      .toBe('2026-09-03T18:29:59.999Z');
  });

  it('leaves a due date carrying a real time of day alone', () => {
    const explicit = utc('2026-09-03T11:30:00Z');
    expect(taskDeadline(explicit, IST).toISOString()).toBe(explicit.toISOString());
  });
});

describe('isPastDue', () => {
  // The reported defect: on 2 September, a task due 3 September showed as
  // delayed. It must not, at any hour of the 2nd — nor at any hour of the 3rd.
  const due3rd = utc('2026-09-03T00:00:00Z');

  it('is false the day before the due date', () => {
    expect(isPastDue(due3rd, IST, utc('2026-09-02T14:30:00Z'))).toBe(false);
  });

  it('is false at the very start of the due day', () => {
    // 18:30 UTC on the 2nd is 00:00 on the 3rd in India.
    expect(isPastDue(due3rd, IST, utc('2026-09-02T18:30:00Z'))).toBe(false);
  });

  it('is false late on the due day itself', () => {
    expect(isPastDue(due3rd, IST, utc('2026-09-03T17:00:00Z'))).toBe(false);
  });

  it('becomes true only once the due day has ended', () => {
    expect(isPastDue(due3rd, IST, utc('2026-09-03T18:30:00Z'))).toBe(true);
  });

  it('is never past due without a due date', () => {
    expect(isPastDue(null, IST, utc('2026-09-05T00:00:00Z'))).toBe(false);
  });
});

describe('submission timing', () => {
  it('is not late before the due date', () => {
    expect(isSubmissionLate(utc('2026-09-05T00:00:00Z'), utc('2026-09-04T00:00:00Z'), IST)).toBe(false);
  });

  it('is not late while the due day is still running', () => {
    // Submitting at 17:00 India time on the due date is on time; the previous
    // rule compared against the stored midnight and called this late.
    expect(isSubmissionLate(utc('2026-09-04T00:00:00Z'), utc('2026-09-04T11:30:00Z'), IST)).toBe(false);
  });

  it('is late once the due day has ended', () => {
    expect(isSubmissionLate(utc('2026-09-04T00:00:00Z'), utc('2026-09-05T00:00:00Z'), IST)).toBe(true);
  });

  it('is never late without a due date', () => {
    expect(isSubmissionLate(null, utc('2026-09-05T00:00:00Z'), IST)).toBe(false);
  });

  it('sets the review deadline the SLA ahead of entering review', () => {
    const entered = utc('2026-09-01T10:00:00Z');
    expect(reviewDeadlineFrom(entered).toISOString()).toBe('2026-09-02T10:00:00.000Z');
  });
});

/**
 * Spreading a task over the days it spans.
 *
 * The cap is a limit on one day's work. Before this, a task's whole estimate was
 * charged to a single day: a twenty-hour task running Monday to Friday read as
 * twenty hours on Monday — blocking the day against anything else — while
 * Tuesday to Friday read as free.
 *
 * Dates below are UTC midnights, which is how a zoned day start is represented
 * throughout this codebase. 2026-09-07 is a Monday.
 */
describe('scheduledDaysFor', () => {
  const day = (iso: string) => utc(`${iso}T00:00:00Z`);
  const keys = (days: Date[]) => days.map(d => d.toISOString().slice(0, 10));

  it('spans assign date through due date', () => {
    expect(keys(scheduledDaysFor(day('2026-09-07'), day('2026-09-09'), IST)))
      .toEqual(['2026-09-07', '2026-09-08', '2026-09-09']);
  });

  it('skips weekends, so Friday-to-Monday work lands on two days not four', () => {
    // Diluting across Saturday and Sunday would let a day carry more than the
    // cap allows on the days anybody actually works it.
    expect(keys(scheduledDaysFor(day('2026-09-11'), day('2026-09-14'), IST)))
      .toEqual(['2026-09-11', '2026-09-14']);
  });

  it('is a single day when only one date is given', () => {
    expect(keys(scheduledDaysFor(null, day('2026-09-09'), IST))).toEqual(['2026-09-09']);
    expect(keys(scheduledDaysFor(day('2026-09-09'), null, IST))).toEqual(['2026-09-09']);
  });

  it('falls back to today when neither date is given', () => {
    const now = utc('2026-09-09T09:00:00Z');
    expect(keys(scheduledDaysFor(null, null, IST, now))).toEqual(['2026-09-09']);
  });

  it('charges the start day when the due date precedes it', () => {
    // Bad data upstream; the work is still charged somewhere real.
    expect(keys(scheduledDaysFor(day('2026-09-09'), day('2026-09-07'), IST)))
      .toEqual(['2026-09-09']);
  });

  it('returns the start day for a span that is entirely weekend', () => {
    expect(keys(scheduledDaysFor(day('2026-09-12'), day('2026-09-13'), IST)))
      .toEqual(['2026-09-12']);
  });

  it('stops at the maximum span rather than walking an absurd due date', () => {
    const span = scheduledDaysFor(day('2026-09-07'), day('2036-09-07'), IST);
    expect(span.length).toBe(MAX_SPAN_DAYS);
  });
});

describe('dailyShareFor', () => {
  it('divides the estimate across the span', () => {
    expect(dailyShareFor(20, 5)).toBe(4);
  });

  it('charges the whole estimate to a single day', () => {
    expect(dailyShareFor(6, 1)).toBe(6);
  });

  it('does not divide by an empty span', () => {
    expect(dailyShareFor(6, 0)).toBe(6);
  });
});
