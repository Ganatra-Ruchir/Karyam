/**
 * Reporting-line lookups used by the money approval chains.
 *
 * A manager-level approval permission means "may approve for the people who
 * report to me", never "for anyone": the stage is cleared by the subject's
 * actual manager. Admin- and finance-level permissions stay organisation-wide.
 */
import mongoose from 'mongoose';
import TeamMember from '../../models/TeamMember';
import { isRoot } from '../../utils/authorization';

const idOf = (value: unknown): string | null => {
  if (!value) return null;
  const nested = (value as { _id?: unknown })?._id;
  return String(nested ?? value);
};

/** The caller's own TeamMember id, or null when the account has none. */
export async function teamMemberIdOfUser(user: any): Promise<string | null> {
  const userId = idOf(user?._id ?? user?.id ?? user);
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) return null;
  const member = await TeamMember.findOne({ userId }).select('_id').lean<{ _id: unknown }>();
  return member ? String(member._id) : null;
}

/** The subject's manager as both TeamMember id and login, when on record. */
export async function managerOf(
  subjectTeamMemberId: unknown,
): Promise<{ teamMemberId: string; userId: string | null } | null> {
  const subjectId = idOf(subjectTeamMemberId);
  if (!subjectId) return null;
  const subject = await TeamMember.findById(subjectId).select('manager').lean<{ manager?: unknown }>();
  const managerId = idOf(subject?.manager);
  if (!managerId) return null;
  const manager = await TeamMember.findById(managerId).select('userId').lean<{ userId?: unknown }>();
  return { teamMemberId: managerId, userId: idOf(manager?.userId) };
}

/** True when the caller is the subject's manager on record. Root always is. */
export async function isManagerOf(user: any, subjectTeamMemberId: unknown): Promise<boolean> {
  if (isRoot(user)) return true;
  const callerMemberId = await teamMemberIdOfUser(user);
  if (!callerMemberId) return false;
  const manager = await managerOf(subjectTeamMemberId);
  return !!manager && manager.teamMemberId === callerMemberId;
}

/** TeamMember ids of the caller's direct reports. */
export async function directReportIds(user: any): Promise<mongoose.Types.ObjectId[]> {
  const callerMemberId = await teamMemberIdOfUser(user);
  if (!callerMemberId) return [];
  const reports = await TeamMember.find({ manager: callerMemberId }).select('_id').lean<{ _id: mongoose.Types.ObjectId }[]>();
  return reports.map((r) => r._id);
}

/** True when anyone reports to this team member. */
export async function hasReports(teamMemberId: unknown): Promise<boolean> {
  const id = idOf(teamMemberId);
  if (!id) return false;
  return (await TeamMember.countDocuments({ manager: id })) > 0;
}

/** The login behind a TeamMember, for notifications. */
export async function userIdOfTeamMember(teamMemberId: unknown): Promise<string | null> {
  const id = idOf(teamMemberId);
  if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
  const member = await TeamMember.findById(id).select('userId').lean<{ userId?: unknown }>();
  return idOf(member?.userId);
}
