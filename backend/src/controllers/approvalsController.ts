import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Leave from '../models/Leave';
import Attendance from '../models/Attendance';
import Overtime from '../models/Overtime';
import Separation from '../models/Separation';
import Probation from '../models/Probation';
import LeaveEncashment from '../models/LeaveEncashment';
import FullFinalSettlement from '../models/FullFinalSettlement';
import FinancialDocumentRelease from '../models/FinancialDocumentRelease';
import PayrollRun from '../models/payroll/PayrollRun';
import Expense from '../models/finance/Expense';
import { Reimbursement } from '../models/SelfService';
import { holdsAllPermissions, isRoot } from '../utils/authorization';
import { PermissionName } from '../constants/permissions';
import { logger } from '../utils/logger';
import { directReportIds, teamMemberIdOfUser } from '../services/finance/reportingLine';
import { canClearReimbursementStage } from './selfServiceController';

/**
 * The Approval Center: one queue per kind of request, each present only for
 * callers who hold that queue's permission. Manager-level callers see their
 * direct reports' leave, attendance and overtime; org-wide visibility needs the
 * matching view-all permission. Nobody sees their own requests here.
 */

const MEMBER = 'firstName lastName teamMemberId department position';
const WINDOW_DAYS = 90;
const LIMIT = 300;

export type ApprovalSection =
  | 'leaves' | 'attendance' | 'overtime' | 'separations' | 'probations'
  | 'reimbursements' | 'encashments' | 'settlements' | 'releases' | 'payrollRuns' | 'expenses';

const SECTION_PERMISSIONS: Record<ApprovalSection, PermissionName[]> = {
  leaves: ['approve_leave'],
  attendance: ['approve_attendance'],
  overtime: ['approve_overtime'],
  separations: ['process_separation', 'view_separations'],
  probations: ['manage_probation', 'view_probation'],
  reimbursements: ['approve_reimbursement', 'approve_reimbursement_admin', 'approve_reimbursement_finance', 'process_reimbursement'],
  encashments: ['process_leave_encashment'],
  settlements: ['approve_settlement', 'process_settlement', 'view_settlements'],
  releases: ['approve_financial_release_manager', 'approve_financial_release_admin', 'approve_financial_release_finance', 'send_financial_documents'],
  payrollRuns: ['approve_payroll', 'process_payroll'],
  expenses: ['approve_expense', 'process_expense'],
};

const holdsAny = (user: any, permissions: PermissionName[]) =>
  isRoot(user) || permissions.some((p) => holdsAllPermissions(user, [p]));

export const visibleSections = (user: any): ApprovalSection[] =>
  (Object.keys(SECTION_PERMISSIONS) as ApprovalSection[]).filter((s) => holdsAny(user, SECTION_PERMISSIONS[s]));

/** Members whose requests the caller may see in a team-scoped queue, or null for everyone. */
async function memberScope(user: any, orgWide: PermissionName): Promise<{ $in: mongoose.Types.ObjectId[] } | null> {
  if (isRoot(user) || holdsAllPermissions(user, [orgWide])) return null;
  return { $in: await directReportIds(user) };
}

/** Excludes the caller's own records from a queue. */
const notMine = (own: string | null, scope: { $in: mongoose.Types.ObjectId[] } | null) => {
  if (scope) return { $in: scope.$in.filter((id) => String(id) !== own) };
  return own ? { $ne: new mongoose.Types.ObjectId(own) } : { $exists: true };
};

const since = () => new Date(Date.now() - WINDOW_DAYS * 24 * 60 * 60 * 1000);

async function loadQueues(user: any, sections: ApprovalSection[], countsOnly: boolean) {
  const own = await teamMemberIdOfUser(user);
  const has = (s: ApprovalSection) => sections.includes(s);
  const out: Record<string, any> = {};
  const summary: Record<string, number> = {};

  const tasks: Array<Promise<void>> = [];

  if (has('leaves')) tasks.push((async () => {
    const filter = { teamMember: notMine(own, await memberScope(user, 'view_all_team_member_leaves')), status: 'pending' };
    summary.leaves = await Leave.countDocuments(filter);
    if (!countsOnly) {
      out.leaves = await Leave.find(filter).populate('teamMember', MEMBER).sort({ createdAt: -1 }).limit(LIMIT).lean();
    }
  })());

  if (has('attendance')) tasks.push((async () => {
    const filter = {
      teamMember: notMine(own, await memberScope(user, 'view_all_team_member_attendance')),
      date: { $gte: since() },
    };
    summary.attendance = await Attendance.countDocuments({ ...filter, approvalStatus: 'pending' });
    if (!countsOnly) {
      out.attendance = await Attendance.find(filter)
        .select('teamMember date checkIn checkOut status approvalStatus totalHours notes entrySource gpsLocation checkInLocationName approvedBy')
        .populate('teamMember', MEMBER)
        .populate('approvedBy', 'name')
        .sort({ date: -1 })
        .limit(LIMIT)
        .lean();
    }
  })());

  if (has('overtime')) tasks.push((async () => {
    const filter = { teamMember: notMine(own, await memberScope(user, 'view_all_team_member_attendance')), status: 'pending' };
    summary.overtime = await Overtime.countDocuments(filter);
    if (!countsOnly) {
      out.overtime = await Overtime.find(filter).populate('teamMember', MEMBER).sort({ date: -1 }).limit(LIMIT).lean();
    }
  })());

  if (has('separations')) tasks.push((async () => {
    const filter = { teamMember: notMine(own, null), status: 'submitted' };
    summary.separations = await Separation.countDocuments(filter);
    if (!countsOnly) {
      out.separations = await Separation.find(filter).populate('teamMember', MEMBER).sort({ submittedDate: -1 }).limit(LIMIT).lean();
    }
  })());

  if (has('probations')) tasks.push((async () => {
    const filter = { teamMember: notMine(own, null), status: { $in: ['ongoing', 'extended'] } };
    summary.probations = await Probation.countDocuments(filter);
    if (!countsOnly) {
      out.probations = await Probation.find(filter).populate('teamMember', MEMBER).sort({ endDate: 1 }).limit(LIMIT).lean();
    }
  })());

  if (has('reimbursements')) tasks.push((async () => {
    const orgWide = holdsAny(user, ['approve_reimbursement_admin', 'approve_reimbursement_finance', 'process_reimbursement']);
    const scope = orgWide ? null : { $in: await directReportIds(user) };
    const filter = { teamMember: notMine(own, scope), status: { $in: ['pending', 'approved'] } };
    const items = await Reimbursement.find(filter)
      .select('teamMember title category amountPaise amount date status approvalChain routing receipts billAvailable createdAt')
      .populate('teamMember', MEMBER)
      .sort({ createdAt: -1 })
      .limit(LIMIT)
      .lean();
    const withAction = await Promise.all(items.map(async (item: any) => {
      const due = (item.approvalChain ?? []).find((s: any) => s.status === 'pending');
      const canAct = item.status === 'pending' && !!due
        && !(item.approvalChain ?? []).some((s: any) => String(s.approver ?? '') === String(user._id))
        && await canClearReimbursementStage(user, due.stage, item.routing ?? 'member', item.teamMember?._id ?? item.teamMember);
      const canPay = item.status === 'approved' && holdsAny(user, ['process_reimbursement']);
      return { ...item, dueStage: due?.stage ?? null, canAct, canPay };
    }));
    summary.reimbursements = withAction.filter((i) => i.canAct || i.canPay).length;
    if (!countsOnly) out.reimbursements = withAction;
  })());

  if (has('encashments')) tasks.push((async () => {
    const filter = { teamMember: notMine(own, null), status: { $in: ['pending', 'approved'] } };
    summary.encashments = await LeaveEncashment.countDocuments(filter);
    if (!countsOnly) {
      out.encashments = await LeaveEncashment.find(filter).select('-history').populate('teamMember', MEMBER).sort({ createdAt: -1 }).limit(LIMIT).lean();
    }
  })());

  if (has('settlements')) tasks.push((async () => {
    // Approvers work the calculated ones, payers the approved ones; view_settlements sees both.
    const seesAll = holdsAny(user, ['view_settlements']);
    const statuses = [
      ...(seesAll || holdsAny(user, ['approve_settlement']) ? ['calculated'] : []),
      ...(seesAll || holdsAny(user, ['process_settlement']) ? ['approved'] : []),
    ];
    const filter = { teamMember: notMine(own, null), status: { $in: statuses } };
    summary.settlements = await FullFinalSettlement.countDocuments(filter);
    if (!countsOnly) {
      out.settlements = await FullFinalSettlement.find(filter)
        .select('teamMember lastWorkingDate amounts totalAmount status createdBy approvedBy createdAt')
        .populate('teamMember', MEMBER)
        .populate('createdBy approvedBy', 'name')
        .sort({ createdAt: -1 })
        .limit(LIMIT)
        .lean();
    }
  })());

  if (has('releases')) tasks.push((async () => {
    const releases = await FinancialDocumentRelease.find({ status: { $in: ['pending', 'approved'] } })
      .select('documentType teamMember payrollRun requestedBy reason approvalChain status createdAt')
      .populate('teamMember', MEMBER)
      .populate('payrollRun', 'year month type')
      .populate('requestedBy', 'name')
      .sort({ createdAt: -1 })
      .limit(LIMIT)
      .lean();
    const visible = releases
      .filter((r: any) => !own || String(r.teamMember?._id ?? '') !== own)
      .map((r: any) => ({ ...r, dueStage: r.status === 'pending' ? (r.approvalChain ?? []).find((s: any) => s.status === 'pending')?.stage ?? null : null }));
    summary.releases = visible.length;
    if (!countsOnly) out.releases = visible;
  })());

  if (has('payrollRuns')) tasks.push((async () => {
    const filter = { status: { $in: ['computed', 'approved'] } };
    summary.payrollRuns = await PayrollRun.countDocuments(filter);
    if (!countsOnly) {
      out.payrollRuns = await PayrollRun.find(filter)
        .select('year month type status totals memberCount revision warnings computedAt approvedAt')
        .sort({ year: -1, month: -1 })
        .limit(24)
        .lean();
    }
  })());

  if (has('expenses')) tasks.push((async () => {
    const statuses = [
      ...(holdsAny(user, ['approve_expense']) ? ['submitted'] : []),
      ...(holdsAny(user, ['process_expense']) ? ['approved'] : []),
    ];
    const filter = { status: { $in: statuses }, submittedBy: { $ne: user._id } };
    summary.expenses = await Expense.countDocuments(filter);
    if (!countsOnly) {
      out.expenses = await Expense.find(filter)
        .select('teamMemberId submittedBy title category vendor amountPaise project budget status approvedBy createdAt')
        .populate('teamMemberId', MEMBER)
        .populate('project', 'name')
        .populate('budget', 'name fiscalYear')
        .sort({ createdAt: -1 })
        .limit(LIMIT)
        .lean();
    }
  })());

  await Promise.all(tasks);
  return { out, summary };
}

export const getAllPendingApprovals = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const sections = visibleSections(user);
    const { out, summary } = await loadQueues(user, sections, false);
    res.json({
      ...out,
      sections,
      summary: { total: Object.values(summary).reduce((a, b) => a + b, 0), ...summary },
    });
  } catch (error: any) {
    logger.error(`Error fetching approvals: ${error?.message || error}`);
    res.status(500).json({ message: 'Failed to fetch approvals' });
  }
};

export const getApprovalStats = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const sections = visibleSections(user);
    const { summary } = await loadQueues(user, sections, true);
    res.json({ total: Object.values(summary).reduce((a, b) => a + b, 0), sections, ...summary });
  } catch (error: any) {
    logger.error(`Error fetching approval stats: ${error?.message || error}`);
    res.status(500).json({ message: 'Failed to fetch stats' });
  }
};

export const APPROVAL_SECTION_PERMISSIONS = SECTION_PERMISSIONS;
