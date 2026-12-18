import { Request, Response } from 'express';
import mongoose from 'mongoose';
import WFHRequest from '../models/WFHRequest';
import WFHPolicy from '../models/WFHPolicy';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import { isRoot, holdsAllPermissions } from '../utils/authorization';
import { resolveOrLinkTeamMember, TeamMemberLinkError } from '../utils/teamMemberResolver';
import { logger } from '../utils/logger';
import { orgClock } from '../services/orgClock';
import { assessWFH, policyForMember, WFHRequestError } from '../services/wfhService';
import { approverUserIds, callerMemberId, canDecideFor, decidableMemberIds, visibleMemberIds } from '../services/timeAccessService';
import { formatDay, memberName, signal, tellMember, tellUsers, userIdOfMember } from '../services/timeNotifications';
import TeamMember from '../models/TeamMember';

const APPROVE = 'approve_attendance' as const;
const isId = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);

function parseDay(input: unknown): Date | null {
  if (typeof input !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input)) return null;
  const [y, m, d] = input.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d));
  return day.toISOString().slice(0, 10) === input ? day : null;
}

const fail = (res: Response, error: any, fallback: string) => {
  if (error instanceof WFHRequestError || error instanceof TeamMemberLinkError) {
    return res.status((error as any).statusCode ?? 400).json({ message: error.message });
  }
  logger.error(fallback, { error: error?.message });
  return res.status(500).json({ message: fallback });
};

/** GET /wfh/eligibility?startDate&endDate — what a request would count, without filing it. */
export const checkEligibility = async (req: Request, res: Response) => {
  try {
    const own = String(await resolveOrLinkTeamMember(req.user as any));
    const start = parseDay(req.query.startDate);
    const end = parseDay(req.query.endDate ?? req.query.startDate);
    if (!start || !end) return res.status(400).json({ message: 'startDate and endDate must be YYYY-MM-DD' });
    try {
      const a = await assessWFH(own, start, end);
      res.json({ eligible: true, workingDays: a.workingDates.length, workingDates: a.workingDates, requiresApproval: a.policy.requiresApproval !== false });
    } catch (error) {
      if (error instanceof WFHRequestError) return res.json({ eligible: false, reason: error.message });
      throw error;
    }
  } catch (error: any) {
    fail(res, error, 'Error checking work-from-home eligibility');
  }
};

export const createWFHRequest = async (req: Request, res: Response) => {
  try {
    const own = String(await resolveOrLinkTeamMember(req.user as any));
    const start = parseDay(req.body?.startDate);
    const end = parseDay(req.body?.endDate ?? req.body?.startDate);
    if (!start || !end) return res.status(400).json({ message: 'startDate and endDate must be YYYY-MM-DD' });
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 1000) : '';
    if (!reason) return res.status(400).json({ message: 'A reason is required' });
    const workPlan = typeof req.body?.workPlan === 'string' ? req.body.workPlan.trim().slice(0, 2000) : undefined;

    const a = await assessWFH(own, start, end);
    const member = await TeamMember.findById(own).select('manager').lean<{ manager?: unknown }>();
    const needsApproval = a.policy.requiresApproval !== false;
    const request = await WFHRequest.create({
      teamMember: own,
      startDate: start,
      endDate: end,
      totalDays: a.workingDates.length,
      workingDates: a.workingDates,
      reason,
      workPlan,
      status: needsApproval ? 'pending' : 'approved',
      approvalWorkflow: needsApproval ? [{ level: 1, approver: member?.manager, status: 'pending' }] : [],
    });

    if (needsApproval) {
      const approvers = member?.manager
        ? [await userIdOfMember(member.manager)]
        : await approverUserIds(own, 'attendance', APPROVE, { orgWideOnly: true });
      await tellUsers(approvers, {
        type: 'LEAVE_REQUEST_PENDING',
        title: 'Work-from-home request awaiting your approval',
        message: `${await memberName(own)} asked to work from home on ${a.workingDates.length} day(s) from ${formatDay(start)} to ${formatDay(end)}.`,
        category: 'attendance',
      });
    }
    await signal('wfh:created', { requestId: String(request._id), status: request.status }, { category: 'attendance', memberId: own });
    res.status(201).json(request);
  } catch (error: any) {
    fail(res, error, 'Error creating work-from-home request');
  }
};

export const listWFHRequests = async (req: Request, res: Response) => {
  try {
    const scope = req.query.scope === 'team' ? 'team' : req.query.scope === 'all' ? 'all' : 'mine';
    const filter: Record<string, any> = {};
    if (scope === 'mine') {
      const own = await callerMemberId(req.user);
      if (!own) return res.json([]);
      filter.teamMember = own;
    } else {
      const ids = scope === 'team' ? await decidableMemberIds(req.user, 'attendance', APPROVE) : await visibleMemberIds(req.user, 'attendance');
      if (ids) {
        const own = await callerMemberId(req.user);
        const others = ids.filter(id => scope !== 'team' || id !== own);
        if (others.length === 0) return res.json([]);
        filter.teamMember = { $in: others };
      }
    }
    if (['pending', 'approved', 'rejected', 'cancelled'].includes(String(req.query.status))) filter.status = String(req.query.status);
    const requests = await WFHRequest.find(filter)
      .populate('teamMember', 'firstName lastName teamMemberId department')
      .populate('approvalWorkflow.approver', 'firstName lastName')
      .sort({ startDate: -1 })
      .limit(500);
    res.json(requests);
  } catch (error: any) {
    fail(res, error, 'Error fetching work-from-home requests');
  }
};

export const decideWFHRequest = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const decision = req.body?.decision;
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 1000) : '';
    if (!isId(id)) return res.status(400).json({ message: 'Invalid request id' });
    if (decision !== 'approved' && decision !== 'rejected') return res.status(400).json({ message: "decision must be 'approved' or 'rejected'" });
    if (decision === 'rejected' && !note) return res.status(400).json({ message: 'A reason is required to reject a request' });

    const existing = await WFHRequest.findById(id).select('teamMember approvalWorkflow').lean<any>();
    if (!existing) return res.status(404).json({ message: 'Request not found' });
    const step = existing.approvalWorkflow?.[0];
    const check = await canDecideFor(req.user, {
      domain: 'attendance',
      approvePermission: APPROVE,
      subjectMemberId: existing.teamMember,
      designatedApprovers: step?.approver ? [step.approver] : [],
    });
    if (!check.ok) return res.status(check.status ?? 403).json({ message: check.message });

    const updated: any = await transition(WFHRequest, id, 'pending', {
      $set: {
        status: decision,
        ...(decision === 'rejected' ? { rejectionReason: note } : {}),
        'approvalWorkflow.0.status': decision,
        'approvalWorkflow.0.comments': note || undefined,
        'approvalWorkflow.0.actionDate': new Date(),
        'approvalWorkflow.0.decidedBy': req.user._id,
      },
    });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);

    await tellMember(updated.teamMember, {
      type: decision === 'approved' ? 'LEAVE_APPROVED' : 'LEAVE_REJECTED',
      title: decision === 'approved' ? 'Work from home approved' : 'Work from home rejected',
      message: `Your work-from-home request for ${formatDay(updated.startDate)} to ${formatDay(updated.endDate)} was ${decision === 'approved' ? 'approved.' : `rejected: ${note}`}`,
      category: 'attendance',
    });
    await signal('wfh:updated', { requestId: id, status: decision }, { category: 'attendance', memberId: updated.teamMember, users: [String(req.user._id)] });
    res.json(updated);
  } catch (error: any) {
    fail(res, error, 'Error deciding work-from-home request');
  }
};

export const cancelWFHRequest = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!isId(id)) return res.status(400).json({ message: 'Invalid request id' });
    const existing = await WFHRequest.findById(id).select('teamMember status startDate').lean<any>();
    if (!existing) return res.status(404).json({ message: 'Request not found' });
    if (String(existing.teamMember) !== (await callerMemberId(req.user))) return res.status(403).json({ message: 'You can only cancel your own request' });
    const { today } = await orgClock();
    if (existing.status === 'approved' && new Date(existing.startDate) <= today) {
      return res.status(409).json({ message: 'This work-from-home period has already started' });
    }
    const updated = await transition(WFHRequest, id, ['pending', 'approved'], { $set: { status: 'cancelled', cancelledAt: new Date() } });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);
    await signal('wfh:updated', { requestId: id, status: 'cancelled' }, { category: 'attendance', memberId: existing.teamMember });
    res.json(updated);
  } catch (error: any) {
    fail(res, error, 'Error cancelling work-from-home request');
  }
};

/* ------------------------------------------------------------------ *
 * Policies
 * ------------------------------------------------------------------ */

function readPolicy(body: any, partial: boolean): { data: Record<string, any> } | { error: string } {
  const data: Record<string, any> = {};
  if (!partial || body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim()) return { error: 'A name is required' };
    data.name = body.name.trim().slice(0, 120);
  }
  for (const field of ['maxWFHDaysPerWeek', 'maxWFHDaysPerMonth', 'advanceNoticeDays'] as const) {
    if (body[field] !== undefined) {
      const n = Number(body[field]);
      if (!Number.isInteger(n) || n < 0 || n > 31) return { error: `${field} must be a whole number between 0 and 31` };
      data[field] = n;
    }
  }
  if (body.mandatoryOfficeDays !== undefined) {
    if (!Array.isArray(body.mandatoryOfficeDays) || body.mandatoryOfficeDays.some((d: unknown) => !Number.isInteger(d) || (d as number) < 0 || (d as number) > 6)) {
      return { error: 'mandatoryOfficeDays must be weekday numbers 0-6' };
    }
    data.mandatoryOfficeDays = [...new Set(body.mandatoryOfficeDays)];
  }
  if (body.department !== undefined) data.department = typeof body.department === 'string' && body.department.trim() ? body.department.trim() : undefined;
  for (const flag of ['requiresApproval', 'isDefault', 'isActive', 'allowRecurring'] as const) {
    if (body[flag] !== undefined) data[flag] = body[flag] === true;
  }
  if (body.eligibilityCriteria !== undefined) {
    const c = body.eligibilityCriteria ?? {};
    data.eligibilityCriteria = {
      minTenureMonths: Number.isInteger(c.minTenureMonths) && c.minTenureMonths >= 0 ? c.minTenureMonths : undefined,
      allowedDesignations: Array.isArray(c.allowedDesignations) ? c.allowedDesignations.filter((d: unknown) => typeof d === 'string').slice(0, 50) : [],
    };
  }
  return { data };
}

export const getWFHPolicies = async (req: Request, res: Response) => {
  try {
    if (isRoot(req.user) || holdsAllPermissions(req.user, ['update_leave_policy'])) {
      return res.json(await WFHPolicy.find().sort({ isDefault: -1, name: 1 }));
    }
    const own = await callerMemberId(req.user);
    const policy = own ? await policyForMember(own) : null;
    res.json(policy ? [policy] : []);
  } catch (error: any) {
    fail(res, error, 'Error fetching work-from-home policies');
  }
};

export const createWFHPolicy = async (req: Request, res: Response) => {
  try {
    const parsed = readPolicy(req.body ?? {}, false);
    if ('error' in parsed) return res.status(400).json({ message: parsed.error });
    if (parsed.data.isDefault) await WFHPolicy.updateMany({ isDefault: true }, { $set: { isDefault: false } });
    res.status(201).json(await WFHPolicy.create(parsed.data));
  } catch (error: any) {
    fail(res, error, 'Error creating work-from-home policy');
  }
};

export const updateWFHPolicy = async (req: Request, res: Response) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: 'Invalid policy id' });
    const parsed = readPolicy(req.body ?? {}, true);
    if ('error' in parsed) return res.status(400).json({ message: parsed.error });
    if (parsed.data.isDefault) await WFHPolicy.updateMany({ isDefault: true, _id: { $ne: req.params.id } }, { $set: { isDefault: false } });
    const policy = await WFHPolicy.findByIdAndUpdate(req.params.id, { $set: parsed.data }, { new: true, runValidators: true });
    if (!policy) return res.status(404).json({ message: 'Policy not found' });
    res.json(policy);
  } catch (error: any) {
    fail(res, error, 'Error updating work-from-home policy');
  }
};
