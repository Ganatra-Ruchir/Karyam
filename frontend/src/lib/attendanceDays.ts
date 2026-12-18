/**
 * How attendance records add up to days attended.
 *
 * Mirrors `countDaysPresent` in `backend/src/constants/workingHours.ts`, which
 * is the rule of record — the backend decides what a day is worth, and this only
 * has to agree with it so the same month does not read one way on the dashboard
 * and another in the analytics.
 *
 * Two things it gets right that a hand-rolled filter kept getting wrong:
 *
 *  - A **half day is worth half a day**. That is the entire point of deciding
 *    half days at all; counting one as a whole day throws the decision away.
 *  - **Late is attendance.** Arriving after 10:20 is flagged for review, and it
 *    is still a day the person came to work. Counting only `present` scored a
 *    week of late arrivals as zero attendance.
 *
 * Only `absent` is worth nothing.
 */
export const countDaysPresent = (records: Array<{ status?: string }>): number =>
  records.reduce((sum, record) => {
    if (record.status === 'absent') return sum;
    return sum + (record.status === 'half-day' ? 0.5 : 1);
  }, 0);

/** Days attended as a percentage of days recorded, rounded. */
export const attendanceRateFor = (records: Array<{ status?: string }>): number => {
  // Nothing recorded is a clean record, not a failed one: scores start at 100.
  if (records.length === 0) return 100;
  return Math.round((countDaysPresent(records) / records.length) * 100);
};
