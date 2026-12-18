/**
 * Per-account lockout after repeated wrong passwords.
 *
 * Counted on the account, not the client, so an office behind one NAT address
 * is never locked out by a colleague's typos, and an attacker cannot dodge the
 * limit by rotating addresses. The threshold is security.maxLoginAttempts; a
 * lock lasts ACCOUNT_LOCK_MINUTES. Wrong current-password attempts on the
 * change-password form count against the same limit.
 */
import User from '../models/User';
import { ACCOUNT_LOCK_MINUTES, getSecurityPolicy } from './securitySettings';

export interface AccountLock {
  locked: boolean;
  until?: Date;
  minutesLeft?: number;
}

const lockOf = (lockUntil: Date | undefined | null): AccountLock => {
  if (!lockUntil || lockUntil.getTime() <= Date.now()) return { locked: false };
  return {
    locked: true,
    until: lockUntil,
    minutesLeft: Math.max(1, Math.ceil((lockUntil.getTime() - Date.now()) / 60_000)),
  };
};

export const accountLockMessage = (lock: AccountLock): string =>
  `Too many failed attempts. This account is locked for ${lock.minutesLeft ?? ACCOUNT_LOCK_MINUTES} more minute${lock.minutesLeft === 1 ? '' : 's'}.`;

/** Current lock state for an account. */
export async function getAccountLock(userId: unknown): Promise<AccountLock> {
  const user = await User.findById(userId).select('+lockUntil').lean();
  return lockOf(user?.lockUntil);
}

/**
 * Record one wrong password. Returns the lock state after counting it, so the
 * caller can say "locked" on the attempt that crossed the threshold.
 */
export async function recordFailedPasswordAttempt(userId: unknown): Promise<AccountLock> {
  const { maxLoginAttempts } = await getSecurityPolicy();
  const updated = await User.findByIdAndUpdate(
    userId,
    { $inc: { failedLoginAttempts: 1 } },
    { new: true, projection: { failedLoginAttempts: 1, lockUntil: 1 } },
  ).lean();
  if (!updated) return { locked: false };

  if ((updated.failedLoginAttempts ?? 0) >= maxLoginAttempts) {
    const until = new Date(Date.now() + ACCOUNT_LOCK_MINUTES * 60_000);
    await User.updateOne({ _id: updated._id }, { $set: { lockUntil: until, failedLoginAttempts: 0 } });
    return lockOf(until);
  }
  return lockOf(updated.lockUntil);
}

/** A correct password clears the count and any expired lock. */
export async function clearFailedPasswordAttempts(userId: unknown): Promise<void> {
  await User.updateOne({ _id: userId }, { $set: { failedLoginAttempts: 0 }, $unset: { lockUntil: 1 } });
}

export { lockOf as accountLockFromDate };
