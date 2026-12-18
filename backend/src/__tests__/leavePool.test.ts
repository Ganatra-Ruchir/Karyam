/**
 * The shared annual leave allowance.
 *
 * The rule the QA report asks for: twelve days a year in total, with sick leave
 * counted inside them rather than carrying its own separate balance. These
 * cover that the pool is genuinely shared — spending it on one category leaves
 * less for the others — and that a policy which has not opted in behaves
 * exactly as it did before.
 */
import {
  drawsFromPool,
  overflowTypeOf,
  poolAvailable,
  poolUsed,
  splitAgainstPool,
  type LeavePoolConfig,
  type PooledBalanceEntry,
} from '../constants/leavePool';

const POOL: LeavePoolConfig = {
  enabled: true,
  totalDays: 12,
  categories: ['casual', 'sick'],
};

const entry = (
  leaveType: string,
  used = 0,
  carriedForward = 0,
  encashed = 0,
): PooledBalanceEntry => ({ leaveType, total: 12, used, carriedForward, encashed });

describe('which categories draw from the pool', () => {
  it('includes the categories the policy names', () => {
    expect(drawsFromPool(POOL, 'casual')).toBe(true);
    expect(drawsFromPool(POOL, 'sick')).toBe(true);
  });

  it('excludes a category left out of it', () => {
    // Unpaid and SOS are unlimited and deliberately outside any pool.
    expect(drawsFromPool(POOL, 'unpaid')).toBe(false);
    expect(drawsFromPool(POOL, 'sos')).toBe(false);
  });

  it('excludes everything when the pool is switched off', () => {
    const off: LeavePoolConfig = { ...POOL, enabled: false };
    expect(drawsFromPool(off, 'casual')).toBe(false);
  });

  it('excludes everything when the policy has no pool at all', () => {
    expect(drawsFromPool(undefined, 'casual')).toBe(false);
  });
});

describe('the allowance is shared, not per category', () => {
  it('starts at the pool total', () => {
    expect(poolAvailable(POOL, [entry('casual'), entry('sick')])).toBe(12);
  });

  it('counts sick leave against the same twelve days as casual', () => {
    // 5 casual + 4 sick = 9 of 12 spent, whichever category they came from.
    const balances = [entry('casual', 5), entry('sick', 4)];
    expect(poolUsed(POOL, balances)).toBe(9);
    expect(poolAvailable(POOL, balances)).toBe(3);
  });

  it('gives no extra allowance for taking only sick leave', () => {
    expect(poolAvailable(POOL, [entry('casual'), entry('sick', 12)])).toBe(0);
  });

  it('reports an overdrawn pool as negative rather than clamping', () => {
    // The caller decides how to present this; the arithmetic stays honest.
    expect(poolAvailable(POOL, [entry('casual', 14), entry('sick')])).toBe(-2);
  });

  it('ignores usage of a category outside the pool', () => {
    const balances = [entry('casual', 2), entry('sick'), entry('unpaid', 30)];
    expect(poolAvailable(POOL, balances)).toBe(10);
  });

  it('adds carry-forward from every pooled category to the one allowance', () => {
    const balances = [entry('casual', 0, 3), entry('sick', 0, 1)];
    expect(poolAvailable(POOL, balances)).toBe(16);
  });

  it('subtracts encashment from the shared allowance', () => {
    expect(poolAvailable(POOL, [entry('casual', 0, 0, 2), entry('sick')])).toBe(10);
  });
});

describe('leave taken beyond the allowance', () => {
  // The report's rule: going past the twelve days is not refused. The excess is
  // treated under the organisation's paid/unpaid rule.
  it('takes everything from the pool while the pool covers it', () => {
    const split = splitAgainstPool(POOL, [entry('casual', 2), entry('sick')], 4);
    expect(split).toEqual({ pooledDays: 4, overflowDays: 0, overflowLeaveType: 'unpaid' });
  });

  it('splits a request that straddles the boundary', () => {
    // 9 used, so 3 left; asking for 5 means 3 pooled and 2 beyond.
    const split = splitAgainstPool(POOL, [entry('casual', 5), entry('sick', 4)], 5);
    expect(split.pooledDays).toBe(3);
    expect(split.overflowDays).toBe(2);
  });

  it('puts the whole request beyond the allowance once it is spent', () => {
    const split = splitAgainstPool(POOL, [entry('casual', 12), entry('sick')], 3);
    expect(split.pooledDays).toBe(0);
    expect(split.overflowDays).toBe(3);
  });

  it('never hands days back when the pool is already overdrawn', () => {
    // A negative balance must not offset the next request, or a second
    // overdraft would quietly cancel part of the first.
    const split = splitAgainstPool(POOL, [entry('casual', 15), entry('sick')], 2);
    expect(split.pooledDays).toBe(0);
    expect(split.overflowDays).toBe(2);
  });

  it('counts carry-forward before anything spills over', () => {
    const split = splitAgainstPool(POOL, [entry('casual', 12, 3), entry('sick')], 4);
    expect(split.pooledDays).toBe(3);
    expect(split.overflowDays).toBe(1);
  });

  it('uses the category the organisation nominated', () => {
    const paid: LeavePoolConfig = { ...POOL, overflowLeaveType: 'paid' };
    expect(splitAgainstPool(paid, [entry('casual', 12), entry('sick')], 1).overflowLeaveType).toBe('paid');
  });

  it('treats excess as unpaid when the policy names no rule', () => {
    // The safer default: unpaid is reversible by an administrator, paid is a
    // payment already made.
    expect(overflowTypeOf(POOL)).toBe('unpaid');
  });
});
