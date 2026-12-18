import crypto from 'crypto';
import { logger } from '../utils/logger';

const ALGORITHM = 'aes-256-gcm';
const KEY_LENGTH = 32;
const IV_LENGTH = 12;
const SALT_LENGTH = 32;
const ITERATIONS = 100000;

/**
 * The master key, from POLICY_ENCRYPTION_KEY (64 hex characters).
 *
 * There is deliberately no fallback. A key generated at startup would encrypt
 * documents that become unreadable at the next restart, so without a configured
 * key encryption is simply unavailable and callers must refuse the request.
 */
const loadMasterKey = (): Buffer | null => {
  const raw = process.env.POLICY_ENCRYPTION_KEY?.trim();
  if (!raw) return null;
  if (!/^[0-9a-fA-F]{64}$/.test(raw)) {
    logger.error('POLICY_ENCRYPTION_KEY must be 64 hex characters; policy encryption is disabled');
    return null;
  }
  return Buffer.from(raw, 'hex');
};

const MASTER_KEY = loadMasterKey();

export interface EncryptedData {
  encrypted: string;
  iv: string;
  tag: string;
  salt: string;
}

export const isEncryptionEnabled = (): boolean => MASTER_KEY !== null;

const requireKey = (): Buffer => {
  if (!MASTER_KEY) throw new Error('Policy encryption is not configured');
  return MASTER_KEY;
};

const deriveKey = (salt: Buffer): Buffer =>
  crypto.pbkdf2Sync(requireKey(), salt, ITERATIONS, KEY_LENGTH, 'sha512');

/** Encrypt raw bytes; the ciphertext comes back base64-encoded. */
export const encryptFileBuffer = (buffer: Buffer): EncryptedData => {
  const iv = crypto.randomBytes(IV_LENGTH);
  const salt = crypto.randomBytes(SALT_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, deriveKey(salt), iv);
  const encrypted = Buffer.concat([cipher.update(buffer), cipher.final()]);
  return {
    encrypted: encrypted.toString('base64'),
    iv: iv.toString('hex'),
    tag: cipher.getAuthTag().toString('hex'),
    salt: salt.toString('hex'),
  };
};

/** Inverse of encryptFileBuffer. Throws if the data was tampered with or the key changed. */
export const decryptFileBuffer = (data: EncryptedData): Buffer => {
  const decipher = crypto.createDecipheriv(ALGORITHM, deriveKey(Buffer.from(data.salt, 'hex')), Buffer.from(data.iv, 'hex'));
  decipher.setAuthTag(Buffer.from(data.tag, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(data.encrypted, 'base64')), decipher.final()]);
};

/** Generate a key suitable for POLICY_ENCRYPTION_KEY (for setup). */
export const generateEncryptionKey = (): string => crypto.randomBytes(KEY_LENGTH).toString('hex');

/** One-way hash (signature fingerprints and the like). */
export const hashSensitiveData = (data: string): string =>
  crypto.createHash('sha256').update(data).digest('hex');

export const verifyHash = (data: string, hash: string): boolean => {
  const dataHash = Buffer.from(hashSensitiveData(data));
  const expected = Buffer.from(hash);
  return dataHash.length === expected.length && crypto.timingSafeEqual(dataHash, expected);
};

export default {
  encryptFileBuffer,
  decryptFileBuffer,
  generateEncryptionKey,
  hashSensitiveData,
  verifyHash,
  isEncryptionEnabled,
};
