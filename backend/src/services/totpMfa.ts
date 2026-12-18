/**
 * Authenticator-app (TOTP, RFC 6238) multi-factor sign-in.
 *
 * - Anyone may enrol; when security.requireMfa is on, everyone must, and an
 *   account without an authenticator is walked through enrolment at sign-in.
 * - The shared secret is stored AES-256-GCM encrypted (key from
 *   MFA_ENCRYPTION_KEY, else derived from JWT_SECRET — set MFA_ENCRYPTION_KEY
 *   before rotating JWT_SECRET or every enrolment is lost).
 * - A code is accepted once: the last used 30-second step is remembered.
 * - Ten single-use recovery codes are issued at enrolment, stored hashed.
 * - Wrong codes count towards the same per-account lockout as wrong passwords.
 *
 * Between the password step and the code step the client holds a short-lived
 * signed challenge, never a session.
 */
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { authenticator } from 'otplib';
import User from '../models/User';
import { getOrgIdentity } from './securitySettings';

authenticator.options = { step: 30, digits: 6, window: 1 };

export const CHALLENGE_MINUTES = 10;
const RECOVERY_CODE_COUNT = 10;
const PURPOSE = 'login-mfa';
const TOTP_SELECT = '+mfaTotpSecret +mfaTotpPendingSecret +mfaRecoveryCodes +mfaTotpLastStep';

export type LoginMfaMethod = 'totp' | 'enroll';

const jwtSecret = (): string => {
  const value = process.env.JWT_SECRET;
  if (!value) throw new Error('JWT_SECRET is not configured');
  return value;
};

const encryptionKey = (): Buffer =>
  crypto.createHash('sha256').update(process.env.MFA_ENCRYPTION_KEY?.trim() || `${jwtSecret()}:mfa-totp`).digest();

const encrypt = (plain: string): string => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':');
};

const decrypt = (sealed: string | undefined | null): string | null => {
  if (!sealed) return null;
  const [version, iv, tag, data] = sealed.split(':');
  if (version !== 'v1' || !iv || !tag || !data) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
};

const hashRecoveryCode = (code: string): string =>
  crypto.createHash('sha256').update(code.replace(/[^a-z0-9]/gi, '').toLowerCase()).digest('hex');

const newRecoveryCodes = (): { codes: string[]; hashes: string[] } => {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const raw = crypto.randomBytes(5).toString('hex');
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
  return { codes, hashes: codes.map(hashRecoveryCode) };
};

const currentStep = (): number => Math.floor(Date.now() / 1000 / 30);

/**
 * The 30-second step a valid code belongs to, or null. Checked within ±1 step
 * of now for clock drift.
 */
const matchingStep = (secret: string, code: string): number | null => {
  const now = currentStep();
  for (const step of [now, now - 1, now + 1]) {
    const expected = authenticator.clone({ epoch: step * 30 * 1000, window: 0 }).generate(secret);
    const a = Buffer.from(expected);
    const b = Buffer.from(code);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return step;
  }
  return null;
};

/* ------------------------------------------------------------------ *
 * Sign-in challenge
 * ------------------------------------------------------------------ */

export function issueLoginChallenge(userId: unknown, method: LoginMfaMethod): string {
  return jwt.sign({ sub: String(userId), purpose: PURPOSE, method }, jwtSecret(), {
    algorithm: 'HS256',
    expiresIn: `${CHALLENGE_MINUTES}m`,
  });
}

export function readLoginChallenge(mfaToken: unknown): { userId: string; method: LoginMfaMethod } | null {
  if (typeof mfaToken !== 'string' || mfaToken.length > 2048) return null;
  try {
    const payload = jwt.verify(mfaToken, jwtSecret(), { algorithms: ['HS256'] }) as jwt.JwtPayload;
    if (payload.purpose !== PURPOSE || typeof payload.sub !== 'string') return null;
    if (payload.method !== 'totp' && payload.method !== 'enroll') return null;
    return { userId: payload.sub, method: payload.method };
  } catch {
    return null;
  }
}

/** Which second step, if any, this account must pass after its password. */
export const loginMfaMethodFor = (
  user: { mfaEnabled?: boolean },
  requireMfa: boolean,
): LoginMfaMethod | null => (user.mfaEnabled ? 'totp' : requireMfa ? 'enroll' : null);

/* ------------------------------------------------------------------ *
 * Codes
 * ------------------------------------------------------------------ */

export type CodeCheck = { ok: true; usedRecoveryCode: boolean } | { ok: false; message: string };

/**
 * Check an authenticator code or a recovery code for an enrolled account, and
 * spend it. Callers count a failure towards the account lockout.
 */
export async function verifyAccountCode(userId: unknown, rawCode: unknown): Promise<CodeCheck> {
  const code = typeof rawCode === 'string' ? rawCode.trim() : '';
  if (!code || code.length > 32) return { ok: false, message: 'Enter the code from your authenticator app' };

  const user = await User.findById(userId).select(`mfaEnabled ${TOTP_SELECT}`).lean();
  if (!user?.mfaEnabled) return { ok: false, message: 'Two-step verification is not set up for this account' };

  if (/^\d{6}$/.test(code)) {
    const secret = decrypt(user.mfaTotpSecret);
    if (!secret) return { ok: false, message: 'Two-step verification needs to be set up again. Contact your administrator.' };
    const step = matchingStep(secret, code);
    if (step === null) return { ok: false, message: 'That code is not correct' };
    // Atomic, so the same code cannot be replayed concurrently either.
    const claimed = await User.updateOne(
      { _id: user._id, $or: [{ mfaTotpLastStep: { $exists: false } }, { mfaTotpLastStep: { $lt: step } }] },
      { $set: { mfaTotpLastStep: step } },
    );
    if (claimed.modifiedCount !== 1) return { ok: false, message: 'That code was already used. Wait for the next one.' };
    return { ok: true, usedRecoveryCode: false };
  }

  const hash = hashRecoveryCode(code);
  const spent = await User.updateOne(
    { _id: user._id, mfaRecoveryCodes: hash },
    { $pull: { mfaRecoveryCodes: hash } },
  );
  if (spent.modifiedCount !== 1) return { ok: false, message: 'That code is not correct' };
  return { ok: true, usedRecoveryCode: true };
}

/* ------------------------------------------------------------------ *
 * Enrolment and management
 * ------------------------------------------------------------------ */

/** Start (or restart) enrolment: a new pending secret and its otpauth URI. */
export async function startEnrollment(userId: unknown): Promise<{ secret: string; otpauthUrl: string }> {
  const user = await User.findById(userId).select('email').lean();
  if (!user) throw new Error('User not found');
  const secret = authenticator.generateSecret(20);
  await User.updateOne({ _id: user._id }, { $set: { mfaTotpPendingSecret: encrypt(secret) } });
  const { companyName } = await getOrgIdentity();
  const issuer = companyName?.trim() ? `Karyam (${companyName.trim()})` : 'Karyam';
  return { secret, otpauthUrl: authenticator.keyuri(user.email, issuer, secret) };
}

/**
 * Finish enrolment with a code from the app. Returns the recovery codes,
 * which are shown once.
 */
export async function confirmEnrollment(
  userId: unknown,
  rawCode: unknown,
): Promise<{ ok: true; recoveryCodes: string[] } | { ok: false; message: string }> {
  const code = typeof rawCode === 'string' ? rawCode.trim() : '';
  if (!/^\d{6}$/.test(code)) return { ok: false, message: 'Enter the 6-digit code from your authenticator app' };

  const user = await User.findById(userId).select(TOTP_SELECT).lean();
  const secret = decrypt(user?.mfaTotpPendingSecret);
  if (!user || !secret) return { ok: false, message: 'Start the set-up again: the pending key has expired' };
  const step = matchingStep(secret, code);
  if (step === null) return { ok: false, message: 'That code is not correct. Check the time on your phone and try again.' };

  const { codes, hashes } = newRecoveryCodes();
  await User.updateOne(
    { _id: user._id },
    {
      $set: {
        mfaEnabled: true,
        mfaEnrolledAt: new Date(),
        mfaTotpSecret: encrypt(secret),
        mfaTotpLastStep: step,
        mfaRecoveryCodes: hashes,
      },
      $unset: { mfaTotpPendingSecret: 1 },
    },
  );
  return { ok: true, recoveryCodes: codes };
}

export async function regenerateRecoveryCodes(userId: unknown): Promise<string[]> {
  const { codes, hashes } = newRecoveryCodes();
  await User.updateOne({ _id: userId, mfaEnabled: true }, { $set: { mfaRecoveryCodes: hashes } });
  return codes;
}

/** Remove the authenticator (self-service when not required, or an administrator reset). */
export async function disableMfa(userId: unknown): Promise<void> {
  await User.updateOne(
    { _id: userId },
    {
      $set: { mfaEnabled: false },
      $unset: { mfaTotpSecret: 1, mfaTotpPendingSecret: 1, mfaRecoveryCodes: 1, mfaTotpLastStep: 1, mfaEnrolledAt: 1 },
    },
  );
}

export async function mfaStatus(userId: unknown): Promise<{ enabled: boolean; enrolledAt?: Date; recoveryCodesLeft: number }> {
  const user = await User.findById(userId).select('mfaEnabled mfaEnrolledAt +mfaRecoveryCodes').lean();
  return {
    enabled: !!user?.mfaEnabled,
    enrolledAt: user?.mfaEnrolledAt,
    recoveryCodesLeft: user?.mfaRecoveryCodes?.length ?? 0,
  };
}
