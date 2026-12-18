/**
 * One write path for the HR audit trail.
 *
 * Callers record WHAT happened (action, entity, the field names or state change),
 * never the sensitive values themselves — an Aadhaar number or a salary copied
 * into `changes` would make the audit log a second, less protected copy of it.
 *
 * Never throws: an audit write that fails is logged, and the action it describes
 * stands.
 */
import type { Request } from 'express';
import mongoose from 'mongoose';
import HRAuditLog, { HRAuditEntityType } from '../models/HRAuditLog';
import { logger } from './logger';

export interface HRAuditEntry {
  action: string;
  entityType: HRAuditEntityType;
  entityId?: unknown;
  /** Field names, from/to states, counts — not raw personal data. */
  changes?: Record<string, unknown>;
}

const idOf = (value: unknown): string | null => {
  if (!value) return null;
  const raw = String((value as { _id?: unknown })?._id ?? value);
  return mongoose.isValidObjectId(raw) ? raw : null;
};

/** `actor` is the request (preferred — captures IP and user agent) or a User id for jobs. */
export async function recordHRAudit(actor: Request | unknown, entry: HRAuditEntry): Promise<void> {
  const isRequest = !!actor && typeof actor === 'object' && 'headers' in (actor as object);
  const req = isRequest ? (actor as Request) : null;
  const performedBy = idOf(req ? (req.user as any)?._id : actor);
  if (!performedBy) {
    logger.warn(`HR audit entry "${entry.action}" skipped: no actor`);
    return;
  }
  try {
    await HRAuditLog.create({
      action: entry.action,
      entityType: entry.entityType,
      entityId: idOf(entry.entityId) ?? undefined,
      performedBy,
      changes: entry.changes,
      ipAddress: req?.ip,
      userAgent: req ? String(req.headers['user-agent'] ?? '').slice(0, 300) : undefined,
    });
  } catch (error) {
    logger.error(`HR audit write failed for "${entry.action}": ${(error as Error)?.message}`);
  }
}
