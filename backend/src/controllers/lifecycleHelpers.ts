import { Request, Response } from 'express';
import mongoose from 'mongoose';
import TeamMember from '../models/TeamMember';
import { findLinkedTeamMemberId } from '../utils/teamMemberResolver';
import { canViewSalaries } from '../utils/teamMemberSerializer';
import { holdsAllPermissions, isRoot } from '../utils/authorization';
import type { PermissionName } from '../constants/permissions';
import { logger } from '../utils/logger';

export const MEMBER_SELECT = 'firstName lastName teamMemberId position department status';
export const DECIDER_SELECT = 'name email';

export const MIN_REASON = 5;

export const isId = (v: unknown): v is string => typeof v === 'string' && mongoose.isValidObjectId(v);

export const text = (v: unknown, max = 4000): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** A reason of at least MIN_REASON characters, or null. */
export const reasonFrom = (v: unknown): string | null => {
  const r = text(v, 2000);
  return r.length >= MIN_REASON ? r : null;
};

export const holdsAny = (user: unknown, permissions: PermissionName[]): boolean =>
  isRoot(user as any) || permissions.some((p) => holdsAllPermissions(user, [p]));

export async function ownTeamMemberId(req: Request): Promise<string | null> {
  const id = await findLinkedTeamMemberId(req.user as any);
  return id ? String(id) : null;
}

export async function activeMember(id: unknown) {
  if (!isId(id)) return null;
  return TeamMember.findOne({ _id: id, status: 'active' })
    .select('_id userId firstName lastName position department departmentId locationId salary hireDate manager')
    .lean();
}

/** Salary figures leave the server only for view_salaries holders. */
export function withoutSalary<T>(row: T, req: Request, fields: string[]): T {
  if (!row || canViewSalaries(req.user as any)) return row;
  const out = { ...(row as any) };
  for (const f of fields) delete out[f];
  return out;
}

export function fail(res: Response, error: unknown, what: string) {
  const err = error as { name?: string; code?: number; message?: string };
  if (err?.code === 11000) {
    return res.status(409).json({ message: `An open ${what} already exists for this team member` });
  }
  if (err?.name === 'ValidationError' || err?.name === 'CastError') {
    return res.status(400).json({ message: err.message || `Invalid ${what}` });
  }
  logger.error(`Lifecycle ${what} error: ${err?.message}`);
  return res.status(500).json({ message: `Could not process the ${what}` });
}

export const ok = (res: Response, data: unknown, status = 200) => res.status(status).json({ success: true, data });
