import { Request, Response } from 'express';
import crypto from 'crypto';
import TeamMember from '../models/TeamMember';
import Task from '../models/Task';
import User from '../models/User';
import { nextSequence } from '../models/Counter';
import { sendWelcomeEmail } from '../utils/emailService';
import { isAllowedEmailDomain, allowedEmailDomainsMessage } from '../utils/emailDomain';
import { parseDate } from '../utils/parseDate';
import { logger } from '../utils/logger';
import { searchRegex } from '../utils/textSafety';
import { notify } from '../utils/realtime';
import { holdsAllPermissions, isRoot } from '../utils/authorization';
import { revokeUserAccess } from '../utils/accessRevocation';
import { recordHRAudit } from '../utils/hrAudit';
import { serializeTeamMember, serializeTeamMembers } from '../utils/teamMemberSerializer';
import { resolveDepartmentInput, resolveLocationInput } from '../services/orgStructureService';
import mongoose from 'mongoose';

async function generateNextTeamMemberId(): Promise<string> {
  // First call seeds from the existing max so existing team members aren't clobbered.
  // After that, the atomic $inc on the Counter doc guarantees uniqueness under load.
  // Accepts both legacy `EMP\d+` and current `TM-\d+` so the counter resumes from
  // the highest existing numeric ID regardless of when the prefix changed.
  const CounterModel = (await import('../models/Counter')).default;
  const counter = await CounterModel.findById('teamMemberId').lean();
  if (!counter) {
    const teamMembers = await TeamMember.find(
      { teamMemberId: { $regex: /^(?:EMP|TM-)\d+$/ } },
      { teamMemberId: 1 },
    ).lean();
    const lastSeq = teamMembers.reduce((max, e) => {
      const m = e.teamMemberId?.match(/^(?:EMP|TM-)(\d+)$/);
      const n = m ? parseInt(m[1], 10) : 0;
      return n > max ? n : max;
    }, 0);
    await CounterModel.create({ _id: 'teamMemberId', seq: lastSeq });
  }
  const seq = await nextSequence('teamMemberId');
  return `TM-${seq.toString().padStart(4, '0')}`;
}

// `department`/`departmentId` and `locationId` are resolved separately (see
// orgStructureService) so they are written as a validated pair.
const TEAM_MEMBER_UPDATE_ALLOWED_FIELDS = [
  'firstName', 'lastName', 'phone', 'position',
  'hireDate', 'status', 'avatarUrl', 'address', 'emergencyContact',
  'skills', 'socialProfiles', 'documents', 'manager', 'shift', 'biometricId',
  'gender', 'maritalStatus', 'dateOfBirth', 'bloodGroup',
] as const;

// Pay is a payroll decision, separate from maintaining the record.
const TEAM_MEMBER_SALARY_FIELDS = ['salary', 'salaryType'] as const;
// `teamMemberId` is generated and `userId` is the login link — neither is ever
// written through a generic update. Linking a login is `linkTeamMemberAccount`.

// Fields the new-team-member form may set. `teamMemberId` and `userId` are
// always generated server-side and are deliberately absent.
const TEAM_MEMBER_CREATE_ALLOWED_FIELDS = [
  'firstName', 'lastName', 'phone', 'position',
  'hireDate', 'status', 'avatarUrl', 'address', 'emergencyContact',
  'skills', 'socialProfiles', 'manager', 'shift', 'biometricId',
  'gender', 'maritalStatus', 'dateOfBirth', 'bloodGroup',
  'salary', 'salaryType',
] as const;

// Fields a user is allowed to change on their OWN team member record without
// the `update_team_member` permission. Deliberately excludes legal-identity
// (firstName/lastName/email/teamMemberId/gender/dateOfBirth), payroll
// (salary/salaryType), and HR-controlled fields
// (department/position/manager/shift/status/hireDate).
//
// maritalStatus and bloodGroup are here because they genuinely change and are
// the teamMember's own to correct; gender and dateOfBirth are not, because they
// are identity data that HR records from documents at onboarding.
const TEAM_MEMBER_SELF_EDIT_ALLOWED_FIELDS = [
  'phone', 'address', 'emergencyContact', 'skills', 'socialProfiles',
  'maritalStatus', 'bloodGroup',
] as const;

const GENDER_VALUES = ['male', 'female', 'other', 'prefer_not_to_say'];
const MARITAL_STATUS_VALUES = ['single', 'married'];
const BLOOD_GROUP_VALUES = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

/**
 * Fields the new-team-member form must supply. Returns an error message, or null
 * when the record is acceptable.
 *
 * Values are checked against the enum here as well as in the schema: a bad enum
 * value would otherwise surface as an opaque Mongoose ValidationError after the
 * User account has already been created and the welcome email sent.
 */
function validateRequiredDemographics(data: Record<string, any>): string | null {
  if (!data.department && !data.departmentId) {
    return 'Department is required';
  }
  if (!GENDER_VALUES.includes(data.gender)) {
    return `Gender is required and must be one of: ${GENDER_VALUES.join(', ')}`;
  }
  if (!BLOOD_GROUP_VALUES.includes(data.bloodGroup)) {
    return `Blood group is required and must be one of: ${BLOOD_GROUP_VALUES.join(', ')}`;
  }
  if (data.maritalStatus !== undefined && !MARITAL_STATUS_VALUES.includes(data.maritalStatus)) {
    return `Marital status must be one of: ${MARITAL_STATUS_VALUES.join(', ')}`;
  }

  const dob = parseDate(data.dateOfBirth);
  if (!dob) {
    return 'Date of birth is required and must be a valid date';
  }
  if (dob > new Date()) {
    return 'Date of birth cannot be in the future';
  }
  data.dateOfBirth = dob;

  return null;
}

export function pickAllowedFields(body: Record<string, any>, allowed: readonly string[]) {
  const out: Record<string, any> = {};
  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(body, key)) out[key] = body[key];
  }
  return out;
}

const SAFE_URL_PROTOCOLS = new Set(['http:', 'https:']);
const SOCIAL_PROFILE_KEYS = ['linkedin', 'instagram', 'twitter', 'portfolio'] as const;
const PROFICIENCY_VALUES = ['beginner', 'intermediate', 'advanced', 'expert'];
const DOCUMENT_TYPES = ['resume', 'certificate', 'id', 'other'];

/**
 * Profile and document links are rendered straight into `href` attributes in the
 * UI. Anything other than http(s) — `javascript:`, `data:`, `vbscript:` — would
 * execute in the viewer's session, so the protocol is validated at the write
 * boundary rather than trusted at render time.
 */
export function isSafeHttpUrl(value: string): boolean {
  try {
    return SAFE_URL_PROTOCOLS.has(new URL(value).protocol);
  } catch {
    return false;
  }
}

/** Returns an error message, or null when every supplied link is acceptable. */
export function validateSocialProfiles(socialProfiles: unknown): string | null {
  if (socialProfiles === undefined) return null;
  if (!socialProfiles || typeof socialProfiles !== 'object' || Array.isArray(socialProfiles)) {
    return 'socialProfiles must be an object';
  }
  for (const key of SOCIAL_PROFILE_KEYS) {
    const raw = (socialProfiles as Record<string, unknown>)[key];
    if (raw === undefined || raw === null || raw === '') continue;
    if (typeof raw !== 'string' || !isSafeHttpUrl(raw.trim())) {
      return `${key} must be a valid http(s) URL`;
    }
  }
  return null;
}

/**
 * Returns an error message, or null when the skills array is acceptable.
 * `undefined` is rejected by the callers rather than written through — assigning
 * it to the path wipes the stored array.
 */
export function validateSkills(skills: unknown): string | null {
  if (skills === undefined) return null;
  if (!Array.isArray(skills)) return 'skills must be an array';
  for (const skill of skills) {
    if (!skill || typeof skill !== 'object') return 'Each skill must be an object';
    const { name, proficiency } = skill as Record<string, unknown>;
    if (typeof name !== 'string' || !name.trim()) return 'Each skill needs a name';
    if (typeof proficiency !== 'string' || !PROFICIENCY_VALUES.includes(proficiency)) {
      return `Each skill needs a proficiency of: ${PROFICIENCY_VALUES.join(', ')}`;
    }
  }
  return null;
}

/** Legacy profile document links are rendered as hrefs, so each must be http(s). */
export function validateDocumentLinks(documents: unknown): string | null {
  if (documents === undefined) return null;
  if (!Array.isArray(documents)) return 'documents must be an array';
  for (const doc of documents) {
    if (!doc || typeof doc !== 'object') return 'Each document must be an object';
    const { type, name, url } = doc as Record<string, unknown>;
    if (typeof type !== 'string' || !DOCUMENT_TYPES.includes(type)) {
      return `Document type must be one of: ${DOCUMENT_TYPES.join(', ')}`;
    }
    if (typeof name !== 'string' || !name.trim()) return 'Each document needs a name';
    if (typeof url !== 'string' || !isSafeHttpUrl(url.trim())) return 'Document url must be a valid http(s) URL';
  }
  return null;
}

/** Shared shape checks for any update that may carry skills, social or document links. */
export function validateProfileSubdocuments(update: Record<string, any>): string | null {
  if (Object.prototype.hasOwnProperty.call(update, 'skills')) {
    if (update.skills === undefined) return 'skills must be an array';
    const err = validateSkills(update.skills);
    if (err) return err;
  }
  if (Object.prototype.hasOwnProperty.call(update, 'socialProfiles')) {
    const err = validateSocialProfiles(update.socialProfiles);
    if (err) return err;
  }
  if (Object.prototype.hasOwnProperty.call(update, 'documents')) {
    const err = validateDocumentLinks(update.documents);
    if (err) return err;
  }
  return null;
}

/** May write salary / salaryType on a record. */
export function isPrivilegedTeamMemberEditor(user: any): boolean {
  return !!user && holdsAllPermissions(user, ['update_salary']);
}

/** Department + location from a body into `target`; returns an error response tuple or null. */
async function applyOrgPlacement(
  body: Record<string, any>,
  target: Record<string, any>,
): Promise<{ status: number; message: string } | null> {
  const dept = await resolveDepartmentInput(body ?? {});
  if (!dept.ok) return { status: dept.status, message: dept.message };
  if (dept.value) {
    target.department = dept.value.department;
    target.departmentId = dept.value.departmentId;
  }
  const loc = await resolveLocationInput(body ?? {});
  if (!loc.ok) return { status: loc.status, message: loc.message };
  if (loc.value) target.locationId = loc.value.locationId;
  return null;
}

/** Ids-only change signal to the member and to everyone who may list members. */
function signalTeamMemberChange(event: 'teamMember:created' | 'teamMember:updated', member: { _id: unknown; userId?: unknown; status?: string }) {
  notify(event, { _id: String(member._id), status: member.status ?? null }, {
    users: member.userId ? [member.userId as any] : [],
    permissions: ['view_team_members'],
  });
}
import { getPaginationOptions, createPaginatedResponse, getFieldSelection } from '../utils/pagination';
import { getCachedResult, invalidateCache } from '../utils/cache';
import { resolveOrLinkTeamMember, TeamMemberLinkError } from '../utils/teamMemberResolver';
// Socket will be imported dynamically to avoid circular dependency

/**
 * A minimal directory of colleagues: id and name, nothing else.
 *
 * Deliberately unprivileged. Several self-service flows need to name a
 * colleague — handing work over while on leave, above all — and the full
 * `/team-members` listing requires `view_team_members`, which no ordinary user
 * holds. Asking for it there returned 403 and took the whole page down with it.
 *
 * Carries no salary, no contact details, no employment terms: this answers "who
 * can I hand over to", which is not the same question as "show me the team
 * records", and only the first is everyone's to ask.
 */
const DIRECTORY_SELECT = '_id firstName lastName teamMemberId position department status';

export const getTeamMemberDirectory = async (req: Request, res: Response) => {
  try {
    const filter: Record<string, any> = req.query.includeInactive === 'true'
      ? {}
      : { status: 'active' };

    // `ids` resolves the labels of members a picker already holds.
    if (typeof req.query.ids === 'string' && req.query.ids) {
      const ids = req.query.ids.split(',').filter((id) => mongoose.isValidObjectId(id)).slice(0, 100);
      const rows = await TeamMember.find({ _id: { $in: ids } }).select(DIRECTORY_SELECT).lean();
      return res.json(rows);
    }

    const pattern = searchRegex(req.query.search);
    if (pattern) {
      filter.$or = [
        { firstName: pattern }, { lastName: pattern }, { teamMemberId: pattern }, { position: pattern },
      ];
    }

    // Root's own record is a system account and never listed.
    const rootUserIds = (await User.find({ role: 'root' }).select('_id').lean()).map((u) => u._id);
    if (rootUserIds.length > 0) filter.userId = { $nin: rootUserIds };

    // Without `page` the legacy shape (the whole list as an array) is kept for
    // existing callers; pickers ask for pages.
    if (req.query.page === undefined) {
      const teamMembers = await TeamMember.find(filter)
        .select(DIRECTORY_SELECT)
        .sort({ firstName: 1, lastName: 1 })
        .lean();
      return res.json(teamMembers);
    }

    const { page, limit, skip } = getPaginationOptions(req);
    const [rows, total] = await Promise.all([
      TeamMember.find(filter).select(DIRECTORY_SELECT).sort({ firstName: 1, lastName: 1 }).skip(skip).limit(limit).lean(),
      TeamMember.countDocuments(filter),
    ]);
    res.json(createPaginatedResponse(rows, total, { page, limit, skip }));
  } catch (error: any) {
    logger.error('Error fetching team member directory', { error: error?.message });
    res.status(500).json({ message: 'Error fetching the team directory' });
  }
};

const COLLEAGUE_SELECT = '_id firstName lastName position department';
const COLLEAGUE_DEFAULT_LIMIT = 20;
const COLLEAGUE_MAX_LIMIT = 50;

/**
 * A small, searchable list of active colleagues for pickers any member uses
 * (leave handover, donation recipient). Login only, so it returns names and
 * roles and nothing else, and never the whole organisation in one response.
 * The caller and root's system record are left out.
 */
export const getColleagues = async (req: Request, res: Response) => {
  try {
    const requested = Number.parseInt(String(req.query.limit ?? ''), 10);
    const limit = Number.isFinite(requested) && requested > 0
      ? Math.min(requested, COLLEAGUE_MAX_LIMIT)
      : COLLEAGUE_DEFAULT_LIMIT;

    const filter: Record<string, any> = { status: 'active' };
    const pattern = searchRegex(req.query.search);
    if (pattern) {
      filter.$or = [{ firstName: pattern }, { lastName: pattern }, { position: pattern }, { department: pattern }];
    }

    const excludedUsers = (await User.find({ role: 'root' }).select('_id').lean()).map((u) => u._id);
    if (req.user?._id) excludedUsers.push(req.user._id as any);
    filter.userId = { $nin: excludedUsers };

    const rows = await TeamMember.find(filter)
      .select(COLLEAGUE_SELECT)
      .sort({ firstName: 1, lastName: 1 })
      .limit(limit)
      .lean();
    res.json({ success: true, data: rows });
  } catch (error: any) {
    logger.error('Error fetching colleagues', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error fetching colleagues' });
  }
};

export const getMyTeamMember = async (req: Request, res: Response) => {
  try {
    if (!req.user?._id) {
      return res.status(401).json({ message: 'Not authenticated' });
    }

    // resolveOrLinkTeamMember adopts an existing unlinked record for this email
    // before creating a new one. The previous inline auto-create went straight
    // to insert, which threw a duplicate-key error on the unique `email` index
    // for every user HR had already registered — leaving the client with no
    // team member id and, downstream, "Failed to load leave data".
    const teamMemberId = await resolveOrLinkTeamMember(req.user as any);

    const teamMember = await TeamMember.findById(teamMemberId)
      .populate('manager', 'firstName lastName teamMemberId email avatarUrl position')
      .populate('shift', 'name startTime endTime')
      .lean();

    res.json(serializeTeamMember(teamMember, req.user as any));
  } catch (error: any) {
    if (error instanceof TeamMemberLinkError) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    res.status(500).json({ message: 'Error fetching team member record', error: error.message });
  }
};

// Self-service update: limited to safe fields, no extra permission required.
// The whitelist is enforced server-side via pickAllowedFields — anything else
// in the body (salary, department, manager, status, etc.) is silently dropped.
export const updateMyTeamMember = async (req: Request, res: Response) => {
  try {
    if (!req.user?._id) {
      return res.status(401).json({ message: 'Not authenticated' });
    }

    const update = pickAllowedFields(req.body, TEAM_MEMBER_SELF_EDIT_ALLOWED_FIELDS);
    if (Object.keys(update).length === 0) {
      return res.status(400).json({ message: 'No editable fields provided' });
    }

    const shapeError = validateProfileSubdocuments(update);
    if (shapeError) {
      return res.status(400).json({ message: shapeError });
    }

    const teamMember = await TeamMember.findOneAndUpdate(
      { userId: req.user._id },
      update,
      { new: true, runValidators: true }
    )
      .populate('manager', 'firstName lastName teamMemberId email avatarUrl position')
      .populate('shift', 'name startTime endTime');

    if (!teamMember) {
      return res.status(404).json({ message: 'Team Member record not found for current user' });
    }

    await invalidateCache('teamMembers');
    await invalidateCache(`teamMember:${teamMember._id}`);
    signalTeamMemberChange('teamMember:updated', teamMember);
    res.json(serializeTeamMember(teamMember, req.user as any));
  } catch (error: any) {
    res.status(400).json({ message: 'Error updating profile', error: error.message });
  }
};

export const getAllTeamMembers = async (req: Request, res: Response) => {
  try {
    const { includeTerminated, userId } = req.query;
    
    // Single-record lookup by linked user. The route gate has already
    // established that this is either the caller's own id or that the caller
    // holds `view_team_members`; validating the shape here keeps a non-string
    // or malformed value from reaching the query as a Mongo operator or
    // blowing up as a CastError.
    if (userId !== undefined) {
      if (typeof userId !== 'string' || !mongoose.isValidObjectId(userId)) {
        return res.status(400).json({ message: 'Invalid userId' });
      }
      const teamMember = await TeamMember.findOne({ userId }).lean();
      if (!teamMember) {
        return res.json([]);
      }
      return res.json([serializeTeamMember(teamMember, req.user as any)]);
    }
    
    const filter: any = includeTerminated === 'true' ? {} : { status: { $ne: 'terminated' } };
    const { status, department, departmentId, locationId, manager } = req.query;
    if (typeof status === 'string' && ['active', 'inactive', 'terminated'].includes(status)) {
      filter.status = status;
    }
    if (typeof departmentId === 'string' && mongoose.isValidObjectId(departmentId)) {
      filter.departmentId = departmentId;
    } else if (typeof department === 'string' && department.trim()) {
      filter.department = department.trim();
    }
    if (typeof locationId === 'string' && mongoose.isValidObjectId(locationId)) filter.locationId = locationId;
    if (typeof manager === 'string' && mongoose.isValidObjectId(manager)) filter.manager = manager;
    const pattern = searchRegex(req.query.search);
    if (pattern) {
      filter.$or = [
        { firstName: pattern }, { lastName: pattern }, { email: pattern },
        { teamMemberId: pattern }, { position: pattern },
      ];
    }
    
    // Root is a system account — team members linked to root never appear in listings
    const rootUsers = await User.find({ role: 'root' }).select('_id').lean();
    const rootUserIds = rootUsers.map(u => u._id);
    if (rootUserIds.length > 0) {
      filter.userId = { $nin: rootUserIds };
    }

    const { page, limit, skip } = getPaginationOptions(req);
    const fields = getFieldSelection(req);

    // Prefix must match the `invalidateCache('teamMembers')` calls below — the
    // invalidator is a prefix scan, so `team members:` (with a space) was never
    // cleared and every write left stale rows for the full TTL.
    // A RegExp stringifies to {}, so the search text is keyed explicitly.
    const cacheKey = `teamMembers:list:${JSON.stringify(filter)}:${pattern?.source ?? ''}:${page}:${limit}:${fields || 'all'}`;
    
    const result = await getCachedResult(cacheKey, async () => {
      const [teamMembers, total] = await Promise.all([
        TeamMember.find(filter)
          .populate('manager', 'firstName lastName')
          .select(fields)
          .sort({ firstName: 1, lastName: 1 })
          .skip(skip)
          .limit(limit)
          .lean(),
        TeamMember.countDocuments(filter)
      ]);
      
      return createPaginatedResponse(teamMembers, total, { page, limit, skip });
    }, 300);
    
    // Cached rows are the full documents; what this viewer may see is cut here.
    res.json({ ...result, data: serializeTeamMembers(result.data, req.user as any) });
  } catch (error) {
    res.status(500).json({ message: 'Error fetching team members', error });
  }
};

export const getTeamMemberById = async (req: Request, res: Response) => {
  try {
    const fields = getFieldSelection(req);
    // Must share the `teamMember:${id}` prefix used by invalidateCache below.
    const cacheKey = `teamMember:${req.params.id}:${fields || 'all'}`;
    
    const teamMember = await getCachedResult(cacheKey, async () => {
      return await TeamMember.findById(req.params.id)
        .populate('manager', 'firstName lastName')
        .select(fields)
        .lean();
    }, 300);
    
    if (!teamMember) {
      return res.status(404).json({ message: 'Team Member not found' });
    }
    
    // Hide team members linked to root users from non-root users
    if (req.user?.role !== 'root' && teamMember.userId) {
      const linkedUser = await User.findById(teamMember.userId).select('role').lean();
      if (linkedUser && linkedUser.role === 'root') {
        return res.status(404).json({ message: 'Team Member not found' });
      }
    }
    
    res.json(serializeTeamMember(teamMember, req.user as any));
  } catch (error) {
    res.status(500).json({ message: 'Error fetching team member', error });
  }
};

/**
 * Organisation-level analytics for the setup screen: department distribution,
 * gender ratio, headcount growth and team distribution.
 *
 * Aggregated in Mongo rather than by loading every team member and counting in JS —
 * these are whole-organisation figures and must not be bounded by a page size.
 *
 * Only active team members are counted. Including leavers would make the department
 * and gender splits describe everyone who ever worked here, not the organisation
 * as it stands; growth is the one series that deliberately looks at history.
 */
export const getOrganizationAnalytics = async (req: Request, res: Response) => {
  try {
    const activeFilter = { status: 'active' };

    // Twelve whole months back, from the start of that month.
    const growthFrom = new Date();
    growthFrom.setMonth(growthFrom.getMonth() - 11);
    growthFrom.setDate(1);
    growthFrom.setHours(0, 0, 0, 0);

    const [byDepartment, byGender, hiresByMonth, byManager, headcount, undatedHires] =
      await Promise.all([
        TeamMember.aggregate([
          { $match: activeFilter },
          {
            $group: {
              // Department is optional on the model, so unset and empty-string
              // both have to land in one bucket rather than two.
              _id: {
                $cond: [
                  { $in: [{ $ifNull: ['$department', ''] }, ['', null]] },
                  'Unassigned',
                  '$department',
                ],
              },
              count: { $sum: 1 },
            },
          },
          { $sort: { count: -1 } },
        ]),

        TeamMember.aggregate([
          { $match: activeFilter },
          {
            $group: {
              _id: { $ifNull: ['$gender', 'not_specified'] },
              count: { $sum: 1 },
            },
          },
          { $sort: { count: -1 } },
        ]),

        TeamMember.aggregate([
          { $match: { ...activeFilter, hireDate: { $gte: growthFrom } } },
          {
            $group: {
              _id: { year: { $year: '$hireDate' }, month: { $month: '$hireDate' } },
              count: { $sum: 1 },
            },
          },
          { $sort: { '_id.year': 1, '_id.month': 1 } },
        ]),

        TeamMember.aggregate([
          { $match: { ...activeFilter, manager: { $ne: null } } },
          { $group: { _id: '$manager', count: { $sum: 1 } } },
          {
            $lookup: {
              from: 'teammembers',
              localField: '_id',
              foreignField: '_id',
              as: 'manager',
            },
          },
          { $unwind: { path: '$manager', preserveNullAndEmptyArrays: true } },
          {
            $project: {
              _id: 1,
              count: 1,
              firstName: '$manager.firstName',
              lastName: '$manager.lastName',
            },
          },
          { $sort: { count: -1 } },
          { $limit: 20 },
        ]),

        TeamMember.countDocuments(activeFilter),

        // Headcount before the window, so the cumulative series starts from the
        // real total rather than from zero.
        TeamMember.countDocuments({ ...activeFilter, hireDate: { $lt: growthFrom } }),
      ]);

    // Fill the gaps: a month with no hires must still appear, or the growth line
    // skips it and reads as though time compressed.
    const hiresByKey = new Map(
      hiresByMonth.map((h: any) => [`${h._id.year}-${h._id.month}`, h.count]),
    );
    const growth: Array<{ month: string; hires: number; headcount: number }> = [];
    let running = undatedHires;
    for (let i = 0; i < 12; i += 1) {
      const point = new Date(growthFrom.getFullYear(), growthFrom.getMonth() + i, 1);
      const hires = hiresByKey.get(`${point.getFullYear()}-${point.getMonth() + 1}`) ?? 0;
      running += hires;
      growth.push({
        month: `${point.getFullYear()}-${String(point.getMonth() + 1).padStart(2, '0')}`,
        hires,
        headcount: running,
      });
    }

    res.json({
      success: true,
      data: {
        headcount,
        byDepartment: byDepartment.map((d: any) => ({ name: d._id, value: d.count })),
        byGender: byGender.map((g: any) => ({ name: g._id, value: g.count })),
        growth,
        byTeam: byManager.map((m: any) => ({
          managerId: m._id,
          name: [m.firstName, m.lastName].filter(Boolean).join(' ') || 'Unknown manager',
          value: m.count,
        })),
      },
    });
  } catch (error: any) {
    logger.error('Error building organization analytics', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error building organization analytics' });
  }
};

export const createTeamMember = async (req: Request, res: Response) => {
  try {
    // Whitelist rather than spread the raw body — the previous shape let a
    // caller set any schema path on the model, `userId` and `teamMemberId`
    // included.
    //
    // `salary` IS accepted here, unlike on update where it needs `update_salary`.
    // That asymmetry is deliberate: the starting figure is part of the
    // new-joiner form, while changing it afterwards is a payroll operation. If
    // create-time salary should be gated too, move it out of
    // TEAM_MEMBER_CREATE_ALLOWED_FIELDS and behind isPrivilegedTeamMemberEditor.
    const teamMemberData: Record<string, any> = pickAllowedFields(
      req.body,
      TEAM_MEMBER_CREATE_ALLOWED_FIELDS,
    );

    // Email is needed to provision the account, but is a privileged field on
    // update — take it from the body here and normalise it.
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!email) {
      return res.status(400).json({ success: false, message: 'Email is required' });
    }
    teamMemberData.email = email;

    const shapeError = validateProfileSubdocuments(teamMemberData);
    if (shapeError) {
      return res.status(400).json({ success: false, message: shapeError });
    }

    const placementError = await applyOrgPlacement(req.body, teamMemberData);
    if (placementError) {
      return res.status(placementError.status).json({ success: false, message: placementError.message });
    }

    if (!isAllowedEmailDomain(teamMemberData.email)) {
      return res.status(400).json({ success: false, message: allowedEmailDomainsMessage() });
    }

    // Mandatory on the new-team-member form. Enforced here rather than as schema
    // `required` so the `getMyTeamMember` auto-create stub and pre-existing records
    // are unaffected.
    const demographicError = validateRequiredDemographics(teamMemberData);
    if (demographicError) {
      return res.status(400).json({ success: false, message: demographicError });
    }

    teamMemberData.teamMemberId = await generateNextTeamMemberId();

    // Check if user exists with this email
    let user = await User.findOne({ email: teamMemberData.email });

    // Tracks whether credentials reached the new joiner. An account whose
    // temporary password was never delivered cannot be signed in to, so the
    // creator has to be told rather than left assuming it worked.
    let credentialsDelivered: boolean | undefined;

    // Tracks whether this request is what created the account, so a later
    // failure can undo it. A pre-existing user is never touched.
    let createdUserId: mongoose.Types.ObjectId | null = null;

    if (!user) {
      const tempPassword = crypto.randomBytes(18).toString('base64url') + 'A1!';
      user = await User.create({
        name: `${teamMemberData.firstName} ${teamMemberData.lastName}`,
        email: teamMemberData.email,
        password: tempPassword,
        role: 'custom',
        status: 'pending',
        mustChangePassword: true,
        // Explicit false is what arms the onboarding gate; see auth.middleware.
        onboardingCompleted: false,
      });

      createdUserId = user._id as mongoose.Types.ObjectId;

      try {
        await sendWelcomeEmail({
          to: user.email,
          name: user.name,
          tempPassword,
        });
        credentialsDelivered = true;
      } catch (mailError: any) {
        // Do not fail the whole creation — the Team Member record is still valid and
        // an admin can reset the password by hand. But surface it loudly.
        credentialsDelivered = false;
        logger.error('Welcome email delivery failed; account cannot be logged into until password is reset', {
          email: user.email,
          error: mailError?.message,
        });
      }
    }

    // Refuse to hand one account two member records — the `userId` link is
    // one-to-one everywhere else in the codebase (`getMyTeamMember`, payroll,
    // attendance) and a second record would shadow the first.
    const existingForUser = await TeamMember.findOne({ userId: user._id }).select('_id').lean();
    if (existingForUser) {
      return res.status(409).json({
        success: false,
        message: 'A team member record already exists for this email',
      });
    }

    // Link user to team member
    teamMemberData.userId = user._id;

    const teamMember = new TeamMember(teamMemberData);
    try {
      await teamMember.save();
    } catch (saveError: any) {
      // The account was provisioned before the record was validated, so a save
      // failure used to strand a `pending` user whose temporary password had
      // already been emailed out. Roll it back — but only if this request is
      // what created it.
      if (createdUserId) {
        try {
          await User.findByIdAndDelete(createdUserId);
        } catch (rollbackError: any) {
          logger.error('Failed to roll back user account after team member save failed', {
            userId: String(createdUserId),
            error: rollbackError?.message,
          });
        }
      }
      throw saveError;
    }

    // Give the joiner their checklist immediately — an onboarding that has to be
    // started by hand is one that gets forgotten. A checklist failure must not
    // fail the creation that triggered it (CLAUDE.md §5).
    try {
      const { startOnboardingFor } = await import('./onboardingController');
      await startOnboardingFor(teamMember._id);
    } catch (onboardingError: any) {
      logger.warn('Could not start onboarding for new team member', {
        teamMember: String(teamMember._id),
        error: onboardingError?.message,
      });
    }

    // Probation starts on the joining date: DEFAULT_PROBATION_MONTHS unless the
    // form says otherwise, and 0 means the hire has none (interns, contracts).
    try {
      const { startProbation, DEFAULT_PROBATION_MONTHS } = await import('../services/lifecycleService');
      const raw = req.body?.probationMonths;
      const months = raw === undefined || raw === null || raw === '' ? DEFAULT_PROBATION_MONTHS : Number(raw);
      if (Number.isInteger(months) && months >= 0 && months <= 24) {
        await startProbation({
          teamMemberId: teamMember._id,
          startDate: teamMember.hireDate ? new Date(teamMember.hireDate) : new Date(),
          months,
          actor: req.user,
        });
      }
    } catch (probationError: any) {
      logger.warn('Could not start probation for new team member', {
        teamMember: String(teamMember._id),
        error: probationError?.message,
      });
    }

    await invalidateCache('teamMembers');
    await recordHRAudit(req, {
      action: 'team_member_created',
      entityType: 'teamMember',
      entityId: teamMember._id,
      changes: { fields: Object.keys(teamMemberData).filter((k) => k !== 'userId') },
    });
    signalTeamMemberChange('teamMember:created', teamMember);
    const created = serializeTeamMember(teamMember, req.user as any) as Record<string, any>;
    res.status(201).json(credentialsDelivered === undefined ? created : { ...created, credentialsDelivered });
  } catch (error: any) {
    logger.error('Team Member creation error', { error: error?.message });
    res.status(400).json({ message: 'Error creating team member', error: error.message });
  }
};

export const updateTeamMember = async (req: Request, res: Response) => {
  try {
    const oldTeamMember = await TeamMember.findById(req.params.id);
    if (!oldTeamMember) {
      return res.status(404).json({ message: 'Team Member not found' });
    }

    const update: Record<string, any> = pickAllowedFields(req.body, TEAM_MEMBER_UPDATE_ALLOWED_FIELDS);

    const shapeError = validateProfileSubdocuments(update);
    if (shapeError) {
      return res.status(400).json({ success: false, message: shapeError });
    }

    const placementError = await applyOrgPlacement(req.body, update);
    if (placementError) {
      return res.status(placementError.status).json({ success: false, message: placementError.message });
    }

    if (Object.prototype.hasOwnProperty.call(update, 'manager') && update.manager) {
      if (!mongoose.isValidObjectId(update.manager) || String(update.manager) === String(oldTeamMember._id)) {
        return res.status(400).json({ success: false, message: 'Invalid manager' });
      }
    }

    // Separation is the path out of the organisation: it carries the notice,
    // clearance, exit interview and settlement. A direct jump to terminated
    // would skip all of that.
    if (update.status === 'terminated' && oldTeamMember.status !== 'terminated') {
      return res.status(400).json({
        success: false,
        message: 'Use a separation to end employment; it records notice, clearance and settlement.',
      });
    }

    if (isPrivilegedTeamMemberEditor(req.user)) {
      Object.assign(update, pickAllowedFields(req.body, TEAM_MEMBER_SALARY_FIELDS));
    }

    // Email identifies the record to payroll and to the login link, so changing
    // it is an account-administration decision, held to the same domain rule as
    // creation.
    if (typeof req.body?.email === 'string' && req.body.email.trim().toLowerCase() !== oldTeamMember.email) {
      if (!holdsAllPermissions(req.user, ['update_user'])) {
        return res.status(403).json({ success: false, message: 'Changing a team member email needs the update_user permission' });
      }
      const email = req.body.email.trim().toLowerCase();
      if (!isAllowedEmailDomain(email)) {
        return res.status(400).json({ success: false, message: allowedEmailDomainsMessage() });
      }
      update.email = email;
    }

    const teamMember = await TeamMember.findByIdAndUpdate(
      req.params.id,
      update,
      { new: true, runValidators: true }
    );
    if (!teamMember) {
      return res.status(404).json({ message: 'Team Member not found' });
    }

    if (oldTeamMember.status !== teamMember.status) {
      await syncAccountStatus(teamMember, 'Your team member record is no longer active.');
    }

    await invalidateCache('teamMembers');
    await invalidateCache(`teamMember:${req.params.id}`);
    await recordHRAudit(req, {
      action: 'team_member_updated',
      entityType: 'teamMember',
      entityId: teamMember._id,
      changes: {
        fields: Object.keys(update),
        ...(oldTeamMember.status !== teamMember.status ? { status: { from: oldTeamMember.status, to: teamMember.status } } : {}),
      },
    });
    signalTeamMemberChange('teamMember:updated', teamMember);
    res.json(serializeTeamMember(teamMember, req.user as any));
  } catch (error: any) {
    logger.error('Team Member update error', { error: error?.message });
    res.status(400).json({ message: 'Error updating team member', error: error.message });
  }
};

/**
 * Bring the login in line with the member record. An inactive or terminated
 * member's account is deactivated AND every session, cached authorisation and
 * socket is ended at once — deactivation alone left them working for the
 * auth-cache lifetime.
 */
export async function syncAccountStatus(
  teamMember: { _id: unknown; userId?: unknown; status: string },
  reason: string,
): Promise<void> {
  if (!teamMember.userId) {
    logger.warn('Team member has no linked user; account status sync skipped', {
      teamMemberId: String(teamMember._id),
    });
    return;
  }
  try {
    const ending = teamMember.status === 'inactive' || teamMember.status === 'terminated';
    await User.findByIdAndUpdate(teamMember.userId, { status: ending ? 'inactive' : 'active' });
    if (ending) await revokeUserAccess(teamMember.userId, { reason });
  } catch (error: any) {
    logger.error('Account status sync failed after team member status change', {
      teamMemberId: String(teamMember._id),
      error: error?.message,
    });
  }
}

/**
 * DELETE /team-members/:id — immediate termination (the record is kept).
 * For the cases a separation does not fit (records created in error,
 * absconding); the normal exit is a separation.
 */
export const deleteTeamMember = async (req: Request, res: Response) => {
  try {
    const refusal = await refuseSelfDecisionOnMember(req, req.params.id);
    if (refusal) return res.status(403).json({ message: refusal });

    const teamMember = await TeamMember.findOneAndUpdate(
      { _id: req.params.id, status: { $ne: 'terminated' } },
      { status: 'terminated' },
      { new: true }
    );
    if (!teamMember) {
      const exists = await TeamMember.exists({ _id: req.params.id });
      return exists
        ? res.status(409).json({ message: 'This team member is already terminated' })
        : res.status(404).json({ message: 'Team Member not found' });
    }

    await syncAccountStatus(teamMember, 'Your employment has ended.');

    await invalidateCache('teamMembers');
    await invalidateCache(`teamMember:${req.params.id}`);
    await recordHRAudit(req, {
      action: 'team_member_terminated',
      entityType: 'teamMember',
      entityId: teamMember._id,
      changes: { status: { to: 'terminated' } },
    });
    signalTeamMemberChange('teamMember:updated', teamMember);
    res.json({ message: 'Team Member terminated successfully', teamMember: serializeTeamMember(teamMember, req.user as any) });
  } catch (error: any) {
    logger.error('Team Member termination error', { error: error?.message });
    res.status(500).json({ message: 'Error terminating team member', error: error.message });
  }
};

/** Nobody but root ends or relinks their own employment record. */
async function refuseSelfDecisionOnMember(req: Request, teamMemberId: string): Promise<string | null> {
  if (isRoot(req.user as any) || !mongoose.isValidObjectId(teamMemberId)) return null;
  const member = await TeamMember.findById(teamMemberId).select('userId').lean();
  return member?.userId && String(member.userId) === String((req.user as any)?._id)
    ? 'You cannot make this change to your own record'
    : null;
}

/**
 * PUT /team-members/:id/link-account — HR links a login to a member record.
 *
 * Accounts are never matched to records by email on their own: an email change
 * would otherwise let a user claim someone else's record (pay, documents,
 * payslips). Requires update_team_member (route) and update_user (here); the
 * account and the record must carry the same email.
 */
export const linkTeamMemberAccount = async (req: Request, res: Response) => {
  try {
    if (!holdsAllPermissions(req.user, ['update_user'])) {
      return res.status(403).json({ message: 'Linking a login needs the update_user permission' });
    }
    const { userId } = req.body ?? {};
    if (typeof userId !== 'string' || !mongoose.isValidObjectId(userId)) {
      return res.status(400).json({ message: 'A valid userId is required' });
    }
    if (!isRoot(req.user as any) && String((req.user as any)?._id) === userId) {
      return res.status(403).json({ message: 'You cannot link your own account' });
    }

    const [member, user] = await Promise.all([
      TeamMember.findById(req.params.id).select('email userId').lean(),
      User.findById(userId).select('email role').lean(),
    ]);
    if (!member) return res.status(404).json({ message: 'Team Member not found' });
    if (!user || user.role === 'root') return res.status(404).json({ message: 'User not found' });
    if (member.userId) return res.status(409).json({ message: 'This record is already linked to an account' });
    if ((user.email || '').toLowerCase() !== (member.email || '').toLowerCase()) {
      return res.status(400).json({ message: 'The account and the record must have the same email address' });
    }
    const taken = await TeamMember.exists({ userId });
    if (taken) return res.status(409).json({ message: 'That account is already linked to another record' });

    const linked = await TeamMember.findOneAndUpdate(
      { _id: req.params.id, $or: [{ userId: { $exists: false } }, { userId: null }] },
      { $set: { userId } },
      { new: true },
    );
    if (!linked) return res.status(409).json({ message: 'This record is already linked to an account' });

    await invalidateCache('teamMembers');
    await invalidateCache(`teamMember:${req.params.id}`);
    await recordHRAudit(req, {
      action: 'team_member_account_linked',
      entityType: 'teamMember',
      entityId: linked._id,
      changes: { userId },
    });
    signalTeamMemberChange('teamMember:updated', linked);
    res.json(serializeTeamMember(linked, req.user as any));
  } catch (error: any) {
    logger.error('Linking team member account failed', { error: error?.message });
    res.status(500).json({ message: 'Error linking account' });
  }
};

/**
 * `Task.assignedTo` references **User**, not TeamMember. Both handlers below are
 * addressed by a TeamMember id, so the id has to be translated through the
 * record's `userId` link first — querying Task with a TeamMember `_id` matched
 * nothing and made every task list come back empty and every stat zero.
 */
async function resolveAssigneeUserId(teamMemberId: string): Promise<mongoose.Types.ObjectId | null> {
  if (!mongoose.isValidObjectId(teamMemberId)) return null;
  const teamMember = await TeamMember.findById(teamMemberId).select('userId').lean();
  return (teamMember?.userId as mongoose.Types.ObjectId) ?? null;
}

export const getTeamMemberTasks = async (req: Request, res: Response) => {
  try {
    const assigneeId = await resolveAssigneeUserId(req.params.id);
    if (!assigneeId) {
      // No linked user account means nothing can be assigned to them yet.
      return res.json([]);
    }

    const { page, limit, skip } = getPaginationOptions(req);
    const [tasks, total] = await Promise.all([
      Task.find({ assignedTo: assigneeId })
        .populate('project', 'name')
        .populate('assignedBy', 'name email')
        .sort({ dueDate: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Task.countDocuments({ assignedTo: assigneeId }),
    ]);

    res.json(createPaginatedResponse(tasks, total, { page, limit, skip }));
  } catch (error: any) {
    res.status(500).json({ message: 'Error fetching team member tasks', error: error?.message });
  }
};

export const getTeamMemberTaskStats = async (req: Request, res: Response) => {
  try {
    const assigneeId = await resolveAssigneeUserId(req.params.id);
    if (!assigneeId) {
      return res.json({
        totalTasks: 0,
        completedTasks: 0,
        inProgressTasks: 0,
        overdueTasks: 0,
        todoTasks: 0,
        reviewTasks: 0,
      });
    }

    // Use aggregation pipeline for better performance
    const stats = await Task.aggregate([
      { $match: { assignedTo: assigneeId } },
      {
        $group: {
          _id: null,
          totalTasks: { $sum: 1 },
          completedTasks: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
          inProgressTasks: { $sum: { $cond: [{ $eq: ['$status', 'in-progress'] }, 1, 0] } },
          todoTasks: { $sum: { $cond: [{ $eq: ['$status', 'todo'] }, 1, 0] } },
          reviewTasks: { $sum: { $cond: [{ $eq: ['$status', 'review'] }, 1, 0] } },
          overdueTasks: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $lt: ['$dueDate', new Date()] },
                    { $ne: ['$status', 'completed'] }
                  ]
                },
                1,
                0
              ]
            }
          }
        }
      }
    ]);
    
    const result = stats[0] || {
      totalTasks: 0,
      completedTasks: 0,
      inProgressTasks: 0,
      overdueTasks: 0,
      todoTasks: 0,
      reviewTasks: 0
    };
    
    res.json(result);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching team member task stats', error });
  }
};

export const updateTeamMemberSkills = async (req: Request, res: Response) => {
  try {
    // An absent `skills` used to be written through as `undefined`, which wipes
    // the stored array instead of rejecting a malformed request.
    const skillsError = req.body.skills === undefined
      ? 'skills is required and must be an array'
      : validateSkills(req.body.skills);
    if (skillsError) {
      return res.status(400).json({ message: skillsError });
    }

    const teamMember = await TeamMember.findByIdAndUpdate(
      req.params.id,
      { skills: req.body.skills },
      { new: true, runValidators: true }
    );
    if (!teamMember) {
      return res.status(404).json({ message: 'Team Member not found' });
    }
    await invalidateCache('teamMembers');
    await invalidateCache(`teamMember:${req.params.id}`);
    signalTeamMemberChange('teamMember:updated', teamMember);
    res.json(serializeTeamMember(teamMember, req.user as any));
  } catch (error: any) {
    res.status(400).json({ message: 'Error updating skills', error: error.message });
  }
};

export const updateSocialProfiles = async (req: Request, res: Response) => {
  try {
    // Same wipe-on-undefined hazard as skills, plus the href-safety check.
    const profilesError = req.body.socialProfiles === undefined
      ? 'socialProfiles is required'
      : validateSocialProfiles(req.body.socialProfiles);
    if (profilesError) {
      return res.status(400).json({ message: profilesError });
    }

    const teamMember = await TeamMember.findByIdAndUpdate(
      req.params.id,
      { socialProfiles: req.body.socialProfiles },
      { new: true, runValidators: true }
    );
    if (!teamMember) {
      return res.status(404).json({ message: 'Team Member not found' });
    }
    await invalidateCache('teamMembers');
    await invalidateCache(`teamMember:${req.params.id}`);
    signalTeamMemberChange('teamMember:updated', teamMember);
    res.json(serializeTeamMember(teamMember, req.user as any));
  } catch (error: any) {
    res.status(400).json({ message: 'Error updating social profiles', error: error.message });
  }
};

export const addDocument = async (req: Request, res: Response) => {
  try {
    const teamMember = await TeamMember.findById(req.params.id);
    if (!teamMember) {
      return res.status(404).json({ message: 'Team Member not found' });
    }
    const { type, name, url } = req.body ?? {};
    if (!DOCUMENT_TYPES.includes(type)) {
      return res.status(400).json({ message: `Document type must be one of: ${DOCUMENT_TYPES.join(', ')}` });
    }
    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ message: 'Document name is required' });
    }
    // Rendered into an href in the profile view — see isSafeHttpUrl.
    if (typeof url !== 'string' || !isSafeHttpUrl(url.trim())) {
      return res.status(400).json({ message: 'Document url must be a valid http(s) URL' });
    }

    teamMember.documents = teamMember.documents || [];
    // Built field by field rather than spreading the body, so nothing outside
    // the schema rides along.
    teamMember.documents.push({ type, name: name.trim(), url: url.trim(), uploadedAt: new Date() } as any);
    await teamMember.save();
    await invalidateCache('teamMembers');
    await invalidateCache(`teamMember:${req.params.id}`);
    signalTeamMemberChange('teamMember:updated', teamMember);
    res.json(serializeTeamMember(teamMember, req.user as any));
  } catch (error: any) {
    res.status(400).json({ message: 'Error adding document', error: error.message });
  }
};

export const removeDocument = async (req: Request, res: Response) => {
  try {
    const teamMember = await TeamMember.findById(req.params.id);
    if (!teamMember) {
      return res.status(404).json({ message: 'Team Member not found' });
    }
    teamMember.documents = teamMember.documents?.filter((doc: any) => doc._id?.toString() !== req.params.docId) || [];
    await teamMember.save();
    await invalidateCache('teamMembers');
    await invalidateCache(`teamMember:${req.params.id}`);
    signalTeamMemberChange('teamMember:updated', teamMember);
    res.json(serializeTeamMember(teamMember, req.user as any));
  } catch (error: any) {
    res.status(400).json({ message: 'Error removing document', error: error.message });
  }
};