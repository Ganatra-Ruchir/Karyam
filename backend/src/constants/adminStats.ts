/**
 * The queries behind the Admin Dashboard's tile row.
 *
 * They live here rather than inline in the controller because two of them have
 * to agree with a definition that is owned somewhere else, and a copy that
 * silently drifts is exactly how these tiles went wrong in the first place:
 *
 * - **Pending Approvals** must count what the signup queue lists. The queue
 *   (`listSignupRequests` / `countPendingSignups`) is scoped to accounts that
 *   actually came through self-service signup — `signupRequestedAt` is set. The
 *   tile counted every `status: 'pending'` account, which also catches accounts
 *   an administrator parked in that state, so the dashboard could say three
 *   approvals were waiting while the Approvals tab showed nothing to review.
 *   The tile now links to that tab, which makes the disagreement a dead end
 *   rather than a curiosity, so the two definitions are pinned together by
 *   `__tests__/adminStats.test.ts`.
 *
 * - **System Alerts** must describe a situation, not a history. It counted
 *   every ActivityLog error ever written — a number that only ever grows, so
 *   after one bad afternoon the tile read "requires attention" for the life of
 *   the installation and stopped carrying information. It is now a window.
 */

/** How many days of errors the System Alerts figure counts. */
export const SYSTEM_ALERT_WINDOW_DAYS = 7;

/**
 * Root is a system account, never a row in anybody's headcount.
 * Every user-facing figure on the dashboard starts from this.
 */
export const nonRootUsers = (): Record<string, any> => ({ role: { $ne: 'root' } });

/**
 * Accounts waiting on a signup decision.
 *
 * `signupRequestedAt` is what makes an account a signup request; see
 * `listSignupRequests` in signupApprovalController, which scopes the queue the
 * same way.
 */
export const pendingSignupApprovalsFilter = (): Record<string, any> => ({
  ...nonRootUsers(),
  status: 'pending',
  signupRequestedAt: { $exists: true },
});

/** Errors logged within the alert window ending at `now`. */
export const systemAlertsFilter = (now: Date = new Date()): Record<string, any> => ({
  status: 'error',
  timestamp: { $gte: new Date(now.getTime() - SYSTEM_ALERT_WINDOW_DAYS * 24 * 60 * 60 * 1000) },
});
