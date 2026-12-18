/**
 * Who may see and act on whose performance records.
 *
 * Three tiers, decided from permissions and the reporting line — never from a
 * role label:
 *
 *   - everyone sees their own reviews, goals, plans and the feedback about them;
 *   - a `view_performance` holder also sees the people who report to them,
 *     directly or through their own reports;
 *   - `view_team_performance` (and root) sees the whole organisation.
 *
 * `view_performance` used to open every record in the company to every manager.
 */
import mongoose from 'mongoose';
import TeamMember from '../models/TeamMember';
import { holdsAllPermissions, isRoot } from '../utils/authorization';
import { findLinkedTeamMemberId } from '../utils/teamMemberResolver';

/** Reporting chains deeper than this are not walked (and a cycle cannot hang a request). */
const MAX_DEPTH = 10;
const MAX_REPORTS = 5000;

export interface PerformanceScope {
  /** Organisation-wide reach. */
  all: boolean;
  /** The caller's own TeamMember record, when they have one. */
  self: mongoose.Types.ObjectId | null;
  /** Everyone reporting to the caller, directly or indirectly (excludes `self`). */
  managed: mongoose.Types.ObjectId[];
}

export const canViewOrgPerformance = (user: unknown): boolean =>
  isRoot(user as any) || holdsAllPermissions(user, ['view_team_performance']);

/** TeamMember ids below `managerId` in the reporting line. */
export async function reportsOf(managerId: mongoose.Types.ObjectId): Promise<mongoose.Types.ObjectId[]> {
  const seen = new Set<string>([String(managerId)]);
  const out: mongoose.Types.ObjectId[] = [];
  let frontier: mongoose.Types.ObjectId[] = [managerId];
  for (let depth = 0; depth < MAX_DEPTH && frontier.length > 0 && out.length < MAX_REPORTS; depth += 1) {
    const rows = await TeamMember.find({ manager: { $in: frontier } }).select('_id').lean();
    frontier = [];
    for (const row of rows) {
      const id = String(row._id);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(row._id as mongoose.Types.ObjectId);
      frontier.push(row._id as mongoose.Types.ObjectId);
    }
  }
  return out;
}

export async function performanceScope(user: any): Promise<PerformanceScope> {
  const all = canViewOrgPerformance(user);
  const self = await findLinkedTeamMemberId(user);
  const managed = !all && self && holdsAllPermissions(user, ['view_performance']) ? await reportsOf(self) : [];
  return { all, self, managed };
}

/** Ids whose records the caller may read; null means no restriction. */
export function visibleMemberIds(scope: PerformanceScope): mongoose.Types.ObjectId[] | null {
  if (scope.all) return null;
  return scope.self ? [scope.self, ...scope.managed] : [...scope.managed];
}

export function canSeeMember(scope: PerformanceScope, teamMemberId: unknown): boolean {
  if (scope.all) return true;
  const id = String((teamMemberId as { _id?: unknown })?._id ?? teamMemberId ?? '');
  if (!id) return false;
  if (scope.self && String(scope.self) === id) return true;
  return scope.managed.some((m) => String(m) === id);
}

/** May the caller act ON this member (review them, open a plan)? Never themselves. */
export function canManageMember(scope: PerformanceScope, teamMemberId: unknown): boolean {
  const id = String((teamMemberId as { _id?: unknown })?._id ?? teamMemberId ?? '');
  if (!id) return false;
  if (scope.self && String(scope.self) === id) return false;
  if (scope.all) return true;
  return scope.managed.some((m) => String(m) === id);
}

export const isObjectId = (value: unknown): value is string =>
  typeof value === 'string' && mongoose.isValidObjectId(value);
