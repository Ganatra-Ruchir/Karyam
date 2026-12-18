/**
 * The performance baseline, pinned.
 *
 * The reported defect is the "no data" case in every one of these: a user with
 * nothing recorded against them scored 0% on all four figures and read as the
 * organisation's worst performer on their own dashboard. A clean record is 100.
 */
import {
  BASELINE_SCORE,
  asScore,
  scoreFromAttendance,
  scoreFromFailures,
  scoreFromRatings,
} from '../constants/performanceScores';

describe('the baseline', () => {
  it('is a full 100', () => {
    expect(BASELINE_SCORE).toBe(100);
  });

  it('is what a brand-new user scores on every figure', () => {
    expect(scoreFromFailures(0, 0)).toBe(100);
    expect(scoreFromRatings([])).toBe(100);
    expect(scoreFromAttendance(0, 0)).toBe(100);
  });
});

describe('scoreFromFailures', () => {
  it('leaves a clean record at full marks', () => {
    expect(scoreFromFailures(0, 12)).toBe(100);
  });

  it('deducts in proportion to what went wrong', () => {
    expect(scoreFromFailures(3, 12)).toBe(75);
  });

  it('bottoms out at zero when everything went wrong', () => {
    expect(scoreFromFailures(12, 12)).toBe(0);
  });

  it('never returns a negative score', () => {
    // Defensive: more failures than opportunities should not be possible, but
    // a negative percentage on someone's dashboard would be worse than a floor.
    expect(scoreFromFailures(20, 12)).toBe(0);
  });
});

describe('scoreFromRatings', () => {
  it('treats an unreviewed period as clean, not as badly reviewed', () => {
    expect(scoreFromRatings([])).toBe(100);
  });

  it('scores five stars as full marks', () => {
    expect(scoreFromRatings([5, 5])).toBe(100);
  });

  it('averages the ratings it has', () => {
    expect(scoreFromRatings([5, 4, 3])).toBe(80);
  });
});

describe('scoreFromAttendance', () => {
  it('treats no recorded days as clean — absence has not been shown', () => {
    expect(scoreFromAttendance(0, 0)).toBe(100);
  });

  it('scores full attendance as full marks', () => {
    expect(scoreFromAttendance(20, 20)).toBe(100);
  });

  it('deducts for days not attended', () => {
    expect(scoreFromAttendance(15, 20)).toBe(75);
  });

  it('handles the half-day weighting its caller applies', () => {
    // countDaysPresent returns 2.5 for five half-days; the score follows.
    expect(scoreFromAttendance(2.5, 5)).toBe(50);
  });
});

describe('the rule, stated once', () => {
  // Every surface that shows one of these figures resolves an absent value the
  // same way. The report is explicit: everything starts at 100%, including on a
  // dashboard with no data behind it. A dash reads as a broken page and a zero
  // reads as the worst possible result; neither is true of somebody who simply
  // has not done anything yet.
  it('answers every "nothing measured" case with the baseline', () => {
    expect(scoreFromFailures(0, 0)).toBe(BASELINE_SCORE);   // no tasks assigned
    expect(scoreFromRatings([])).toBe(BASELINE_SCORE);      // no reviews given
    expect(scoreFromAttendance(0, 0)).toBe(BASELINE_SCORE); // no days recorded
  });
});

describe('asScore', () => {
  it('rounds to a whole percentage', () => {
    expect(asScore(66.6)).toBe(67);
  });

  it('clamps above and below', () => {
    expect(asScore(140)).toBe(100);
    expect(asScore(-10)).toBe(0);
  });
});
