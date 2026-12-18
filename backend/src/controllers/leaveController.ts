import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Leave from '../models/Leave';
import LeaveBalance from '../models/LeaveBalance';
import LeavePolicy from '../models/LeavePolicy';
import Holiday from '../models/Holiday';
import TeamMember from '../models/TeamMember';
import BlackoutDate from '../models/BlackoutDate';
import { AnalyticsService } from '../services/analyticsService';
import { parseDate } from '../utils/parseDate';
import { validateLeaveDates } from '../constants/leaveWindows';
import { zonedDayStart } from '../constants/workingHours';
import { logger } from '../utils/logger';
import { holdsAllPermissions, isRoot } from '../utils/authorization';
import { resolveOrLinkTeamMember } from '../utils/teamMemberResolver';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import {
  ADMIN_ABSENCE_REFUSAL,
  ADMIN_ABSENCE_REFUSAL_CODE,
  ADMIN_CAPABILITY,
  adminMayRequestAbsence,
} from '../constants/absenceEligibility';
import { orgClock } from '../services/orgClock';
import {
  approverUserIds,
  callerMemberId,
  canDecideFor,
  canViewMember,
  directReportIds,
  hasOrgWideScope,
  visibleMemberIds,
} from '../services/timeAccessService';
import {
  COMP_OFF_LEAVE_TYPE,
  availableOf,
  carryForward,
  chargeLeave,
  ensureLeaveBalance,
  policyCategory,
  policyForMember,
  previewCharge,
  processMonthlyAccrual,
  refundLeave,
} from '../services/leaveBalanceService';
import { countLeaveDays, LeaveCountError, toDayStart } from '../services/workCalendarService';
import { formatDay, memberName, signal, tellMember, tellUsers, userIdOfMember } from '../services/timeNotifications';

const LEAVE_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
const DOCUMENT_BUCKET = 'leaveDocuments';
const MAX_TEXT = 2000;

const isId = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);
const idOf = (v: unknown): string => String((v as any)?._id ?? v);

/**
 * A calendar day from the client. A bare `YYYY-MM-DD` is that day; anything
 * else is an instant, read on the organisation's calendar.
 */
function parseDay(input: unknown, timeZone: string): Date | null {
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    const [y, m, d] = input.trim().split('-').map(Number);
    const day = new Date(Date.UTC(y, m - 1, d));
    return day.toISOString().slice(0, 10) === input.trim() ? day : null;
  }
  const instant = parseDate(input);
  return instant ? zonedDayStart(instant, timeZone) : null;
}

const cleanText = (v: unknown, max = MAX_TEXT): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/* ------------------------------------------------------------------ *
 * Reads
 * ------------------------------------------------------------------ */

/** Filter a leave query down to what the caller may read; null means refuse. */
async function scopedLeaveFilter(req: Request): Promise<{ filter: Record<string, any> } | { error: string; status: number }> {
  const filter: Record<string, any> = {};
  const scope = await visibleMemberIds(req.user, 'leave');
  const { teamMember, status } = req.query;

  if (teamMember !== undefined && teamMember !== '') {
    let requested = String(teamMember);
    if (requested === 'me') requested = (await callerMemberId(req.user)) ?? '';
    if (!isId(requested)) return { error: 'Invalid team member', status: 400 };
    if (scope && !scope.includes(requested)) return { error: 'You may not view this team member\'s leave', status: 403 };
    filter.teamMember = new mongoose.Types.ObjectId(requested);
  } else if (scope) {
    filter.teamMember = { $in: scope.map(id => new mongoose.Types.ObjectId(id)) };
  }

  if (status !== undefined && status !== '') {
    if (!(LEAVE_STATUSES as readonly string[]).includes(String(status))) return { error: 'Invalid status', status: 400 };
    filter.status = String(status);
  }

  const { timeZone } = await orgClock();
  const s = req.query.startDate ? parseDay(req.query.startDate, timeZone) : null;
  const e = req.query.endDate ? parseDay(req.query.endDate, timeZone) : null;
  if (req.query.startDate && !s) return { error: 'Invalid startDate', status: 400 };
  if (req.query.endDate && !e) return { error: 'Invalid endDate', status: 400 };
  // Overlap, not containment: a leave that spans the window belongs in it.
  if (s) filter.endDate = { $gte: s };
  if (e) filter.startDate = { $lte: e };
  return { filter };
}

export const getAllLeaves = async (req: Request, res: Response) => {
  try {
    const scoped = await scopedLeaveFilter(req);
    if ('error' in scoped) return res.status(scoped.status).json({ message: scoped.error });
    const { filter } = scoped;

    const query = () => Leave.find(filter)
      .populate('teamMember', 'firstName lastName teamMemberId department')
      .populate('approvalWorkflow.approver', 'firstName lastName')
      .populate('finalApprovedBy', 'firstName lastName')
      .sort({ appliedDate: -1 });

    if (req.query.page !== undefined || req.query.limit !== undefined) {
      const { getPaginationOptions, createPaginatedResponse } = await import('../utils/pagination');
      const opts = getPaginationOptions(req);
      const [data, total] = await Promise.all([
        query().skip(opts.skip).limit(opts.limit),
        Leave.countDocuments(filter),
      ]);
      return res.json(createPaginatedResponse(data, total, opts));
    }
    res.json(await query().limit(2000));
  } catch (error: any) {
    logger.error('Error fetching leaves', { error: error?.message });
    res.status(500).json({ message: 'Error fetching leaves' });
  }
};

/** Counts for the Leave Management tiles, over the same scope as the list. */
export const getLeaveStats = async (req: Request, res: Response) => {
  try {
    const scoped = await scopedLeaveFilter(req);
    if ('error' in scoped) return res.status(scoped.status).json({ message: scoped.error });
    const base = { ...scoped.filter };
    delete base.status;
    const { today } = await orgClock();

    const [total, pending, approved, rejected, cancelled, onLeaveToday] = await Promise.all([
      Leave.countDocuments(base),
      Leave.countDocuments({ ...base, status: 'pending' }),
      Leave.countDocuments({ ...base, status: 'approved' }),
      Leave.countDocuments({ ...base, status: 'rejected' }),
      Leave.countDocuments({ ...base, status: 'cancelled' }),
      Leave.countDocuments({ teamMember: base.teamMember ?? { $exists: true }, status: 'approved', startDate: { $lte: today }, endDate: { $gte: today } }),
    ]);
    res.json({ total, pending, approved, rejected, cancelled, onLeaveToday });
  } catch (error: any) {
    logger.error('Error fetching leave stats', { error: error?.message });
    res.status(500).json({ message: 'Error fetching leave stats' });
  }
};

/** The caller's own leave history. */
export const getMyLeaves = async (req: Request, res: Response) => {
  try {
    const own = await callerMemberId(req.user);
    if (!own) return res.json([]);
    const leaves = await Leave.find({ teamMember: own })
      .populate('finalApprovedBy', 'firstName lastName')
      .populate('approvalWorkflow.approver', 'firstName lastName')
      .sort({ createdAt: -1 })
      .lean();
    res.json(leaves.map((l: any) => ({ ...l, type: l.leaveType })));
  } catch (error: any) {
    logger.error('Error fetching own leaves', { error: error?.message });
    res.status(500).json({ message: 'Error fetching leaves' });
  }
};

/* ------------------------------------------------------------------ *
 * Applying
 * ------------------------------------------------------------------ */

function refusedAsAdministrator(req: Request, res: Response): boolean {
  if (adminMayRequestAbsence()) return false;
  if (isRoot(req.user)) return false;
  if (!holdsAllPermissions(req.user, [ADMIN_CAPABILITY])) return false;
  res.status(403).json({ message: ADMIN_ABSENCE_REFUSAL, code: ADMIN_ABSENCE_REFUSAL_CODE });
  return true;
}

/** Whose leave is being filed: your own, unless you administer leave balances. */
async function resolveLeaveSubject(req: Request, requested: unknown): Promise<string | null> {
  const mayFileForOthers = isRoot(req.user as any) || holdsAllPermissions(req.user, ['adjust_leave_balance']);
  if (requested && mayFileForOthers) return isId(String(requested)) ? String(requested) : null;
  let own: string;
  try {
    own = String(await resolveOrLinkTeamMember(req.user as any));
  } catch {
    return null;
  }
  if (requested && String(requested) !== own) return null;
  return own;
}

class LeaveRequestError extends Error {
  constructor(message: string, readonly statusCode = 400, readonly code?: string) { super(message); }
}

interface Assessment {
  member: any;
  policy: any;
  category: any;
  start: Date;
  end: Date;
  halfDay: boolean;
  year: number;
  count: Awaited<ReturnType<typeof countLeaveDays>>;
  overlap: { _id: unknown; startDate: Date; endDate: Date; status: string } | null;
  blackout: { blackoutId: unknown; name: string; approvalLevel: 'manager' | 'hr' | 'ceo'; allowExceptions: boolean } | null;
  balance: Awaited<ReturnType<typeof previewCharge>> & { pendingDays: number };
}

/** Everything the apply form and the create endpoint need to know about a request, without writing. */
async function assessLeave(memberId: string, body: Record<string, any>, options: { sos?: boolean; excludeLeaveId?: unknown } = {}): Promise<Assessment> {
  const clock = await orgClock();
  const member = await TeamMember.findById(memberId).select('firstName lastName department manager userId hireDate status').lean<any>();
  if (!member) throw new LeaveRequestError('Team member not found', 404);

  const leaveType = options.sos ? 'sos' : cleanText(body.leaveType, 50);
  if (!leaveType) throw new LeaveRequestError('A leave type is required');
  const policy = await policyForMember(memberId);
  const category = policyCategory(policy, leaveType);
  if (!options.sos && !category && leaveType !== COMP_OFF_LEAVE_TYPE) {
    throw new LeaveRequestError(policy ? `"${leaveType}" is not a leave type in your leave policy` : 'No leave policy covers you yet — ask HR to set one up');
  }

  const start = parseDay(body.startDate, clock.timeZone);
  const end = parseDay(body.endDate ?? body.startDate, clock.timeZone);
  if (!start || !end) throw new LeaveRequestError('startDate and endDate must be valid dates');
  const dateError = validateLeaveDates(start, end, leaveType, clock.today);
  if (dateError) throw new LeaveRequestError(dateError);

  const halfDay = body.halfDay === true || body.halfDay === 'true';
  let count: Assessment['count'];
  try {
    count = await countLeaveDays({ teamMemberId: memberId, start, end, leaveType, halfDay, excludeLeaveId: options.excludeLeaveId });
  } catch (error) {
    if (error instanceof LeaveCountError) throw new LeaveRequestError(error.message);
    throw error;
  }
  if (count.totalDays <= 0) throw new LeaveRequestError('The selected dates are all weekly offs or holidays — there is nothing to apply for');

  if (category?.maxConsecutiveDays > 0 && count.totalDays > category.maxConsecutiveDays) {
    throw new LeaveRequestError(`At most ${category.maxConsecutiveDays} consecutive day(s) of ${leaveType} can be taken at once`);
  }

  const overlap = await Leave.findOne({
    teamMember: memberId,
    status: { $in: ['pending', 'approved'] },
    startDate: { $lte: end },
    endDate: { $gte: start },
    ...(options.excludeLeaveId ? { _id: { $ne: options.excludeLeaveId } } : {}),
  }).select('startDate endDate status').lean<any>();

  const blackoutDoc = options.sos ? null : await BlackoutDate.findOne({
    isActive: true,
    startDate: { $lte: end },
    endDate: { $gte: start },
    $or: [{ departments: { $size: 0 } }, { departments: { $exists: false } }, { departments: member.department }],
  }).lean<any>();
  const blackout = blackoutDoc ? {
    blackoutId: blackoutDoc._id,
    name: blackoutDoc.name,
    approvalLevel: blackoutDoc.exceptionApprovalLevel ?? 'hr',
    allowExceptions: !!blackoutDoc.allowExceptions,
  } : null;

  const year = start.getUTCFullYear();
  await ensureLeaveBalance(memberId, year);
  const pending = await Leave.aggregate([
    { $match: {
      teamMember: new mongoose.Types.ObjectId(memberId),
      leaveType,
      status: 'pending',
      ...(options.excludeLeaveId ? { _id: { $ne: new mongoose.Types.ObjectId(idOf(options.excludeLeaveId)) } } : {}),
    } },
    { $group: { _id: null, days: { $sum: '$totalDays' } } },
  ]);
  const pendingDays = pending[0]?.days ?? 0;
  const preview = await previewCharge({ teamMemberId: memberId, year, leaveType, days: count.totalDays, pendingDays, asOf: start });

  return { member, policy, category, start, end, halfDay, year, count, overlap, blackout, balance: { ...preview, pendingDays } };
}

/**
 * The approval chain for a request. A `manager` step is decided by the
 * member's manager (an org-wide approver when they have none); every other
 * role — HR, finance, director — is an organisation-wide step, decided by
 * someone holding approve_leave with organisation-wide reach. A blackout
 * exception above manager level adds such a step at the end.
 */
function buildWorkflow(member: any, policy: any, blackout: Assessment['blackout']) {
  const steps: Array<{ approver?: unknown; roleName: string }> = [];
  const managerStep = () => (member.manager ? { approver: member.manager, roleName: 'manager' } : { roleName: 'hr' });
  const levels: Array<{ role?: string }> = (policy?.approvalLevels ?? []).filter((l: any) => l?.role);
  if (levels.length === 0) steps.push(managerStep());
  for (const level of levels) steps.push(level.role === 'manager' ? managerStep() : { roleName: level.role! });
  if (blackout && blackout.approvalLevel !== 'manager' && steps[steps.length - 1].approver) {
    steps.push({ roleName: blackout.approvalLevel === 'ceo' ? 'director' : 'hr' });
  }
  // Two org-wide steps in a row with nobody named collapse to one.
  const collapsed = steps.filter((s, i) => i === 0 || s.approver || steps[i - 1].approver || s.roleName !== steps[i - 1].roleName);
  return collapsed.map((s, i) => ({ level: i + 1, approver: s.approver, roleName: s.roleName, status: 'pending' as const }));
}

/** Who must act on this step: the named approver, or every org-wide leave approver. */
async function stepApproverUsers(leave: any, level: number): Promise<string[]> {
  const step = leave.approvalWorkflow?.[level];
  if (step?.approver) {
    const userId = await userIdOfMember(step.approver);
    return userId ? [userId] : [];
  }
  return approverUserIds(leave.teamMember, 'leave', 'approve_leave', { orgWideOnly: true });
}

const assessmentView = (a: Assessment) => ({
  leaveType: a.category?.type ?? COMP_OFF_LEAVE_TYPE,
  startDate: a.start.toISOString().slice(0, 10),
  endDate: a.end.toISOString().slice(0, 10),
  halfDay: a.halfDay,
  totalDays: a.count.totalDays,
  workingDays: a.count.workingDays,
  sandwichDays: a.count.sandwichDays,
  sandwichDates: a.count.sandwichDates,
  calendarDays: a.count.calendarDays,
  nonWorkingDays: a.count.days.filter(d => d.kind !== 'working').map(d => ({ date: d.key, kind: d.kind, name: d.holidayName })),
  ruleApplied: a.count.ruleApplied ?? null,
  balance: {
    unlimited: a.balance.unlimited,
    available: a.balance.unlimited ? null : a.balance.available,
    pendingDays: a.balance.pendingDays,
    coveredDays: a.balance.coveredDays,
    overflowDays: a.balance.overflowDays,
    overflowLeaveType: a.balance.overflowLeaveType,
  },
  overlap: a.overlap ? { leaveId: String(a.overlap._id), startDate: a.overlap.startDate, endDate: a.overlap.endDate, status: a.overlap.status } : null,
  blackout: a.blackout ? { name: a.blackout.name, allowExceptions: a.blackout.allowExceptions, approvalLevel: a.blackout.approvalLevel } : null,
  documentRequired: !!a.category?.documentRequired,
});

/** GET /leaves/preview — what a request would cost, before it is filed. */
export const previewLeave = async (req: Request, res: Response) => {
  try {
    const memberId = await resolveLeaveSubject(req, req.query.teamMember);
    if (!memberId) return res.status(403).json({ message: 'You can only preview your own leave' });
    const assessment = await assessLeave(memberId, req.query as any);
    res.json({ success: true, data: assessmentView(assessment) });
  } catch (error: any) {
    if (error instanceof LeaveRequestError) return res.status(error.statusCode).json({ message: error.message });
    logger.error('Error previewing leave', { error: error?.message });
    res.status(500).json({ message: 'Error previewing leave' });
  }
};

export const createLeave = async (req: Request, res: Response) => {
  try {
    if (refusedAsAdministrator(req, res)) return;
    const memberId = await resolveLeaveSubject(req, req.body?.teamMember);
    if (!memberId) return res.status(403).json({ message: 'You can only apply for leave on your own behalf' });

    const reason = cleanText(req.body?.reason);
    if (!reason) return res.status(400).json({ message: 'A reason is required' });

    const a = await assessLeave(memberId, req.body ?? {});
    if (a.overlap) {
      return res.status(409).json({ message: `This overlaps your ${a.overlap.status} leave from ${formatDay(a.overlap.startDate)} to ${formatDay(a.overlap.endDate)}`, code: 'LEAVE_OVERLAP' });
    }
    if (a.blackout && !a.blackout.allowExceptions) {
      return res.status(400).json({ message: `Leave cannot be taken during "${a.blackout.name}"`, code: 'LEAVE_BLACKOUT' });
    }
    const leaveType = a.category?.type ?? COMP_OFF_LEAVE_TYPE;
    if (leaveType === COMP_OFF_LEAVE_TYPE && a.balance.overflowDays > 0) {
      return res.status(400).json({ message: `You have ${Math.max(a.balance.available - a.balance.pendingDays, 0)} comp-off day(s) available for these dates` });
    }

    const priority = ['normal', 'urgent', 'critical'].includes(req.body?.priority) ? req.body.priority : (a.category?.priorityLevel ?? 'normal');
    const workflow = buildWorkflow(a.member, a.policy, a.blackout);
    const autoApprove = a.category?.requiresApproval === false && !a.blackout;

    const leave = new Leave({
      teamMember: memberId,
      leaveType,
      priority,
      startDate: a.start,
      endDate: a.end,
      totalDays: a.count.totalDays,
      workingDays: a.count.workingDays,
      sandwichDays: a.count.sandwichDays,
      sandwichDates: a.count.sandwichDates,
      balanceYear: a.year,
      reason,
      halfDay: a.halfDay,
      emergencyContact: cleanText(req.body?.emergencyContact, 200) || undefined,
      handoverTo: cleanText(req.body?.handoverTo, 200) || undefined,
      workStatus: ['completed', 'delegated', 'pending', 'urgent'].includes(req.body?.workStatus) ? req.body.workStatus : undefined,
      approvalWorkflow: autoApprove ? [] : workflow,
      currentApprovalLevel: 0,
      documentsRequired: !!a.category?.documentRequired,
      blackout: a.blackout ? { blackoutId: a.blackout.blackoutId, name: a.blackout.name, approvalLevel: a.blackout.approvalLevel } : undefined,
    });

    if (autoApprove) {
      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          leave.status = 'approved';
          leave.finalApprovedDate = new Date();
          await leave.save({ session });
          const charge = await chargeLeave({ teamMemberId: memberId, year: a.year, leaveType, days: a.count.totalDays, leaveStart: a.start, leaveId: leave._id, session });
          leave.overflowDays = charge.overflowDays;
          leave.overflowLeaveType = charge.overflowLeaveType;
          leave.compOffAllocations = charge.compOffAllocations as any;
          await leave.save({ session });
        });
      } finally {
        await session.endSession();
      }
    } else {
      await leave.save();
      const name = await memberName(memberId);
      await tellUsers(await stepApproverUsers(leave, 0), {
        type: 'LEAVE_REQUEST_PENDING',
        title: 'Leave request awaiting your approval',
        message: `${name} requested ${leave.totalDays} day(s) of ${leaveType} leave from ${formatDay(a.start)} to ${formatDay(a.end)}`
          + (a.balance.overflowDays > 0 ? ` (${a.balance.overflowDays} day(s) beyond the allowance, as ${a.balance.overflowLeaveType}).` : '.'),
        category: 'leave',
      });
    }

    await leave.populate('teamMember', 'firstName lastName teamMemberId');
    await signal('leave:created', { leaveId: String(leave._id), status: leave.status }, { category: 'leave', memberId });
    AnalyticsService.notifyChange('hr');

    const overflowNotice = a.balance.overflowDays > 0 ? {
      pooledDays: a.balance.coveredDays,
      overflowDays: a.balance.overflowDays,
      overflowLeaveType: a.balance.overflowLeaveType,
      remaining: Math.max(a.balance.available - a.balance.pendingDays, 0),
      totalDays: a.count.totalDays,
    } : undefined;
    res.status(201).json({ ...leave.toObject(), ...(overflowNotice ? { overflowNotice } : {}) });
  } catch (error: any) {
    if (error instanceof LeaveRequestError) return res.status(error.statusCode).json({ message: error.message, code: error.code });
    logger.error('Error creating leave', { error: error?.message });
    res.status(500).json({ message: 'Error creating leave request' });
  }
};

const SOS_CATEGORIES = ['death', 'medical_emergency', 'family_crisis', 'natural_disaster', 'other'];

/** Emergency leave: approved on filing, documents due within 7 days. */
export const createSOSLeave = async (req: Request, res: Response) => {
  try {
    if (refusedAsAdministrator(req, res)) return;
    const memberId = await resolveLeaveSubject(req, req.body?.teamMember);
    if (!memberId) return res.status(403).json({ message: 'You can only file emergency leave on your own behalf' });
    const sosCategory = req.body?.sosCategory;
    if (!SOS_CATEGORIES.includes(sosCategory)) {
      return res.status(400).json({ message: `SOS category must be one of: ${SOS_CATEGORIES.join(', ')}` });
    }

    const a = await assessLeave(memberId, req.body ?? {}, { sos: true });
    if (a.overlap) {
      return res.status(409).json({ message: `This overlaps your ${a.overlap.status} leave from ${formatDay(a.overlap.startDate)} to ${formatDay(a.overlap.endDate)}`, code: 'LEAVE_OVERLAP' });
    }
    const reason = cleanText(req.body?.reason) || `SOS leave — ${sosCategory.replace(/_/g, ' ')}`;
    const docDeadline = new Date(Date.now() + 7 * 86_400_000);

    const leave = new Leave({
      teamMember: memberId,
      leaveType: 'sos',
      priority: 'sos',
      isSOS: true,
      sosCategory,
      sosDetails: cleanText(req.body?.sosDetails) || reason,
      startDate: a.start,
      endDate: a.end,
      totalDays: a.count.totalDays,
      workingDays: a.count.workingDays,
      sandwichDays: a.count.sandwichDays,
      sandwichDates: a.count.sandwichDates,
      balanceYear: a.year,
      reason,
      emergencyContact: cleanText(req.body?.emergencyContact, 200) || undefined,
      status: 'approved',
      finalApprovedDate: new Date(),
      documentsRequired: true,
      postApprovalDocDeadline: docDeadline,
      approvalWorkflow: [],
    });

    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        await leave.save({ session });
        const charge = await chargeLeave({ teamMemberId: memberId, year: a.year, leaveType: 'sos', days: a.count.totalDays, leaveStart: a.start, leaveId: leave._id, session });
        leave.overflowDays = charge.overflowDays;
        leave.overflowLeaveType = charge.overflowLeaveType;
        await leave.save({ session });
      });
    } finally {
      await session.endSession();
    }

    const name = await memberName(memberId);
    const managerUser = a.member.manager ? await userIdOfMember(a.member.manager) : null;
    await tellUsers([managerUser, ...(await approverUserIds(memberId, 'leave', 'approve_leave', { orgWideOnly: true }))], {
      type: 'LEAVE_REQUEST_PENDING',
      title: 'Emergency leave filed',
      message: `${name} filed SOS leave (${sosCategory.replace(/_/g, ' ')}) for ${leave.totalDays} day(s) from ${formatDay(a.start)}. It was approved automatically; documents are due by ${formatDay(docDeadline)}.`,
      category: 'leave',
    });
    await signal('leave:created', { leaveId: String(leave._id), status: 'approved', isSOS: true }, { category: 'leave', memberId });
    AnalyticsService.notifyChange('hr');
    await leave.populate('teamMember', 'firstName lastName teamMemberId');
    res.status(201).json({ ...leave.toObject(), message: 'SOS leave approved. Please upload supporting documents within 7 days.' });
  } catch (error: any) {
    if (error instanceof LeaveRequestError) return res.status(error.statusCode).json({ message: error.message, code: error.code });
    logger.error('Error creating SOS leave', { error: error?.message });
    res.status(500).json({ message: 'Error creating SOS leave request' });
  }
};

/* ------------------------------------------------------------------ *
 * Deciding
 * ------------------------------------------------------------------ */

export const updateLeaveStatus = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const status = req.body?.status;
    const comments = cleanText(req.body?.comments);
    if (status !== 'approved' && status !== 'rejected') {
      return res.status(400).json({ message: "status must be either 'approved' or 'rejected'" });
    }
    if (status === 'rejected' && !comments) return res.status(400).json({ message: 'A reason is required to reject a leave request' });
    if (!isId(id)) return res.status(400).json({ message: 'Invalid leave id' });

    const leave = await Leave.findById(id);
    if (!leave) return res.status(404).json({ message: 'Leave request not found' });
    if (leave.status !== 'pending') return res.status(409).json({ message: `This leave request is already ${leave.status}` });

    const level = leave.currentApprovalLevel ?? 0;
    const steps = leave.approvalWorkflow ?? [];
    const step = steps[level];
    const check = await canDecideFor(req.user, {
      domain: 'leave',
      approvePermission: 'approve_leave',
      subjectMemberId: leave.teamMember,
      designatedApprovers: step?.approver ? [step.approver] : [],
      requireOrgWide: !!step && !step.approver,
    });
    if (!check.ok) return res.status(check.status ?? 403).json({ message: check.message });

    // One person, one step: whoever decided an earlier level does not also decide this one.
    const callerId = String(req.user._id);
    if (!isRoot(req.user) && steps.slice(0, level).some(s => s.decidedBy && String(s.decidedBy) === callerId)) {
      return res.status(403).json({ message: 'You already approved an earlier step of this request; another approver must decide this one' });
    }

    const final = status === 'rejected' || level >= steps.length - 1;
    const decidedAt = new Date();
    const deciderMember = await callerMemberId(req.user);
    const set: Record<string, any> = {};
    if (step) {
      set[`approvalWorkflow.${level}.status`] = status;
      set[`approvalWorkflow.${level}.comments`] = comments || undefined;
      set[`approvalWorkflow.${level}.actionDate`] = decidedAt;
      set[`approvalWorkflow.${level}.decidedBy`] = req.user._id;
    }
    if (status === 'rejected') {
      set.status = 'rejected';
      set.rejectionReason = comments;
    } else if (final) {
      set.status = 'approved';
      set.finalApprovedDate = decidedAt;
      if (deciderMember) set.finalApprovedBy = deciderMember;
    }
    const update: Record<string, any> = { $set: set };
    if (status === 'approved') update.$inc = { currentApprovalLevel: 1 };

    let updated: any = null;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        updated = await transition(Leave, id, 'pending', update, { where: { currentApprovalLevel: level } as any, session });
        if (!updated || status !== 'approved' || !final) return;
        const year = updated.balanceYear ?? new Date(updated.startDate).getUTCFullYear();
        const charge = await chargeLeave({
          teamMemberId: updated.teamMember,
          year,
          leaveType: updated.leaveType,
          days: updated.totalDays,
          leaveStart: updated.startDate,
          leaveId: updated._id,
          session,
        });
        updated = await Leave.findByIdAndUpdate(id, {
          $set: {
            balanceYear: year,
            overflowDays: charge.overflowDays,
            overflowLeaveType: charge.overflowLeaveType,
            compOffAllocations: charge.compOffAllocations,
          },
        }, { new: true, session });
      });
    } finally {
      await session.endSession();
    }
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);

    const range = `${formatDay(updated.startDate)} to ${formatDay(updated.endDate)}`;
    if (status === 'rejected') {
      await tellMember(updated.teamMember, {
        type: 'LEAVE_REJECTED',
        title: 'Leave rejected',
        message: `Your ${updated.leaveType} leave for ${range} was rejected: ${comments}`,
        category: 'leave',
      });
    } else if (final) {
      await tellMember(updated.teamMember, {
        type: 'LEAVE_APPROVED',
        title: 'Leave approved',
        message: `Your ${updated.leaveType} leave for ${range} was approved`
          + (updated.overflowDays > 0 ? `; ${updated.overflowDays} day(s) were beyond your allowance and count as ${updated.overflowLeaveType} leave.` : '.'),
        category: 'leave',
      });
    } else {
      const next = updated.approvalWorkflow[updated.currentApprovalLevel];
      await tellMember(updated.teamMember, {
        type: 'LEAVE_REQUEST_PENDING',
        title: 'Leave request moved to the next approver',
        message: `Your ${updated.leaveType} leave for ${range} passed step ${level + 1} of ${steps.length} and is now with ${next?.roleName ?? 'the next approver'}.`,
        category: 'leave',
      });
      const name = await memberName(updated.teamMember);
      await tellUsers(await stepApproverUsers(updated, updated.currentApprovalLevel), {
        type: 'LEAVE_REQUEST_PENDING',
        title: 'Leave request awaiting your approval',
        message: `${name}'s ${updated.totalDays} day(s) of ${updated.leaveType} leave (${range}) needs your approval at step ${updated.currentApprovalLevel + 1} of ${steps.length}.`,
        category: 'leave',
      });
    }

    await signal('leave:updated', { leaveId: id, status: updated.status, level: updated.currentApprovalLevel }, { category: 'leave', memberId: updated.teamMember, users: [String(req.user._id)] });
    AnalyticsService.notifyChange('hr');
    await updated.populate([
      { path: 'teamMember', select: 'firstName lastName teamMemberId' },
      { path: 'approvalWorkflow.approver', select: 'firstName lastName' },
      { path: 'finalApprovedBy', select: 'firstName lastName' },
    ]);
    res.json(updated);
  } catch (error: any) {
    logger.error('Error updating leave status', { error: error?.message });
    res.status(500).json({ message: 'Error updating leave status' });
  }
};

/** GET /leaves/pending-approvals — leave requests waiting on the caller. */
export const getPendingLeaveApprovals = async (req: Request, res: Response) => {
  try {
    const own = await callerMemberId(req.user);
    const orgWide = isRoot(req.user) || (holdsAllPermissions(req.user, ['approve_leave']) && hasOrgWideScope(req.user, 'leave'));
    const reports = await directReportIds(own);
    const candidates = await Leave.find({ status: 'pending' })
      .populate('teamMember', 'firstName lastName teamMemberId department manager')
      .populate('approvalWorkflow.approver', 'firstName lastName')
      .sort({ startDate: 1 })
      .limit(1000);
    const mine = candidates.filter(l => {
      const subject = idOf(l.teamMember);
      if (subject === own) return false;
      const step = l.approvalWorkflow?.[l.currentApprovalLevel ?? 0];
      if (!step) return orgWide || reports.includes(subject);
      if (step.approver) return idOf(step.approver) === own || orgWide;
      return orgWide;
    });
    res.json(mine);
  } catch (error: any) {
    logger.error('Error fetching pending leave approvals', { error: error?.message });
    res.status(500).json({ message: 'Error fetching pending approvals' });
  }
};

/* ------------------------------------------------------------------ *
 * Balances
 * ------------------------------------------------------------------ */

/** GET /leaves/balance/:teamMemberId (`me` for your own). */
export const getLeaveBalance = async (req: Request, res: Response) => {
  try {
    const clock = await orgClock();
    const year = req.query.year ? Number(req.query.year) : clock.year;
    if (!Number.isInteger(year) || year < 2000 || year > clock.year + 1) return res.status(400).json({ message: 'Invalid year' });

    let memberId = req.params.teamMemberId;
    if (memberId === 'me') {
      memberId = (await callerMemberId(req.user)) ?? '';
      if (!memberId) return res.status(404).json({ message: 'You have no team member record yet' });
    }
    if (!isId(memberId)) return res.status(400).json({ message: 'Invalid team member ID' });
    if (!(await canViewMember(req.user, 'leave', memberId))) {
      return res.status(403).json({ message: 'You may only view your own leave balance or your team\'s' });
    }

    const balance = await ensureLeaveBalance(memberId, year);
    if (!balance) return res.json({ teamMember: memberId, year, balances: [], compOffBalance: 0 });
    const policy = await policyForMember(memberId);
    const policyTypes = new Set<string>((policy?.leaveTypes ?? []).map((lt: any) => lt.type));
    const unlimited = new Set<string>((policy?.leaveTypes ?? []).filter((lt: any) => lt.unlimited).map((lt: any) => lt.type));
    const obj = balance.toObject();
    res.json({
      ...obj,
      balances: obj.balances.map((b: any) => ({
        ...b,
        available: availableOf(b),
        unlimited: unlimited.has(b.leaveType),
        // paid / unpaid rows only record days beyond an allowance; they have no allowance of their own.
        isOverflow: !policyTypes.has(b.leaveType) && b.leaveType !== COMP_OFF_LEAVE_TYPE,
      })),
    });
  } catch (error: any) {
    logger.error('Error fetching leave balance', { error: error?.message });
    res.status(500).json({ message: 'Error fetching leave balance' });
  }
};

/** GET /leaves/balances — every visible member's entitlement in one table. Pure read. */
export const getAllLeaveBalances = async (req: Request, res: Response) => {
  try {
    const clock = await orgClock();
    const year = req.query.year ? Number(req.query.year) : clock.year;
    if (!Number.isInteger(year)) return res.status(400).json({ message: 'Invalid year' });

    const scope = await visibleMemberIds(req.user, 'leave');
    const memberFilter: Record<string, any> = { status: 'active' };
    if (scope) memberFilter._id = { $in: scope };

    const [members, balances, policies] = await Promise.all([
      TeamMember.find(memberFilter).select('firstName lastName teamMemberId department').sort({ firstName: 1, lastName: 1 }).lean(),
      LeaveBalance.find({ year, ...(scope ? { teamMember: { $in: scope } } : {}) }).lean(),
      LeavePolicy.find().lean(),
    ]);
    const byMember = new Map(balances.map(b => [String(b.teamMember), b]));
    const defaultPolicy = policies.find((p: any) => p.isDefault);
    const policyFor = (department?: string) => policies.find((p: any) => !p.isDefault && p.department === department) ?? defaultPolicy;
    const limitedTypes = (policy: any) => new Set<string>((policy?.leaveTypes ?? []).filter((lt: any) => !lt.unlimited).map((lt: any) => lt.type));

    const data = members.map((member: any) => {
      const policy = policyFor(member.department);
      const counted = limitedTypes(policy);
      const balance = byMember.get(String(member._id));
      if (!balance) {
        const total = (policy?.leaveTypes ?? []).filter((lt: any) => !lt.unlimited).reduce((s: number, lt: any) => s + (lt.totalDays ?? 0), 0);
        return { teamMember: member, total, used: 0, remaining: total, seeded: false };
      }
      const rows = balance.balances.filter((b: any) => counted.has(b.leaveType));
      const total = rows.reduce((s: number, b: any) => s + (b.total ?? 0) + (b.carriedForward ?? 0) + (b.received ?? 0), 0);
      const used = rows.reduce((s: number, b: any) => s + (b.used ?? 0), 0);
      const remaining = rows.reduce((s: number, b: any) => s + availableOf(b), 0);
      return { teamMember: member, total, used, remaining, seeded: true };
    });
    res.json({ success: true, year, data });
  } catch (error: any) {
    logger.error('Error fetching leave balances', { error: error?.message });
    res.status(500).json({ message: 'Error fetching leave balances' });
  }
};

/** POST /leaves/carry-forward { year } — only a finished year, idempotent. */
export const processYearEndCarryForward = async (req: Request, res: Response) => {
  try {
    const year = Number(req.body?.year);
    const clock = await orgClock();
    if (!Number.isInteger(year) || year < 2000) return res.status(400).json({ message: 'year must be a whole year, e.g. 2025' });
    if (year >= clock.year) return res.status(400).json({ message: `${year} has not finished yet; carry-forward runs on a completed year` });
    const result = await carryForward(year);
    AnalyticsService.notifyChange('hr');
    res.json({ message: `Carried forward ${year} into ${year + 1}`, count: result.processed });
  } catch (error: any) {
    logger.error('Error processing carry-forward', { error: error?.message });
    res.status(500).json({ message: 'Error processing carry-forward' });
  }
};

/** POST /leaves/monthly-accrual — credits the current month; running it again changes nothing. */
export const runMonthlyAccrual = async (_req: Request, res: Response) => {
  try {
    const clock = await orgClock();
    const result = await processMonthlyAccrual(clock.year, clock.month);
    res.json({ message: `Accrual processed through ${clock.year}-${String(clock.month).padStart(2, '0')}`, ...result });
  } catch (error: any) {
    logger.error('Error processing monthly accrual', { error: error?.message });
    res.status(500).json({ message: 'Error processing monthly accrual' });
  }
};

/* ------------------------------------------------------------------ *
 * Cancelling
 * ------------------------------------------------------------------ */

export const cancelLeave = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!isId(id)) return res.status(400).json({ message: 'Invalid leave id' });
    const reason = cleanText(req.body?.cancellationReason ?? req.body?.reason);
    const leave = await Leave.findById(id);
    if (!leave) return res.status(404).json({ message: 'Leave request not found' });
    if (leave.status !== 'pending' && leave.status !== 'approved') {
      return res.status(409).json({ message: `A ${leave.status} leave request cannot be cancelled` });
    }

    const own = await callerMemberId(req.user);
    const isOwner = own === idOf(leave.teamMember);
    const { today } = await orgClock();
    if (isOwner) {
      // Leave that has started has been taken; giving it back is HR's call, not a self-service refund.
      if (leave.status === 'approved' && toDayStart(new Date(leave.startDate)) <= today) {
        return res.status(403).json({ message: 'This leave has already started. Ask HR to cancel or adjust it.' });
      }
    } else {
      const check = await canDecideFor(req.user, { domain: 'leave', approvePermission: ['approve_leave', 'adjust_leave_balance'], subjectMemberId: leave.teamMember });
      if (!check.ok) return res.status(check.status ?? 403).json({ message: check.message ?? 'You can only cancel your own leave requests' });
    }
    if (leave.status === 'approved' && !reason) return res.status(400).json({ message: 'A reason is required to cancel approved leave' });

    const from = leave.status;
    let updated: any = null;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        updated = await transition(Leave, id, from, {
          $set: { status: 'cancelled', cancellationReason: reason || undefined, cancelledBy: req.user._id, cancelledAt: new Date() },
        }, { session });
        if (updated && from === 'approved') await refundLeave(updated, session);
      });
    } finally {
      await session.endSession();
    }
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);

    const range = `${formatDay(updated.startDate)} to ${formatDay(updated.endDate)}`;
    if (isOwner) {
      const users = from === 'approved'
        ? [await (async () => { const m = await TeamMember.findById(updated.teamMember).select('manager').lean<any>(); return m?.manager ? userIdOfMember(m.manager) : null; })()]
        : await stepApproverUsers(updated, updated.currentApprovalLevel ?? 0);
      await tellUsers(users, {
        type: 'LEAVE_REQUEST_PENDING',
        title: 'Leave cancelled',
        message: `${await memberName(updated.teamMember)} cancelled their ${updated.leaveType} leave for ${range}.`,
        category: 'leave',
      });
    } else {
      await tellMember(updated.teamMember, {
        type: 'LEAVE_REJECTED',
        title: 'Your leave was cancelled',
        message: `Your ${updated.leaveType} leave for ${range} was cancelled${reason ? `: ${reason}` : '.'}`,
        category: 'leave',
      });
    }
    await signal('leave:cancelled', { leaveId: id, status: 'cancelled' }, { category: 'leave', memberId: updated.teamMember });
    AnalyticsService.notifyChange('hr');
    await updated.populate('teamMember', 'firstName lastName teamMemberId');
    res.json(updated);
  } catch (error: any) {
    logger.error('Error cancelling leave', { error: error?.message });
    res.status(500).json({ message: 'Error cancelling leave' });
  }
};

/* ------------------------------------------------------------------ *
 * Documents, comments, handover, out-of-office
 * ------------------------------------------------------------------ */

/** The leave, if the caller may see it. `ownerOnly` additionally requires it to be theirs (or an admin). */
async function loadLeaveFor(req: Request, res: Response, options: { ownerOnly?: boolean } = {}) {
  const { id } = req.params;
  if (!isId(id)) { res.status(400).json({ message: 'Invalid leave id' }); return null; }
  const leave = await Leave.findById(id);
  if (!leave) { res.status(404).json({ message: 'Leave not found' }); return null; }
  const own = await callerMemberId(req.user);
  const isOwner = own === idOf(leave.teamMember);
  const admin = isRoot(req.user) || holdsAllPermissions(req.user, ['adjust_leave_balance']);
  if (options.ownerOnly ? !(isOwner || admin) : !(isOwner || (await canViewMember(req.user, 'leave', leave.teamMember)))) {
    res.status(403).json({ message: options.ownerOnly ? 'Only the team member can change this leave' : 'You may not view this leave' });
    return null;
  }
  return { leave, own, isOwner };
}

const bucket = () => new mongoose.mongo.GridFSBucket(mongoose.connection.db as any, { bucketName: DOCUMENT_BUCKET });

export const addLeaveDocument = async (req: Request, res: Response) => {
  try {
    const loaded = await loadLeaveFor(req, res, { ownerOnly: true });
    if (!loaded) return;
    const { leave } = loaded;
    const file = (req as any).file as Express.Multer.File | undefined;
    if (!file) return res.status(400).json({ message: 'Attach a PDF, JPG or PNG file' });
    if ((leave.documents?.length ?? 0) >= 10) return res.status(400).json({ message: 'A leave can carry at most 10 documents' });

    const name = cleanText(req.body?.name, 120) || file.originalname.slice(0, 120);
    const fileId = await new Promise<mongoose.Types.ObjectId>((resolve, reject) => {
      const stream = bucket().openUploadStream(file.originalname, {
        contentType: file.mimetype,
        metadata: { leaveId: String(leave._id), teamMemberId: idOf(leave.teamMember), uploadedBy: String(req.user._id) },
      });
      stream.on('error', reject);
      stream.on('finish', () => resolve(stream.id as mongoose.Types.ObjectId));
      stream.end(file.buffer);
    });

    leave.documents = leave.documents || [];
    leave.documents.push({
      name,
      url: `leaves/${leave._id}/documents/${fileId}`,
      fileId,
      contentType: file.mimetype,
      size: file.size,
      uploadedBy: req.user._id,
      uploadedAt: new Date(),
    } as any);
    await leave.save();
    await signal('leave:updated', { leaveId: String(leave._id), documents: leave.documents.length }, { category: 'leave', memberId: leave.teamMember });
    res.status(201).json(leave);
  } catch (error: any) {
    logger.error('Error adding leave document', { error: error?.message });
    res.status(500).json({ message: 'Error adding document' });
  }
};

export const downloadLeaveDocument = async (req: Request, res: Response) => {
  try {
    const loaded = await loadLeaveFor(req, res);
    if (!loaded) return;
    const doc = loaded.leave.documents?.find(d => d.fileId && String(d.fileId) === req.params.fileId);
    if (!doc) return res.status(404).json({ message: 'Document not found' });
    res.setHeader('Content-Type', doc.contentType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(doc.name)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    bucket().openDownloadStream(doc.fileId as mongoose.Types.ObjectId)
      .on('error', () => { if (!res.headersSent) res.status(404).json({ message: 'Document file is missing' }); else res.end(); })
      .pipe(res);
  } catch (error: any) {
    logger.error('Error downloading leave document', { error: error?.message });
    if (!res.headersSent) res.status(500).json({ message: 'Error downloading document' });
  }
};

export const removeLeaveDocument = async (req: Request, res: Response) => {
  try {
    const loaded = await loadLeaveFor(req, res, { ownerOnly: true });
    if (!loaded) return;
    const { leave } = loaded;
    const index = Number(req.params.docIndex);
    if (!Number.isInteger(index) || index < 0 || index >= (leave.documents?.length ?? 0)) {
      return res.status(404).json({ message: 'Document not found' });
    }
    const [removed] = leave.documents.splice(index, 1);
    await leave.save();
    if (removed?.fileId) {
      await bucket().delete(removed.fileId as mongoose.Types.ObjectId).catch(err => logger.warn(`Leave document file ${removed.fileId} not deleted: ${err?.message}`));
    }
    await signal('leave:updated', { leaveId: String(leave._id), documents: leave.documents.length }, { category: 'leave', memberId: leave.teamMember });
    res.json(leave);
  } catch (error: any) {
    logger.error('Error removing leave document', { error: error?.message });
    res.status(500).json({ message: 'Error removing document' });
  }
};

export const addComment = async (req: Request, res: Response) => {
  try {
    const loaded = await loadLeaveFor(req, res);
    if (!loaded) return;
    const { leave, own } = loaded;
    if (!own) return res.status(403).json({ message: 'No team member record is linked to your account' });
    const text = cleanText(req.body?.text, 1000);
    if (!text) return res.status(400).json({ message: 'Comment text is required' });
    const mentions = (Array.isArray(req.body?.mentions) ? req.body.mentions : []).filter(isId).slice(0, 20);

    leave.comments = leave.comments || [];
    leave.comments.push({ user: own, text, mentions, createdAt: new Date() } as any);
    await leave.save();
    await leave.populate('comments.user comments.mentions', 'firstName lastName');
    const comment = leave.comments[leave.comments.length - 1];

    if (mentions.length) {
      const mentioned = await TeamMember.find({ _id: { $in: mentions } }).select('userId').lean<any[]>();
      await tellUsers(mentioned.map(m => m.userId && String(m.userId)), {
        type: 'LEAVE_COMMENT_MENTION',
        title: 'You were mentioned on a leave request',
        message: text.slice(0, 200),
        category: 'leave',
      });
    }
    await signal('leave:comment', { leaveId: String(leave._id) }, { category: 'leave', memberId: leave.teamMember });
    res.json(comment);
  } catch (error: any) {
    logger.error('Error adding leave comment', { error: error?.message });
    res.status(500).json({ message: 'Error adding comment' });
  }
};

export const addHandoverTask = async (req: Request, res: Response) => {
  try {
    const loaded = await loadLeaveFor(req, res, { ownerOnly: true });
    if (!loaded) return;
    const { leave } = loaded;
    const task = cleanText(req.body?.task, 500);
    const assignedTo = req.body?.assignedTo;
    if (!task) return res.status(400).json({ message: 'Describe the task' });
    if (!isId(assignedTo) || !(await TeamMember.exists({ _id: assignedTo, status: 'active' }))) {
      return res.status(400).json({ message: 'Choose an active team member to hand the task to' });
    }
    leave.handoverTasks = leave.handoverTasks || [];
    leave.handoverTasks.push({ task, assignedTo, status: 'pending', createdAt: new Date() } as any);
    await leave.save();
    await leave.populate('handoverTasks.assignedTo', 'firstName lastName');
    await tellMember(assignedTo, {
      type: 'LEAVE_HANDOVER_ASSIGNED',
      title: 'Handover task assigned to you',
      message: `${await memberName(leave.teamMember)} handed over: ${task.slice(0, 200)}`,
      category: 'leave',
    });
    res.json(leave.handoverTasks[leave.handoverTasks.length - 1]);
  } catch (error: any) {
    logger.error('Error adding handover task', { error: error?.message });
    res.status(500).json({ message: 'Error adding handover task' });
  }
};

export const updateTaskStatus = async (req: Request, res: Response) => {
  try {
    const loaded = await loadLeaveFor(req, res);
    if (!loaded) return;
    const { leave, own, isOwner } = loaded;
    const index = Number(req.params.taskIndex);
    const task = Number.isInteger(index) ? leave.handoverTasks?.[index] : undefined;
    if (!task) return res.status(404).json({ message: 'Task not found' });
    if (!isOwner && idOf(task.assignedTo) !== own) return res.status(403).json({ message: 'Only the owner or the assignee can update this task' });
    const status = req.body?.status;
    if (status !== 'pending' && status !== 'completed') return res.status(400).json({ message: "status must be 'pending' or 'completed'" });
    task.status = status;
    await leave.save();
    await signal('leave:task_updated', { leaveId: String(leave._id), taskIndex: index, status }, { category: 'leave', memberId: leave.teamMember });
    res.json(task);
  } catch (error: any) {
    logger.error('Error updating handover task', { error: error?.message });
    res.status(500).json({ message: 'Error updating task' });
  }
};

export const setOutOfOffice = async (req: Request, res: Response) => {
  try {
    const loaded = await loadLeaveFor(req, res, { ownerOnly: true });
    if (!loaded) return;
    const { leave } = loaded;
    leave.outOfOffice = {
      enabled: req.body?.enabled === true,
      message: cleanText(req.body?.message, 1000),
      autoReply: req.body?.autoReply === true,
    };
    await leave.save();
    res.json(leave.outOfOffice);
  } catch (error: any) {
    logger.error('Error setting out of office', { error: error?.message });
    res.status(500).json({ message: 'Error setting out of office' });
  }
};

/* ------------------------------------------------------------------ *
 * Calendars
 * ------------------------------------------------------------------ */

export const getHolidayCalendar = async (req: Request, res: Response) => {
  try {
    const filter: Record<string, any> = { isActive: { $ne: false } };
    if (req.query.year !== undefined) {
      const year = Number(req.query.year);
      if (!Number.isInteger(year)) return res.status(400).json({ message: 'Invalid year' });
      filter.date = { $gte: new Date(Date.UTC(year, 0, 1)), $lt: new Date(Date.UTC(year + 1, 0, 1)) };
    }
    if (typeof req.query.department === 'string' && req.query.department) {
      filter.$or = [{ departments: req.query.department }, { departments: { $size: 0 } }, { departments: { $exists: false } }];
    }
    res.json(await Holiday.find(filter).sort({ date: 1 }).lean());
  } catch (error: any) {
    logger.error('Error fetching holidays', { error: error?.message });
    res.status(500).json({ message: 'Error fetching holidays' });
  }
};

/**
 * Who is away: the caller's team (their manager, peers and reports) or, for
 * an organisation-wide viewer, everyone. The leave type is shown only for
 * members whose leave the caller may read; for anyone else it is "leave".
 */
export const getTeamCalendar = async (req: Request, res: Response) => {
  try {
    const clock = await orgClock();
    const month = req.query.month !== undefined ? Number(req.query.month) : null;
    const year = req.query.year !== undefined ? Number(req.query.year) : clock.year;
    let from = clock.today;
    let to: Date | null = null;
    if (month !== null) {
      if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year)) return res.status(400).json({ message: 'month (1-12) and year must be valid' });
      from = new Date(Date.UTC(year, month - 1, 1));
      to = new Date(Date.UTC(year, month, 0));
    }

    const scope = await visibleMemberIds(req.user, 'leave');
    let team: string[] | null = scope;
    if (scope) {
      const own = await callerMemberId(req.user);
      const me = own ? await TeamMember.findById(own).select('manager').lean<any>() : null;
      const peers = me?.manager ? await TeamMember.find({ manager: me.manager }).select('_id').lean() : [];
      team = [...new Set([...scope, ...peers.map(p => String(p._id)), ...(me?.manager ? [String(me.manager)] : [])])];
    }

    const filter: Record<string, any> = { status: 'approved', endDate: { $gte: from } };
    if (to) filter.startDate = { $lte: to };
    if (team) filter.teamMember = { $in: team };
    const leaves = await Leave.find(filter)
      .populate('teamMember', 'firstName lastName')
      .select('teamMember startDate endDate leaveType halfDay status')
      .sort({ startDate: 1 })
      .limit(2000)
      .lean<any[]>();

    res.json(leaves.filter(l => l.teamMember).map(l => {
      const visible = !scope || scope.includes(idOf(l.teamMember));
      return {
        _id: l._id,
        teamMember: { _id: l.teamMember._id, name: `${l.teamMember.firstName} ${l.teamMember.lastName}` },
        startDate: l.startDate,
        endDate: l.endDate,
        halfDay: !!l.halfDay,
        status: l.status,
        type: visible ? l.leaveType : 'leave',
      };
    }));
  } catch (error: any) {
    logger.error('Error fetching team calendar', { error: error?.message });
    res.status(500).json({ message: 'Error fetching team calendar' });
  }
};

/** GET /leaves/detect-sandwich — the weekly offs and holidays a range would be charged for. */
export const detectSandwichLeaves = async (req: Request, res: Response) => {
  try {
    let memberId = req.query.teamMemberId ? String(req.query.teamMemberId) : (await callerMemberId(req.user)) ?? '';
    if (memberId === 'me') memberId = (await callerMemberId(req.user)) ?? '';
    if (!isId(memberId)) return res.status(400).json({ message: 'Invalid team member' });
    if (!(await canViewMember(req.user, 'leave', memberId))) return res.status(403).json({ message: 'You may not view this team member\'s leave' });
    const { timeZone } = await orgClock();
    const start = parseDay(req.query.startDate, timeZone);
    const end = parseDay(req.query.endDate, timeZone);
    if (!start || !end) return res.status(400).json({ message: 'startDate and endDate must be valid dates' });
    const leaveType = typeof req.query.leaveType === 'string' && req.query.leaveType ? req.query.leaveType : 'casual';
    const count = await countLeaveDays({ teamMemberId: memberId, start, end, leaveType });
    const byKey = new Map(count.days.map(d => [d.key, d]));
    res.json({
      hasSandwich: count.sandwichDays > 0,
      sandwichDays: count.sandwichDates.map(key => ({ date: key, type: byKey.get(key)?.kind === 'holiday' ? 'holiday' : 'weekend', name: byKey.get(key)?.holidayName })),
      totalLeaveDays: count.workingDays,
      totalSandwichDays: count.sandwichDays,
      totalDaysToBeDeducted: count.totalDays,
      ruleType: count.ruleApplied ?? 'none',
    });
  } catch (error: any) {
    if (error instanceof LeaveCountError) return res.status(400).json({ message: error.message });
    logger.error('Error detecting sandwich leave', { error: error?.message });
    res.status(500).json({ message: 'Error detecting sandwich leaves' });
  }
};

export const getLeaveCalendarView = async (req: Request, res: Response) => {
  try {
    const clock = await orgClock();
    const month = req.query.month !== undefined ? Number(req.query.month) : clock.month;
    const year = req.query.year !== undefined ? Number(req.query.year) : clock.year;
    if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 1970 || year > 2200) {
      return res.status(400).json({ message: 'month (1-12) and year must be valid numbers' });
    }
    const startDate = new Date(Date.UTC(year, month - 1, 1));
    const endDate = new Date(Date.UTC(year, month, 0));
    const scope = await visibleMemberIds(req.user, 'leave');
    const filter: Record<string, any> = { startDate: { $lte: endDate }, endDate: { $gte: startDate } };
    if (req.query.teamMemberId) {
      const requested = String(req.query.teamMemberId);
      if (!isId(requested)) return res.status(400).json({ message: 'Invalid team member' });
      if (scope && !scope.includes(requested)) return res.status(403).json({ message: 'You may not view this team member\'s leave' });
      filter.teamMember = requested;
    } else if (scope) {
      filter.teamMember = { $in: scope };
    }
    const [leaves, holidays] = await Promise.all([
      Leave.find(filter).populate('teamMember', 'firstName lastName').select('teamMember startDate endDate leaveType status halfDay totalDays').lean(),
      Holiday.find({ date: { $gte: startDate, $lte: endDate }, isActive: { $ne: false } }).lean(),
    ]);
    res.json({ leaves, holidays });
  } catch (error: any) {
    logger.error('Error fetching calendar view', { error: error?.message });
    res.status(500).json({ message: 'Error fetching calendar view' });
  }
};

export const getTeamLeaveVisibility = async (req: Request, res: Response) => {
  try {
    const { timeZone } = await orgClock();
    const from = parseDay(req.query.startDate, timeZone);
    const to = parseDay(req.query.endDate, timeZone);
    if (!from || !to) return res.status(400).json({ message: 'startDate and endDate must be valid dates' });
    if (to.getTime() - from.getTime() > 366 * 86_400_000) return res.status(400).json({ message: 'The range can be at most a year' });

    const scope = await visibleMemberIds(req.user, 'leave');
    const filter: Record<string, any> = { status: 'approved', startDate: { $lte: to }, endDate: { $gte: from } };
    if (scope) filter.teamMember = { $in: scope };
    const department = typeof req.query.department === 'string' ? req.query.department : '';
    const leaves = await Leave.find(filter)
      .populate({ path: 'teamMember', select: 'firstName lastName department', match: department ? { department } : {} })
      .select('teamMember startDate endDate leaveType totalDays')
      .lean<any[]>();
    const filtered = leaves.filter(l => l.teamMember);

    const groupedByDate: Record<string, Array<{ teamMember: unknown; leaveType: string }>> = {};
    for (const leave of filtered) {
      const first = new Date(Math.max(new Date(leave.startDate).getTime(), from.getTime()));
      const last = new Date(Math.min(new Date(leave.endDate).getTime(), to.getTime()));
      for (let d = first; d <= last; d = new Date(d.getTime() + 86_400_000)) {
        const key = d.toISOString().slice(0, 10);
        (groupedByDate[key] ??= []).push({ teamMember: leave.teamMember, leaveType: leave.leaveType });
      }
    }
    res.json({ teamLeaves: groupedByDate, totalOnLeave: filtered.length });
  } catch (error: any) {
    logger.error('Error fetching team leave visibility', { error: error?.message });
    res.status(500).json({ message: 'Error fetching team leave visibility' });
  }
};

// The Slack/Teams interactive-button callbacks stay off until they are rebuilt
// on updateLeaveStatus with verified signatures.
export const handleSlackAction = async (_req: Request, res: Response) => {
  res.status(501).json({ message: 'Slack leave actions are not enabled' });
};

export const handleTeamsAction = async (_req: Request, res: Response) => {
  res.status(501).json({ message: 'Teams leave actions are not enabled' });
};
