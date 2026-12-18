/**
 * At-rest encryption for government identifiers and bank account numbers.
 *
 * Values are stored as `enc:v1:<iv>:<tag>:<ciphertext>` (AES-256-GCM, hex), so
 * the schema fields stay plain strings and a value written before encryption
 * was configured still reads back as itself.
 *
 * The key is STATUTORY_ENCRYPTION_KEY: 32 bytes as 64 hex characters or as
 * base64. In production a missing or malformed key fails closed — statutory
 * data can be neither written nor read (callers answer 503). Outside
 * production, values are stored as given with a warning, so local development
 * works without the key.
 */
import crypto from 'crypto';
import { logger } from '../../utils/logger';

const PREFIX = 'enc:v1:';
const KEY_ENV = 'STATUTORY_ENCRYPTION_KEY';
let warned = false;

export class StatutoryKeyMissingError extends Error {
  constructor() {
    super(`${KEY_ENV} is not configured`);
  }
}

const isProduction = () => process.env.NODE_ENV === 'production';

const key = (): Buffer | null => {
  const raw = process.env[KEY_ENV]?.trim();
  if (raw) {
    if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
    const decoded = Buffer.from(raw, 'base64');
    if (decoded.length === 32) return decoded;
  }
  if (!warned) {
    warned = true;
    logger.warn(`${KEY_ENV} is missing or not 32 bytes (64 hex chars or base64)${isProduction() ? '; statutory data is unavailable' : '; statutory identifiers are stored unencrypted in this environment'}`);
  }
  return null;
};

/** False in production when the key is missing: statutory data must not be served or stored. */
export const statutoryCryptoReady = (): boolean => !!key() || !isProduction();

export const isEncrypted = (value: unknown): boolean => typeof value === 'string' && value.startsWith(PREFIX);

export function encryptField(value: string | undefined | null): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (isEncrypted(value)) return value;
  const k = key();
  if (!k) {
    if (isProduction()) throw new StatutoryKeyMissingError();
    return value;
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', k, iv);
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `${PREFIX}${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${data.toString('hex')}`;
}

export function decryptField(value: string | undefined | null): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const k = key();
  if (!isEncrypted(value)) return !k && isProduction() ? undefined : value;
  if (!k) return undefined;
  try {
    const [ivHex, tagHex, dataHex] = value.slice(PREFIX.length).split(':');
    const decipher = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8');
  } catch {
    logger.warn(`Could not decrypt a protected field (wrong ${KEY_ENV}?)`);
    return undefined;
  }
}

/** "••••••••1234": everything but the last `visible` characters hidden. */
export function maskValue(value: string | undefined | null, visible = 4): string | undefined {
  if (!value) return undefined;
  const plain = String(value);
  if (plain.length <= visible) return '•'.repeat(plain.length);
  return `${'•'.repeat(plain.length - visible)}${plain.slice(-visible)}`;
}

export const maskDecrypted = (value: string | undefined | null, visible = 4): string | undefined =>
  maskValue(decryptField(value), visible);
