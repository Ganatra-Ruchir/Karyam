import mongoose, { Document, Schema } from 'mongoose';
import crypto from 'crypto';
import { logger } from '../utils/logger';

/**
 * One person's link to their own Google Calendar.
 *
 * Per user, not per organisation. A single shared service account would put
 * every meeting in one calendar and hand every connected person a view of
 * everyone else's day, and domain-wide delegation needs Workspace admin rights
 * the organisation may not have. Each person connects their own account and can
 * disconnect it, which is also what makes the consent meaningful.
 *
 * ## Tokens are secrets
 *
 * A refresh token is a long-lived key to somebody's calendar and mail identity.
 * Both tokens are encrypted at rest with AES-256-GCM under
 * GOOGLE_TOKEN_ENCRYPTION_KEY, and neither is ever selected by default — the
 * fields are `select: false`, so a stray `.find()` cannot serialise them into a
 * response. Read them through `readToken` below, which is the only decryption
 * path.
 */

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;

/**
 * The key that protects stored tokens.
 *
 * Absent in production this throws rather than falling back to a generated key:
 * a random key per process would silently make every stored token
 * undecryptable after a restart, and the failure would look like Google
 * revoking access rather than like a missing environment variable.
 */
const resolveKey = (): Buffer | null => {
  const raw = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY?.trim();
  if (!raw) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        'GOOGLE_TOKEN_ENCRYPTION_KEY is required to store Google Calendar tokens. '
        + 'Generate one with: openssl rand -hex 32'
      );
    }
    return null;
  }
  const key = Buffer.from(raw, 'hex');
  if (key.length !== 32) {
    throw new Error('GOOGLE_TOKEN_ENCRYPTION_KEY must be 32 bytes as 64 hex characters');
  }
  return key;
};

/** True when tokens can be stored at all. The controller refuses to start a
 *  connection without it rather than storing something it cannot read back. */
export const googleTokenEncryptionConfigured = (): boolean => {
  try {
    return resolveKey() !== null;
  } catch {
    return false;
  }
};

export const sealToken = (plain: string): string => {
  const key = resolveKey();
  if (!key) throw new Error('GOOGLE_TOKEN_ENCRYPTION_KEY is not configured');
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  // iv:tag:ciphertext — self-describing, so a key rotation can be detected
  // rather than producing garbage.
  return [iv.toString('hex'), cipher.getAuthTag().toString('hex'), encrypted.toString('hex')].join(':');
};

export const openToken = (sealed: string): string | null => {
  try {
    const key = resolveKey();
    if (!key) return null;
    const [ivHex, tagHex, dataHex] = sealed.split(':');
    if (!ivHex || !tagHex || !dataHex) return null;
    const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8');
  } catch (error) {
    // A token that will not decrypt is a rotated key or a tampered row. Neither
    // is recoverable here; the caller reconnects.
    logger.warn(`A stored Google token could not be decrypted: ${(error as Error)?.message}`);
    return null;
  }
};

export interface IGoogleCalendarConnection extends Document {
  user: mongoose.Types.ObjectId;
  /** The Google account this is linked to, shown so a person can tell which. */
  googleEmail: string;
  /** Encrypted. Never selected by default — see readToken. */
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: Date;
  /** Which Google calendar meetings are written to. 'primary' unless changed. */
  calendarId: string;
  /** Off pauses syncing without discarding the consent. */
  syncEnabled: boolean;
  lastSyncedAt?: Date;
  lastSyncError?: string;
  createdAt: Date;
  updatedAt: Date;
}

const schema = new Schema<IGoogleCalendarConnection>({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
  googleEmail: { type: String, required: true, trim: true, lowercase: true },
  accessToken: { type: String, required: true, select: false },
  refreshToken: { type: String, required: true, select: false },
  accessTokenExpiresAt: { type: Date, required: true },
  calendarId: { type: String, default: 'primary', trim: true },
  syncEnabled: { type: Boolean, default: true, index: true },
  lastSyncedAt: { type: Date },
  lastSyncError: { type: String, trim: true, maxlength: 500 },
}, { timestamps: true });

/**
 * Tokens are stripped from every serialisation, belt and braces alongside
 * `select: false`: a document loaded with `.select('+accessToken')` for a
 * refresh must not be able to reach a response body by being returned directly.
 */
const stripSecrets = (_doc: unknown, ret: Record<string, unknown>) => {
  delete ret.accessToken;
  delete ret.refreshToken;
  return ret;
};
schema.set('toJSON', { transform: stripSecrets });
schema.set('toObject', { transform: stripSecrets });

export default mongoose.model<IGoogleCalendarConnection>('GoogleCalendarConnection', schema);
