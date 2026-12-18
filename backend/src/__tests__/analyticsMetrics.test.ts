/**
 * The figures on the Analytics Dashboard.
 *
 * Both cases here were live defects: a half day counted as a whole day present,
 * and the month was walked in the server's local calendar while the days being
 * counted are stored at UTC midnight.
 */
import { countDaysPresent, countExpectedDays } from '../constants/workingHours';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const keys = (...isoDates: string[]) => new Set(isoDates);

describe('days present', () => {
  it('counts a full day as one', () => {
    expect(countDaysPresent([{ status: 'present' }, { status: 'present' }])).toBe(2);
  });

  it('counts a half day as half', () => {
    // The defect: five half-days used to score the same as five full ones.
    expect(countDaysPresent(Array(5).fill({ status: 'half-day' }))).toBe(2.5);
  });

  it('does not count an absence', () => {
    expect(countDaysPresent([{ status: 'absent' }, { status: 'present' }])).toBe(1);
  });

  it('counts late and early-departure days in full — they were worked', () => {
    expect(countDaysPresent([{ status: 'late' }, { status: 'early_departure' }])).toBe(2);
  });

  it('is zero for no records rather than NaN', () => {
    expect(countDaysPresent([])).toBe(0);
  });
});

describe('expected working days', () => {
  const september = { start: day('2026-09-01'), lastDay: day('2026-09-30') };

  it('excludes weekends', () => {
    // September 2026: 30 days, 22 of them weekdays.
    expect(countExpectedDays({
      ...september,
      holidayKeys: keys(),
      leaveKeys: keys(),
      excludeLeave: false,
    })).toBe(22);
  });

  it('excludes holidays', () => {
    // The 2nd and 3rd are a Wednesday and Thursday.
    expect(countExpectedDays({
      ...september,
      holidayKeys: keys('2026-09-02', '2026-09-03'),
      leaveKeys: keys(),
      excludeLeave: false,
    })).toBe(20);
  });

  it('ignores a holiday that falls on a weekend, rather than double-counting it', () => {
    // The 5th is a Saturday and is already excluded.
    expect(countExpectedDays({
      ...september,
      holidayKeys: keys('2026-09-05'),
      leaveKeys: keys(),
      excludeLeave: false,
    })).toBe(22);
  });

  it('excludes approved absence for a personal scope', () => {
    expect(countExpectedDays({
      ...september,
      holidayKeys: keys(),
      leaveKeys: keys('2026-09-02', '2026-09-03'),
      excludeLeave: true,
    })).toBe(20);
  });

  it('keeps absence days in an organisation-wide scope', () => {
    // Organisation-wide, one person's absence does not reduce what the
    // organisation was expected to work.
    expect(countExpectedDays({
      ...september,
      holidayKeys: keys(),
      leaveKeys: keys('2026-09-02', '2026-09-03'),
      excludeLeave: false,
    })).toBe(22);
  });

  it('counts a part-elapsed month only to the day reached', () => {
    expect(countExpectedDays({
      start: day('2026-09-01'),
      lastDay: day('2026-09-04'),
      holidayKeys: keys(),
      leaveKeys: keys(),
      excludeLeave: false,
    })).toBe(4); // Tue 1st to Fri 4th
  });

  it('reads the month in UTC, matching how the days are stored', () => {
    // A UTC-midnight instant is the previous day in any zone behind UTC. Walked
    // locally on such a server the first of the month would be skipped.
    const first = day('2026-09-01');
    expect(first.getUTCDay()).toBe(2); // Tuesday
    expect(countExpectedDays({
      start: first,
      lastDay: first,
      holidayKeys: keys(),
      leaveKeys: keys(),
      excludeLeave: false,
    })).toBe(1);
  });
});
