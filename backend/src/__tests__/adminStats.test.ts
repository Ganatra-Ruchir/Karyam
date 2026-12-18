/**
 * Cover for the two Admin Dashboard figures that were saying things that were
 * not true.
 *
 * Both tiles are now links — "Pending Approvals" goes to the signup queue,
 * "System Alerts" to the activity logs — so a figure that disagrees with its
 * destination sends an administrator somewhere with nothing in it. These tests
 * pin the definitions rather than the numbers.
 */
import {
  SYSTEM_ALERT_WINDOW_DAYS,
  nonRootUsers,
  pendingSignupApprovalsFilter,
  systemAlertsFilter,
} from '../constants/adminStats';

describe('pendingSignupApprovalsFilter', () => {
  it('counts only accounts that came through self-service signup', () => {
    // The queue in signupApprovalController scopes itself the same way. An
    // account an administrator parked at `status: 'pending'` is not a signup
    // request and is not in that queue, so it must not be in this count either.
    expect(pendingSignupApprovalsFilter()).toMatchObject({
      status: 'pending',
      signupRequestedAt: { $exists: true },
    });
  });

  it('excludes root, like every other figure on the row', () => {
    expect(pendingSignupApprovalsFilter().role).toEqual(nonRootUsers().role);
    expect(nonRootUsers()).toEqual({ role: { $ne: 'root' } });
  });
});

describe('systemAlertsFilter', () => {
  const now = new Date('2026-09-02T10:00:00.000Z');

  it('counts errors, and only errors', () => {
    expect(systemAlertsFilter(now).status).toBe('error');
  });

  it('looks back exactly the advertised window', () => {
    // The tile's caption names this number of days. If the window moves and the
    // caption does not, the tile is wrong again in a quieter way.
    const since: Date = systemAlertsFilter(now).timestamp.$gte;
    const days = (now.getTime() - since.getTime()) / (24 * 60 * 60 * 1000);
    expect(days).toBe(SYSTEM_ALERT_WINDOW_DAYS);
  });

  it('is a window rather than all of history', () => {
    // The bug this replaces: an all-time count only ever grows, so the tile read
    // "requires attention" permanently once anything had ever failed.
    const older = systemAlertsFilter(new Date('2026-01-01T00:00:00.000Z'));
    expect(older.timestamp.$gte.getTime()).toBeLessThan(
      systemAlertsFilter(now).timestamp.$gte.getTime(),
    );
  });
});
