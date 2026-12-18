/**
 * How a person's four performance figures are arrived at.
 *
 * The arithmetic lives here, apart from the queries that feed it, for the same
 * reason the Admin Dashboard's definitions do: these numbers are shown to people
 * about people, and a rule that can only be exercised by standing up a database
 * is a rule that drifts.
 *
 * The model is a deduction from a clean record. Everybody starts at 100 and
 * loses ground as evidence of a problem arrives — a missed deadline, a late
 * delivery, a poor review, a day not attended. Nothing has to be earned first.
 *
 * That is a deliberate reversal. Each figure used to be a ratio of good outcomes
 * to opportunities, which reads sensibly until there are no opportunities: a new
 * joiner, somebody on leave for the period, or anyone whose month had not yet
 * produced a completed task scored a flat 0% on all four and appeared, on their
 * own dashboard, to be the worst performer in the organisation.
 */

/** The score a clean record carries. */
export const BASELINE_SCORE = 100;

/** Clamp to a percentage — a deduction must never produce a negative score. */
export const asScore = (value: number): number =>
  Math.max(0, Math.min(100, Math.round(value)));

/**
 * A figure deduced from failures out of opportunities.
 *
 * No opportunities means no evidence, and no evidence is a clean record rather
 * than a bad one — this is the case the old ratio got wrong.
 */
export const scoreFromFailures = (failures: number, opportunities: number): number =>
  opportunities > 0 ? asScore(BASELINE_SCORE * (1 - failures / opportunities)) : BASELINE_SCORE;

/**
 * Quality, from reviewer ratings out of five.
 *
 * An unreviewed period is not a badly reviewed one: with no ratings at all the
 * score stays at the baseline instead of collapsing to zero.
 */
export const scoreFromRatings = (ratings: number[]): number => {
  if (ratings.length === 0) return BASELINE_SCORE;
  const mean = ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length;
  return asScore((mean / 5) * 100);
};

/**
 * Regularity, from days attended out of days recorded.
 *
 * No attendance recorded at all means nothing is known against this person,
 * which is not the same as their having been absent.
 */
export const scoreFromAttendance = (presentDays: number, recordedDays: number): number =>
  recordedDays > 0 ? asScore((presentDays / recordedDays) * 100) : BASELINE_SCORE;
