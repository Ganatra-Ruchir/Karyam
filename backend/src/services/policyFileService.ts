/**
 * Storage of policy documents (current and per-version).
 *
 * Uploads arrive in memory (never on the public static path) and are stored
 * on the record — as a data URI, or as AES-GCM ciphertext when the policy is
 * encrypted. `filePath` is `select: false` on both models, so lists never carry
 * document bytes; the file is served on demand by the download endpoints.
 */
import path from 'path';
import multer from 'multer';
import type { Response } from 'express';
import type { IPolicyFileEncryption } from '../models/Policy';
import { decryptFileBuffer, encryptFileBuffer, isEncryptionEnabled } from './policyEncryption';

export const POLICY_FILE_MAX_BYTES = 8 * 1024 * 1024;

const ALLOWED: Record<string, string[]> = {
  '.pdf': ['application/pdf'],
  '.doc': ['application/msword'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  '.txt': ['text/plain'],
};

/** Multer instance for policy documents: memory storage, size cap, extension + MIME allowlist. */
export const policyUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: POLICY_FILE_MAX_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ALLOWED[ext]?.includes(file.mimetype)) cb(null, true);
    else cb(new Error('Only PDF, DOC, DOCX and TXT files are allowed'));
  },
});

export const sanitizeFilename = (name: string): string =>
  name.replace(/[^\w\s.\-]/g, '_').slice(0, 255);

export interface StoredPolicyFile {
  filePath: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  isEncrypted: boolean;
  encryption?: IPolicyFileEncryption;
}

export class PolicyEncryptionUnavailableError extends Error {
  constructor() {
    super('Encryption is not configured on this server. Upload without encryption or ask an administrator to set POLICY_ENCRYPTION_KEY.');
  }
}

export const toStoredFile = (file: Express.Multer.File, encrypt: boolean): StoredPolicyFile => {
  const base = {
    fileName: sanitizeFilename(file.originalname),
    fileSize: file.size,
    mimeType: file.mimetype,
  };
  if (encrypt) {
    if (!isEncryptionEnabled()) throw new PolicyEncryptionUnavailableError();
    const { encrypted, iv, tag, salt } = encryptFileBuffer(file.buffer);
    return { ...base, filePath: `enc:${encrypted}`, isEncrypted: true, encryption: { iv, tag, salt } };
  }
  return { ...base, filePath: `data:${file.mimetype};base64,${file.buffer.toString('base64')}`, isEncrypted: false, encryption: undefined };
};

type StoredDoc = {
  filePath?: string;
  fileName?: string;
  mimeType?: string;
  isEncrypted?: boolean;
  encryption?: IPolicyFileEncryption;
};

export const readStoredFile = (doc: StoredDoc): { buffer: Buffer; mimeType: string; fileName: string } | null => {
  const stored = doc.filePath ?? '';
  if (doc.isEncrypted) {
    if (!stored.startsWith('enc:') || !doc.encryption?.iv) return null;
    const buffer = decryptFileBuffer({ encrypted: stored.slice(4), ...doc.encryption });
    return { buffer, mimeType: doc.mimeType || 'application/octet-stream', fileName: doc.fileName || 'policy' };
  }
  const match = stored.match(/^data:([^;]+);base64,(.+)$/s);
  if (!match) return null;
  return { buffer: Buffer.from(match[2], 'base64'), mimeType: match[1], fileName: doc.fileName || 'policy' };
};

/** Send a stored document. PDFs and text open inline (viewer); Word files download. */
export const sendStoredFile = (res: Response, file: { buffer: Buffer; mimeType: string; fileName: string }): void => {
  const inline = file.mimeType === 'application/pdf' || file.mimeType === 'text/plain';
  const safeName = sanitizeFilename(file.fileName).replace(/"/g, '');
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${safeName}"`);
  res.send(file.buffer);
};
