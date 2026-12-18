/**
 * One shared annual allowance across several leave categories.
 *
 * The rule the QA report asks for: twelve days a year in total, with sick leave
 * counted inside them rather than carrying a separate balance of its own. Left
 * to itself the policy gives each category its own `totalDays`, so casual and
 * sick each had a full allowance and somebody could take twelve of each.
 *
 * The pool is opt-in per policy. Off — the default — every category keeps its
 * own total and nothing about existing behaviour changes. On, the categories
 * named in the pool spend from one ceiling, and a category left out of it is
 * untouched: unpaid and SOS leave are unlimited and do not belong in a pool at
 * all, since an emergency you cannot take because you have used your allowance
 * is not a policy.
 */

export interface LeavePoolConfig {
  enabled: boolean;
  totalDays: number;
  categories: string[];
  /** What days beyond the allowance count as: the organisation's paid/unpaid rule. */
  overflowLeaveType?: 'paid' | 'unpaid';
}

/** How a request divides between the allowance and whatever lies beyond it. */
export interface PoolSplit {
  /** Days the remaining allowance covers. */
  pooledDays: number;
  /** Days beyond it, to be recorded against `overflowLeaveType`. */
  overflowDays: number;
  overflowLeaveType: 'paid' | 'unpaid';
}

/** The category excess days fall to. Unpaid unless the policy says otherwise. */
export const overflowTypeOf = (config: LeavePoolConfig): 'paid' | 'unpaid' =>
  config.overflowLeaveType ?? 'unpaid';

export interface PooledBalanceEntry {
  leaveType: string;
  total: number;
  carriedForward: number;
  used: number;
  encashed: number;
}

/** Whether this category spends from the shared pool rather than its own total. */
export const drawsFromPool = (config: LeavePoolConfig | undefined, leaveType: string): boolean =>
  !!config?.enabled && config.categories.includes(leaveType);

/**
 * Days left in the shared pool.
 *
 * Carry-forward and encashment still count, and they are summed across the
 * pooled categories rather than read from one of them: the pool is a single
 * allowance, so anything that adds to or draws from it applies to the whole.
 */
export function poolAvailable(
  config: LeavePoolConfig,
  balances: PooledBalanceEntry[],
): number {
  const pooled = balances.filter(b => config.categories.includes(b.leaveType));
  const carried = pooled.reduce((sum, b) => sum + (b.carriedForward ?? 0), 0);
  const used = pooled.reduce((sum, b) => sum + (b.used ?? 0), 0);
  const encashed = pooled.reduce((sum, b) => sum + (b.encashed ?? 0), 0);
  return config.totalDays + carried - used - encashed;
}

/**
 * Days already drawn from the shared pool. Reported alongside the ceiling so a
 * refusal can say "9 of 12 used" rather than only naming what is left.
 */
export function poolUsed(config: LeavePoolConfig, balances: PooledBalanceEntry[]): number {
  return balances
    .filter(b => config.categories.includes(b.leaveType))
    .reduce((sum, b) => sum + (b.used ?? 0), 0);
}

/**
 * Divide a request between the remaining allowance and what lies beyond it.
 *
 * Running out of allowance does not refuse the absence: the report's rule is
 * that additional leave is treated under the organisation's paid/unpaid rule,
 * so the days that fit come out of the pool and the rest are recorded against
 * the overflow category. A request can straddle the boundary — three days left
 * and five days asked for is three pooled and two overflow — which is why this
 * returns both numbers rather than a yes or no.
 *
 * An already-overdrawn pool has nothing left to give, so `poolAvailable` going
 * negative must not hand days back: the floor at zero is what stops a second
 * overdraft quietly cancelling part of the first.
 */
export function splitAgainstPool(
  config: LeavePoolConfig,
  balances: PooledBalanceEntry[],
  requestedDays: number,
): PoolSplit {
  const remaining = Math.max(poolAvailable(config, balances), 0);
  const pooledDays = Math.min(requestedDays, remaining);
  return {
    pooledDays,
    overflowDays: requestedDays - pooledDays,
    overflowLeaveType: overflowTypeOf(config),
  };
}
