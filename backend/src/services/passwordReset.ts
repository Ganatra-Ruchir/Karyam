/**
 * Self-service password reset by emailed link.
 *
 * The link carries a random single-use token; only its SHA-256 is stored, it
 * expires after RESET_TOKEN_MINUTES, and using it ends every session the
 * account has. Whether an address has an account is never revealed.
 */
import crypto from 'crypto';
import User, { isAwaitingApproval } from '../models/User';
import { sendEmail } from '../utils/emailService';
import { logger } from '../utils/logger';
import { revokeUserAccess } from '../utils/accessRevocation';
import {
  getOrgIdentity,
  getSecurityPolicy,
  isEmailDeliveryConfigured,
  validatePasswordStrength,
} from './securitySettings';

export const RESET_TOKEN_MINUTES = 30;

const hashToken = (token: string): string => crypto.createHash('sha256').update(token, 'utf8').digest('hex');

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

const frontendBase = (): string => process.env.FRONTEND_URL?.split(',')[0].trim().replace(/\/$/, '') || '';

/** Whether the reset flow can be offered at all right now. */
export async function isPasswordResetAvailable(): Promise<boolean> {
  const policy = await getSecurityPolicy();
  return policy.allowPasswordReset && isEmailDeliveryConfigured();
}

/**
 * Email a reset link if `email` belongs to an account that can sign in. Always
 * resolves the same way for the caller; failures are logged, not surfaced.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  const user = await User.findOne({ email }).select('_id name email status role');
  // Deactivated and declined accounts cannot sign in, so a reset would be a
  // dead end; an unapproved signup has nothing to sign in to yet.
  if (!user || user.status === 'inactive' || user.status === 'rejected' || isAwaitingApproval(user)) {
    return;
  }

  const token = crypto.randomBytes(32).toString('base64url');
  await User.updateOne(
    { _id: user._id },
    {
      $set: {
        passwordResetTokenHash: hashToken(token),
        passwordResetExpires: new Date(Date.now() + RESET_TOKEN_MINUTES * 60_000),
      },
    },
  );

  const { companyName, supportEmail } = await getOrgIdentity();
  const link = `${frontendBase()}/reset-password?token=${encodeURIComponent(token)}`;
  const contact = supportEmail ? ` or contact ${escapeHtml(supportEmail)}` : '';
  try {
    await sendEmail({
      to: user.email,
      subject: `Reset your ${companyName} password`,
      html: `
        <p>Hi ${escapeHtml(user.name)},</p>
        <p>Someone asked to reset the password for your ${escapeHtml(companyName)} account.
        If it was you, choose a new password here. The link works once and expires in
        ${RESET_TOKEN_MINUTES} minutes.</p>
        <p><a href="${link}">Choose a new password</a></p>
        <p>If you did not ask for this, ignore this email${contact}. Your password has not changed.</p>
      `,
    });
  } catch (error) {
    logger.error('Password reset email could not be sent', {
      userId: String(user._id),
      error: (error as Error)?.message,
    });
  }
}

export type ResetOutcome = { ok: true } | { ok: false; status: number; message: string };

/** Set a new password with a reset token. The token is spent on success only. */
export async function resetPasswordWithToken(token: string, newPassword: string): Promise<ResetOutcome> {
  if (!token || token.length > 128) {
    return { ok: false, status: 400, message: 'This reset link is invalid or has expired' };
  }
  const tokenHash = hashToken(token);
  const user = await User.findOne({
    passwordResetTokenHash: tokenHash,
    passwordResetExpires: { $gt: new Date() },
  }).select('+password +passwordResetTokenHash');
  if (!user || user.status === 'inactive' || user.status === 'rejected') {
    return { ok: false, status: 400, message: 'This reset link is invalid or has expired' };
  }

  // Checked before the token is spent, so a too-weak password can be retried.
  const weak = await validatePasswordStrength(newPassword);
  if (weak) return { ok: false, status: 400, message: weak };
  if (await user.comparePassword(newPassword)) {
    return { ok: false, status: 400, message: 'Choose a password different from your current one' };
  }

  // Claim the token atomically: two submissions of one link set one password.
  // A successful reset also lifts any lockout: the holder has just proven
  // control of the mailbox.
  const claimed = await User.updateOne(
    { _id: user._id, passwordResetTokenHash: tokenHash },
    {
      $set: { failedLoginAttempts: 0 },
      $unset: { passwordResetTokenHash: 1, passwordResetExpires: 1, lockUntil: 1 },
    },
  );
  if (claimed.modifiedCount !== 1) {
    return { ok: false, status: 400, message: 'This reset link is invalid or has expired' };
  }

  user.password = newPassword;
  user.mustChangePassword = false;
  // An HR-provisioned account is pending only until its holder sets their own
  // password; a reset is exactly that. Signups awaiting approval stay pending.
  if (user.status === 'pending' && !isAwaitingApproval(user)) user.status = 'active';
  await user.save();

  await revokeUserAccess(user._id, { reason: 'Your password was reset. Sign in with the new password.' });
  logger.info('Password reset completed', { userId: String(user._id) });
  return { ok: true };
}
