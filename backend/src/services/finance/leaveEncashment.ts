/**
 * What a member may still encash, shared by encashment requests and full &
 * final settlement so the two can never pay the same days twice.
 */
import mongoose from 'mongoose';
import LeaveBalance from '../../models/LeaveBalance';
import LeavePolicy from '../../models/LeavePolicy';
import LeaveEncashment from '../../models/LeaveEncashment';
import TeamMember from '../../models/TeamMember';
import Salary from '../../models/Salary';

export interface EncashablePolicy {
  type: string;
  maxEncashmentDays: number;
}

/** Leave types the member's policy allows to be encashed. */
export async function encashablePolicyTypes(teamMemberId: unknown): Promise<EncashablePolicy[]> {
  const member = await TeamMember.findById(teamMemberId).select('department').lean();
  const policy = (member?.department ? await LeavePolicy.findOne({ department: member.department }).lean() : null)
    ?? await LeavePolicy.findOne({ isDefault: true }).lean();
  return (policy?.leaveTypes ?? [])
    .filter((lt: any) => lt.encashmentAllowed && !lt.unlimited)
    .map((lt: any) => ({ type: lt.type, maxEncashmentDays: Number(lt.maxEncashmentDays) || 0 }));
}

/** Days requested in other encashments that are still waiting for a decision. */
export async function pendingEncashedDays(
  teamMemberId: unknown,
  year: number,
  leaveType: string,
  excludeId?: unknown,
  session?: mongoose.ClientSession,
): Promise<number> {
  const match: Record<string, unknown> = {
    teamMember: new mongoose.Types.ObjectId(String(teamMemberId)),
    year,
    leaveType,
    status: 'pending',
  };
  if (excludeId) match._id = { $ne: new mongoose.Types.ObjectId(String(excludeId)) };
  const [agg] = await LeaveEncashment.aggregate([{ $match: match }, { $group: { _id: null, days: { $sum: '$days' } } }]).session(session ?? null);
  return agg?.days ?? 0;
}

/** Balance left for a leave type: total + carried forward − used − encashed (ignoring pending requests). */
export async function leaveTypeBalance(
  teamMemberId: unknown,
  year: number,
  leaveType: string,
  session?: mongoose.ClientSession,
): Promise<number | null> {
  const balance = await LeaveBalance.findOne({ teamMember: teamMemberId, year }).session(session ?? null).lean();
  const row = balance?.balances?.find((b: any) => b.leaveType === leaveType);
  if (!row) return null;
  return (row.total ?? 0) + (row.carriedForward ?? 0) - (row.used ?? 0) - (row.encashed ?? 0);
}

/** Monthly basic of the structure in force, in paise; null when none is on record. */
export async function monthlyBasicPaise(teamMemberId: unknown, at = new Date()): Promise<number | null> {
  const salary = await Salary.findOne({ teamMember: teamMemberId, effectiveFrom: { $lte: at } })
    .sort({ effectiveFrom: -1, createdAt: -1 })
    .select('basicSalary')
    .lean();
  if (!salary) return null;
  return Math.round((Number(salary.basicSalary) || 0) * 100);
}
