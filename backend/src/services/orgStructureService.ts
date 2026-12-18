/**
 * Department and location membership for team members.
 *
 * A member belongs to a Department by id (`departmentId`); `department` keeps
 * the name alongside for the many readers that group or filter by it. Records
 * from before the link carry only a name — those are matched by name until the
 * one-off migration (scripts/migrateTeamMemberDepartments.js) links them.
 */
import mongoose, { FilterQuery } from 'mongoose';
import Department from '../models/Department';
import Location from '../models/Location';
import { ITeamMember, TEAM_MEMBER_FIELDS } from '../models/TeamMember';

/** Case-insensitive comparison for department names (IAM-26). */
export const NAME_COLLATION = { locale: 'en', strength: 2 } as const;

const readString = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

// Both arms carry every key: the backend compiles without strictNullChecks,
// where narrowing on `ok` does not take effect.
export type Resolution<T> =
  | { ok: true; value: T; status?: undefined; message?: undefined }
  | { ok: false; value?: undefined; status: number; message: string };

/**
 * Turn the department part of a create/update body into the fields to write.
 *
 *   departmentId: '<id>'  → that active Department (name copied alongside)
 *   departmentId: '' / null with no name → clear both
 *   department: '<name>'  → the Department with that name (any case), or, for
 *                           organisations without departments yet, one of the
 *                           original fixed fields
 *
 * Returns `null` value when the body says nothing about department.
 */
export async function resolveDepartmentInput(body: Record<string, unknown>): Promise<
  Resolution<{ departmentId: mongoose.Types.ObjectId | null; department: string | null } | null>
> {
  const hasId = Object.prototype.hasOwnProperty.call(body, 'departmentId');
  const hasName = Object.prototype.hasOwnProperty.call(body, 'department');
  if (!hasId && !hasName) return { ok: true, value: null };

  const id = hasId ? readString(body.departmentId) : '';
  if (id) {
    if (!mongoose.isValidObjectId(id)) return { ok: false, status: 400, message: 'Invalid department' };
    const dept = await Department.findOne({ _id: id, isActive: true }).select('name').lean();
    if (!dept) return { ok: false, status: 400, message: 'That department does not exist or is inactive' };
    return { ok: true, value: { departmentId: dept._id as mongoose.Types.ObjectId, department: dept.name } };
  }

  const name = hasName ? readString(body.department) : '';
  if (!name) return { ok: true, value: { departmentId: null, department: null } };

  const byName = await Department.findOne({ name, isActive: true })
    .collation(NAME_COLLATION)
    .select('name')
    .lean();
  if (byName) {
    return { ok: true, value: { departmentId: byName._id as mongoose.Types.ObjectId, department: byName.name } };
  }
  if ((TEAM_MEMBER_FIELDS as readonly string[]).includes(name)) {
    return { ok: true, value: { departmentId: null, department: name } };
  }
  return { ok: false, status: 400, message: `Unknown department "${name}"` };
}

/** Members of a department: linked by id, or legacy rows carrying only its name. */
export function departmentMemberFilter(dept: { _id: unknown; name: string }): FilterQuery<ITeamMember> {
  return {
    $or: [
      { departmentId: dept._id },
      { departmentId: { $in: [null, undefined] }, department: dept.name },
    ],
  } as FilterQuery<ITeamMember>;
}

/** `locationId` from a body: an active Location, '' / null to clear, absent → null value. */
export async function resolveLocationInput(body: Record<string, unknown>): Promise<
  Resolution<{ locationId: mongoose.Types.ObjectId | null } | null>
> {
  if (!Object.prototype.hasOwnProperty.call(body, 'locationId')) return { ok: true, value: null };
  const id = readString(body.locationId);
  if (!id) return { ok: true, value: { locationId: null } };
  if (!mongoose.isValidObjectId(id)) return { ok: false, status: 400, message: 'Invalid location' };
  const loc = await Location.findOne({ _id: id, isActive: true }).select('_id').lean();
  if (!loc) return { ok: false, status: 400, message: 'That location does not exist or is inactive' };
  return { ok: true, value: { locationId: loc._id as mongoose.Types.ObjectId } };
}

/** An IANA time zone name the runtime recognises, e.g. "Asia/Kolkata". */
export function isValidTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value.trim() });
    return true;
  } catch {
    return false;
  }
}
