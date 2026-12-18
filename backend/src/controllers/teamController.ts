import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Team from '../models/Team';
import TeamMember from '../models/TeamMember';
import { computeScoreForRange } from './performanceController';
import { holdsAllPermissions, isRoot } from '../utils/authorization';
import { isUserOnline } from '../utils/socketManager';
import Attendance from '../models/Attendance';
import { zonedDayStart } from '../constants/workingHours';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import { logger } from '../utils/logger';

const MEMBER_FIELDS = 'firstName lastName teamMemberId email position department avatarUrl status userId';

/** May this caller create, edit or delete teams? */
const canManageTeams = (user: any): boolean =>
  isRoot(user) || holdsAllPermissions(user, ['manage_teams']);

/** May this caller see every team, rather than only their own? */
const canSeeAllTeams = (user: any): boolean =>
  isRoot(user) || holdsAllPermissions(user, ['view_teams']);

/** The caller's own TeamMember id, or null when no record is linked. */
async function callerTeamMemberId(req: Request): Promise<mongoose.Types.ObjectId | null> {
  const tm = await TeamMember.findOne({ userId: (req.user as any)?._id }).select('_id').lean();
  return (tm?._id as mongoose.Types.ObjectId) ?? null;
}

/** Validates a list of TeamMember ids, returning them de-duplicated. */
async function validateMemberIds(raw: unknown): Promise<{ ids: mongoose.Types.ObjectId[] } | { error: string }> {
  if (raw === undefined || raw === null) return { ids: [] };
  if (!Array.isArray(raw)) return { error: 'members must be an array of team member ids' };

  const unique = Array.from(new Set(raw.map(String)));
  for (const id of unique) {
    if (!mongoose.Types.ObjectId.isValid(id)) return { error: `Invalid team member id: ${id}` };
  }
  const found = await TeamMember.countDocuments({ _id: { $in: unique } });
  if (found !== unique.length) return { error: 'One or more team members do not exist' };

  return { ids: unique.map(id => new mongoose.Types.ObjectId(id)) };
}

/**
 * Member roles, filtered to the team's actual roster.
 *
 * `members` is the authoritative list; this only annotates it. Dropping entries
 * for anyone not on the roster is what stops the two drifting into a team that
 * states a role for somebody who has left it.
 */
function normalizeMemberRoles(
  raw: unknown,
  memberIds: mongoose.Types.ObjectId[],
): { member: mongoose.Types.ObjectId; role: string }[] {
  if (!Array.isArray(raw)) return [];
  const allowed = new Set(memberIds.map(id => id.toString()));
  const seen = new Set<string>();
  const out: { member: mongoose.Types.ObjectId; role: string }[] = [];
  for (const entry of raw) {
    const member = String((entry as any)?.member ?? '');
    const role = String((entry as any)?.role ?? '').trim();
    if (!role || !allowed.has(member) || seen.has(member)) continue;
    if (!mongoose.Types.ObjectId.isValid(member)) continue;
    seen.add(member);
    out.push({ member: new mongoose.Types.ObjectId(member), role: role.slice(0, 120) });
  }
  return out;
}

/** The project a team is formed around, when a valid one was given. */
async function resolveProject(raw: unknown): Promise<mongoose.Types.ObjectId | undefined | { error: string }> {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (!mongoose.Types.ObjectId.isValid(String(raw))) return { error: 'Invalid project' };
  const { default: Project } = await import('../models/Project');
  if (!(await Project.exists({ _id: raw }))) return { error: 'Project not found' };
  return new mongoose.Types.ObjectId(String(raw));
}

/**
 * Teams the caller is entitled to see.
 *
 * Everyone sees the teams they manage or belong to — that is what makes the
 * team visible to its own members, which is the point of the section. Holders of
 * `view_teams` (and root) see all of them.
 */
export const getTeams = async (req: Request, res: Response) => {
  try {
    const filter: any = {};
    if (req.query.includeInactive !== 'true') filter.isActive = true;

    if (!canSeeAllTeams(req.user)) {
      const me = await callerTeamMemberId(req);
      if (!me) return res.json({ success: true, data: [] });
      filter.$or = [{ manager: me }, { members: me }];
    }

    const teams = await Team.find(filter)
      .populate('manager', MEMBER_FIELDS)
      .populate('members', MEMBER_FIELDS)
      .populate('department', 'name')
      .populate('project', 'name')
      .sort({ name: 1 })
      .lean();

    res.json({ success: true, data: teams });
  } catch (error: any) {
    logger.error('Error fetching teams', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error fetching teams' });
  }
};

export const getTeamById = async (req: Request, res: Response) => {
  try {
    const team = await Team.findById(req.params.id)
      .populate('manager', MEMBER_FIELDS)
      .populate('members', MEMBER_FIELDS)
      .populate('department', 'name')
      .populate('project', 'name')
      .lean();

    if (!team) return res.status(404).json({ success: false, message: 'Team not found' });

    if (!canSeeAllTeams(req.user)) {
      const me = await callerTeamMemberId(req);
      const involved = me && (
        (team.manager as any)?._id?.toString() === me.toString() ||
        (team.members as any[]).some(m => m?._id?.toString() === me.toString())
      );
      if (!involved) return res.status(403).json({ success: false, message: 'Access denied' });
    }

    res.json({ success: true, data: team });
  } catch (error: any) {
    logger.error('Error fetching team', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error fetching team' });
  }
};

export const createTeam = async (req: Request, res: Response) => {
  try {
    const { name, description, manager, department } = req.body;

    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ success: false, message: 'Team name is required' });
    }
    if (!mongoose.Types.ObjectId.isValid(manager)) {
      return res.status(400).json({ success: false, message: 'A valid manager is required' });
    }
    if (!(await TeamMember.exists({ _id: manager }))) {
      return res.status(404).json({ success: false, message: 'Manager not found' });
    }

    const members = await validateMemberIds(req.body.members);
    if ('error' in members) return res.status(400).json({ success: false, message: members.error });

    // A manager who is also listed as a member would be counted twice in every
    // team roll-up; they are on the team by virtue of managing it.
    const memberIds = members.ids.filter(id => id.toString() !== String(manager));

    const project = await resolveProject(req.body.project);
    if (project && typeof project === 'object' && 'error' in project) {
      return res.status(400).json({ success: false, message: project.error });
    }

    const team = await Team.create({
      name: name.trim(),
      description: typeof description === 'string' ? description.trim() : undefined,
      manager,
      members: memberIds,
      memberRoles: normalizeMemberRoles(req.body.memberRoles, memberIds),
      project,
      department: department && mongoose.Types.ObjectId.isValid(department) ? department : undefined,
      createdBy: (req.user as any)?._id,
    });

    // Keep the existing reporting line in step: a member added to a team reports
    // to its manager unless they already report to someone else.
    await TeamMember.updateMany(
      { _id: { $in: memberIds }, $or: [{ manager: { $exists: false } }, { manager: null }] },
      { $set: { manager } },
    );

    await team.populate('manager', MEMBER_FIELDS);
    await team.populate('members', MEMBER_FIELDS);
    await team.populate('project', 'name');

    res.status(201).json({ success: true, data: team });
  } catch (error: any) {
    if (error?.code === 11000) {
      return res.status(409).json({ success: false, message: 'A team with that name already exists' });
    }
    logger.error('Error creating team', { error: error?.message });
    res.status(400).json({ success: false, message: error?.message || 'Error creating team' });
  }
};

export const updateTeam = async (req: Request, res: Response) => {
  try {
    const team = await Team.findById(req.params.id);
    if (!team) return res.status(404).json({ success: false, message: 'Team not found' });

    if (typeof req.body.name === 'string' && req.body.name.trim()) team.name = req.body.name.trim();
    if (typeof req.body.description === 'string') team.description = req.body.description.trim();
    if (typeof req.body.isActive === 'boolean') team.isActive = req.body.isActive;

    if (req.body.manager !== undefined) {
      if (!mongoose.Types.ObjectId.isValid(req.body.manager)) {
        return res.status(400).json({ success: false, message: 'Invalid manager' });
      }
      if (!(await TeamMember.exists({ _id: req.body.manager }))) {
        return res.status(404).json({ success: false, message: 'Manager not found' });
      }
      team.manager = req.body.manager;
      // A manager is not also a member: drop them from the roster when the manager changes.
      team.members = (team.members as any[]).filter(id => id.toString() !== String(team.manager)) as any;
    }

    if (req.body.members !== undefined) {
      const members = await validateMemberIds(req.body.members);
      if ('error' in members) return res.status(400).json({ success: false, message: members.error });
      team.members = members.ids.filter(id => id.toString() !== team.manager.toString());
    }

    if (req.body.project !== undefined) {
      const project = await resolveProject(req.body.project);
      if (project && typeof project === 'object' && 'error' in project) {
        return res.status(400).json({ success: false, message: project.error });
      }
      team.project = project as any;
    }

    // Re-filtered against whatever the roster now is, so removing a member
    // takes their role with them even when only `members` was sent.
    if (req.body.memberRoles !== undefined || req.body.members !== undefined) {
      const raw = req.body.memberRoles !== undefined ? req.body.memberRoles : team.memberRoles;
      team.memberRoles = normalizeMemberRoles(raw, team.members as any);
    }

    await team.save();
    await team.populate('manager', MEMBER_FIELDS);
    await team.populate('members', MEMBER_FIELDS);
    await team.populate('project', 'name');

    res.json({ success: true, data: team });
  } catch (error: any) {
    if (error?.code === 11000) {
      return res.status(409).json({ success: false, message: 'A team with that name already exists' });
    }
    logger.error('Error updating team', { error: error?.message });
    res.status(400).json({ success: false, message: error?.message || 'Error updating team' });
  }
};

export const deleteTeam = async (req: Request, res: Response) => {
  try {
    const team = await Team.findByIdAndDelete(req.params.id);
    if (!team) return res.status(404).json({ success: false, message: 'Team not found' });
    res.json({ success: true, message: 'Team deleted' });
  } catch (error: any) {
    logger.error('Error deleting team', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error deleting team' });
  }
};

/**
 * Take a departing member off every team roster. Teams they MANAGE are left in
 * place for HR to hand over; the count is returned so the caller can say so.
 */
export async function detachMemberFromTeams(teamMemberId: unknown): Promise<{ removedFrom: number; managedTeams: number }> {
  const id = String((teamMemberId as any)?._id ?? teamMemberId);
  if (!mongoose.Types.ObjectId.isValid(id)) return { removedFrom: 0, managedTeams: 0 };
  const [pulled, managedTeams] = await Promise.all([
    Team.updateMany({ members: id }, { $pull: { members: id, memberRoles: { member: id } } }),
    Team.countDocuments({ manager: id, isActive: true }),
  ]);
  return { removedFrom: pulled.modifiedCount ?? 0, managedTeams };
}

/** Add members to a team without replacing the roster. */
export const addTeamMembers = async (req: Request, res: Response) => {
  try {
    const team = await Team.findById(req.params.id);
    if (!team) return res.status(404).json({ success: false, message: 'Team not found' });

    const members = await validateMemberIds(req.body.members);
    if ('error' in members) return res.status(400).json({ success: false, message: members.error });

    const existing = new Set(team.members.map(m => m.toString()));
    const added = members.ids.filter(
      id => !existing.has(id.toString()) && id.toString() !== team.manager.toString(),
    );
    team.members.push(...added);
    await team.save();

    await TeamMember.updateMany(
      { _id: { $in: added }, $or: [{ manager: { $exists: false } }, { manager: null }] },
      { $set: { manager: team.manager } },
    );

    await team.populate('manager', MEMBER_FIELDS);
    await team.populate('members', MEMBER_FIELDS);
    await team.populate('project', 'name');
    res.json({ success: true, data: team, added: added.length });
  } catch (error: any) {
    logger.error('Error adding team members', { error: error?.message });
    res.status(400).json({ success: false, message: error?.message || 'Error adding team members' });
  }
};

export const removeTeamMember = async (req: Request, res: Response) => {
  try {
    const { id, memberId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(memberId)) {
      return res.status(400).json({ success: false, message: 'Invalid team member id' });
    }

    const team = await Team.findByIdAndUpdate(
      id,
      { $pull: { members: memberId, memberRoles: { member: memberId } } },
      { new: true },
    )
      .populate('manager', MEMBER_FIELDS)
      .populate('members', MEMBER_FIELDS);

    if (!team) return res.status(404).json({ success: false, message: 'Team not found' });

    // Joining a team set the reporting line to its manager; leaving it undoes
    // that, unless the member is still on another team the same manager runs.
    const managerId = (team.manager as any)?._id ?? team.manager;
    if (managerId) {
      const stillUnderManager = await Team.exists({ manager: managerId, members: memberId, isActive: true });
      if (!stillUnderManager) {
        await TeamMember.updateOne({ _id: memberId, manager: managerId }, { $unset: { manager: 1 } });
      }
    }

    res.json({ success: true, data: team });
  } catch (error: any) {
    logger.error('Error removing team member', { error: error?.message });
    res.status(400).json({ success: false, message: error?.message || 'Error removing team member' });
  }
};

/**
 * Performance of one team's members over a month.
 *
 * Readable by the team's own manager without any extra permission — a manager
 * seeing how their own people are doing is the whole point of the view — and by
 * holders of `view_team_performance` (and root) for any team.
 */
export const getTeamPerformance = async (req: Request, res: Response) => {
  try {
    const team = await Team.findById(req.params.id)
      .populate('manager', MEMBER_FIELDS)
      .populate('members', MEMBER_FIELDS)
      .lean();

    if (!team) return res.status(404).json({ success: false, message: 'Team not found' });

    const me = await callerTeamMemberId(req);
    const isTeamManager = me && (team.manager as any)?._id?.toString() === me.toString();
    const seesAny = isRoot(req.user) || holdsAllPermissions(req.user, ['view_team_performance']);

    if (!isTeamManager && !seesAny) {
      return res.status(403).json({
        success: false,
        message: 'Only this team\'s manager can view its performance',
      });
    }

    const now = new Date();
    const year = Number(req.query.year) || now.getFullYear();
    const month = Number(req.query.month) || now.getMonth() + 1;
    if (month < 1 || month > 12) {
      return res.status(400).json({ success: false, message: 'month must be between 1 and 12' });
    }
    const start = new Date(year, month - 1, 1, 0, 0, 0, 0);
    const end = new Date(year, month, 0, 23, 59, 59, 999);

    const roster = (team.members as any[]).filter(Boolean);

    const rows = await Promise.all(
      roster.map(async (member: any) => {
        // A member with no linked user account has no task history to score,
        // so their task-based figures are zero rather than absent.
        const scores = await computeScoreForRange(
          member.userId ? new mongoose.Types.ObjectId(String(member.userId)) : new mongoose.Types.ObjectId(),
          member._id,
          start,
          end,
        );
        return {
          teamMember: {
            _id: member._id,
            firstName: member.firstName,
            lastName: member.lastName,
            teamMemberId: member.teamMemberId,
            position: member.position,
            avatarUrl: member.avatarUrl,
          },
          ...scores,
        };
      }),
    );

    // Averaged over the whole roster. Scores now start from a clean 100 and are
    // deducted from, so a member with no activity in the period carries a
    // meaningful score rather than an absent one — the old "has any data" filter
    // it used to apply is always true under that model and would quietly drop
    // nobody while reading as though it did.
    const average = (pick: (r: typeof rows[number]) => number) =>
      rows.length > 0 ? Math.round(rows.reduce((sum, r) => sum + pick(r), 0) / rows.length) : 100;

    res.json({
      success: true,
      data: {
        team: { _id: team._id, name: team.name, manager: team.manager },
        period: { year, month, start, end },
        members: rows,
        summary: {
          headcount: roster.length,
          consistencyScore: average(r => r.consistencyScore),
          punctualityScore: average(r => r.punctualityScore),
          qualityScore: average(r => r.qualityScore),
          regularityScore: average(r => r.regularityScore),
          totalTasks: rows.reduce((sum, r) => sum + r.totalTasks, 0),
          totalCompleted: rows.reduce((sum, r) => sum + r.totalCompleted, 0),
        },
      },
    });
  } catch (error: any) {
    logger.error('Error building team performance', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error building team performance' });
  }
};

/** The teams this caller manages. Backs the manager's own dashboard. */
export const getMyTeams = async (req: Request, res: Response) => {
  try {
    const me = await callerTeamMemberId(req);
    if (!me) return res.json({ success: true, data: { managing: [], memberOf: [] } });

    const [managing, memberOf] = await Promise.all([
      Team.find({ manager: me, isActive: true })
        .populate('members', MEMBER_FIELDS)
        .populate('manager', MEMBER_FIELDS)
        .lean(),
      Team.find({ members: me, isActive: true })
        .populate('manager', MEMBER_FIELDS)
        .lean(),
    ]);

    res.json({ success: true, data: { managing, memberOf } });
  } catch (error: any) {
    logger.error('Error fetching own teams', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error fetching your teams' });
  }
};

/**
 * Every team and member the caller may see, with where each person stands today.
 *
 * One query per collection rather than per member: the roster comes from the
 * teams the caller is entitled to, and today's attendance for exactly those
 * people is fetched in a single pass and indexed by member id. A team of fifty
 * therefore costs the same two round trips as a team of five.
 *
 * Online and checked-in are different questions and both are reported. Presence
 * is whether a socket is open; checked-in is whether the day was opened in
 * attendance. Someone can be checked in from the field with the tab closed, and
 * someone can be at their desk without having checked in yet.
 */
export const getTeamsLiveStatus = async (req: Request, res: Response) => {
  try {
    const filter: any = { isActive: true };
    if (!canSeeAllTeams(req.user)) {
      const me = await callerTeamMemberId(req);
      if (!me) return res.json({ success: true, data: [] });
      filter.$or = [{ manager: me }, { members: me }];
    }

    const teams = await Team.find(filter)
      .populate('manager', MEMBER_FIELDS)
      .populate('members', MEMBER_FIELDS)
      .sort({ name: 1 })
      .lean();

    // The manager is on the roster too — they are a member of their own team
    // for this purpose, and leaving them off is what made the old admin view
    // unable to answer "is anyone in today?".
    const memberIds = new Set<string>();
    for (const team of teams as any[]) {
      if (team.manager?._id) memberIds.add(String(team.manager._id));
      for (const m of team.members ?? []) if (m?._id) memberIds.add(String(m._id));
    }

    const timeZone = await resolveOrgTimeZone();
    const today = zonedDayStart(new Date(), timeZone);
    const tomorrow = new Date(today);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);

    const records = await Attendance.find({
      teamMember: { $in: Array.from(memberIds).map(id => new mongoose.Types.ObjectId(id)) },
      date: { $gte: today, $lt: tomorrow },
    })
      .select('teamMember checkIn checkOut status workLocation checkInLocationName')
      .lean();

    const byMember = new Map<string, any>();
    for (const r of records) byMember.set(String(r.teamMember), r);

    // What each person is working on. One query for the whole roster rather
    // than one per member, inverted into member -> project names.
    const { default: Project } = await import('../models/Project');
    const projects = await Project.find({ team: { $in: Array.from(memberIds) } })
      .select('name team')
      .lean();
    const projectsByMember = new Map<string, string[]>();
    for (const project of projects as any[]) {
      for (const member of project.team ?? []) {
        const key = String(member);
        const list = projectsByMember.get(key);
        if (list) list.push(project.name);
        else projectsByMember.set(key, [project.name]);
      }
    }

    const describe = (person: any, role: string) => {
      const record = byMember.get(String(person._id));
      return {
        _id: person._id,
        name: [person.firstName, person.lastName].filter(Boolean).join(' ').trim() || 'Unnamed',
        role,
        position: person.position ?? null,
        // `userId` is what a socket authenticates as; a member with no linked
        // user account can never be online, rather than wrongly reading online.
        online: person.userId ? isUserOnline(String(person.userId)) : false,
        checkedIn: !!record?.checkIn && !record?.checkOut,
        checkInTime: record?.checkIn ?? null,
        checkOutTime: record?.checkOut ?? null,
        attendanceStatus: record?.status ?? null,
        workLocation: record?.workLocation ?? null,
        locationName: record?.checkInLocationName ?? null,
        projects: projectsByMember.get(String(person._id)) ?? [],
      };
    };

    const data = (teams as any[]).map(team => ({
      _id: team._id,
      name: team.name,
      manager: team.manager ? describe(team.manager, 'Team Manager') : null,
      members: (team.members ?? [])
        // The manager is listed once, in its own field.
        .filter((m: any) => m && String(m._id) !== String(team.manager?._id))
        .map((m: any) => describe(m, 'Team Member')),
    }));

    res.json({ success: true, data });
  } catch (error: any) {
    logger.error('Error fetching team live status', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error fetching team live status' });
  }
};

export { canManageTeams };
