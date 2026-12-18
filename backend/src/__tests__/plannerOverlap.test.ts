/**
 * Which planner items a month contains.
 *
 * A run spanning a month boundary belongs to both months' calendars. Filtering
 * on the start date alone showed it in the first and lost it from the second,
 * which is what multi-day items exist to fix. These cover the boundary cases
 * that made the old single-date filter wrong, and the legacy shape — an item
 * written before end dates existed, which carries no `endDate` field at all.
 */
import { overlapsRange } from '../controllers/plannerController';

/** Evaluates the query the way MongoDB would, for the operators used here. */
const matches = (doc: { date: Date; endDate?: Date | null }, query: any): boolean =>
  query.$or.some((arm: any) =>
    Object.entries(arm).every(([field, cond]: [string, any]) => {
      const value = (doc as any)[field] ?? null;
      // `{ field: null }` matches a null value AND a missing field.
      if (cond === null) return value === null;
      if (value === null) return false;
      return Object.entries(cond).every(([op, operand]: [string, any]) => {
        if (op === '$gte') return value >= operand;
        if (op === '$lt') return value < operand;
        throw new Error(`unhandled operator ${op}`);
      });
    }),
  );

const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));

const JANUARY = { start: utc(2026, 1, 1), end: utc(2026, 2, 1) };
const FEBRUARY = { start: utc(2026, 2, 1), end: utc(2026, 3, 1) };

const januaryQuery = overlapsRange(JANUARY.start, JANUARY.end);
const februaryQuery = overlapsRange(FEBRUARY.start, FEBRUARY.end);

describe('a run crossing a month boundary', () => {
  const run = { date: utc(2026, 1, 28), endDate: utc(2026, 2, 3) };

  it('shows in the month it starts in', () => {
    expect(matches(run, januaryQuery)).toBe(true);
  });

  it('shows in the month it ends in', () => {
    expect(matches(run, februaryQuery)).toBe(true);
  });
});

describe('an item occupying a single day', () => {
  // No `endDate` field at all: the shape every item had before this change.
  const legacy = { date: utc(2026, 1, 15) };

  it('shows in its own month', () => {
    expect(matches(legacy, januaryQuery)).toBe(true);
  });

  it('does not leak into the next month', () => {
    expect(matches(legacy, februaryQuery)).toBe(false);
  });

  it('is matched the same way when endDate is explicitly null', () => {
    expect(matches({ date: utc(2026, 1, 15), endDate: null }, januaryQuery)).toBe(true);
  });
});

describe('a run wholly outside the window', () => {
  it('is excluded when it ends before the window opens', () => {
    expect(matches({ date: utc(2025, 12, 1), endDate: utc(2025, 12, 20) }, januaryQuery)).toBe(false);
  });

  it('is excluded when it starts after the window closes', () => {
    expect(matches({ date: utc(2026, 3, 5), endDate: utc(2026, 3, 9) }, februaryQuery)).toBe(false);
  });
});

describe('a run covering the whole window', () => {
  it('is included even though it neither starts nor ends inside it', () => {
    const wholeQuarter = { date: utc(2026, 1, 5), endDate: utc(2026, 3, 20) };
    expect(matches(wholeQuarter, februaryQuery)).toBe(true);
  });
});
