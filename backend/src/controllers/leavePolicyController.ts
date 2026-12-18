import { Request, Response } from 'express';
import LeavePolicy, { ILeavePolicy } from '../models/LeavePolicy';
import { parseDate } from '../utils/parseDate';
import { logger } from '../utils/logger';
import { LEAVE_APPROVAL_ROLES, isLeaveApprovalRole, LEAVE_CATEGORY_DEFAULTS } from '../constants/leaveCategories';
import { backdateAllowanceDays, earliestStartDateFor, noticeRequiredDays } from '../constants/leaveWindows';
import { pickFields } from '../utils/pickFields';
import { orgClock } from '../services/orgClock';
import { COMP_OFF_LEAVE_TYPE } from '../services/leaveBalanceService';
import { findLinkedTeamMemberId } from '../utils/teamMemberResolver';
import TeamMember from '../models/TeamMember';

const POLICY_FIELDS = ['department', 'leaveTypes', 'approvalLevels', 'annualLeavePool', 'isDefault', 'validFrom', 'validTo'] as const;


/**
 * Approval steps must name a role the system recognises. A free-text role
 * creates a step nobody can ever satisfy, which blocks every request under that
 * policy with no way to see why.
 */
function validateApprovalLevels(levels: unknown): string | null {
  if (levels === undefined) return null;
  if (!Array.isArray(levels)) return 'approvalLevels must be a list';
  for (const level of levels) {
    if (level?.role !== undefined && !isLeaveApprovalRole(level.role)) {
      return `Approval role "${level.role}" is not one of: `
        + LEAVE_APPROVAL_ROLES.map(r => r.value).join(', ');
    }
  }
  return null;
}

/**
 * A pool can only share categories the policy actually has, and only ones with
 * an allowance to share.
 *
 * Pooling an unlimited category would be a contradiction: it has no ceiling to
 * contribute, and counting its usage against the shared twelve days would make
 * emergency leave eat the ordinary allowance — the trap the unlimited flag
 * exists to prevent.
 */
function validateAnnualLeavePool(pool: unknown, leaveTypes: unknown): string | null {
  if (pool === undefined || pool === null) return null;
  const config = pool as { enabled?: boolean; totalDays?: number; categories?: unknown };
  if (!config.enabled) return null;

  if (typeof config.totalDays !== 'number' || !Number.isFinite(config.totalDays) || config.totalDays < 0) {
    return 'The shared allowance needs a total of zero or more days';
  }
  if (!Array.isArray(config.categories) || config.categories.length === 0) {
    return 'A shared allowance needs at least one category to apply to';
  }
  const overflow = (config as { overflowLeaveType?: unknown }).overflowLeaveType;
  if (overflow !== undefined && overflow !== 'paid' && overflow !== 'unpaid') {
    return 'Leave beyond the allowance must be treated as paid or unpaid';
  }
  if (!Array.isArray(leaveTypes)) return null;

  for (const category of config.categories) {
    const match = (leaveTypes as any[]).find(lt => lt?.type === category);
    if (!match) return `The policy has no "${category}" category to pool`;
    if (match.unlimited) return `"${category}" is unlimited and cannot draw from a shared allowance`;
  }
  return null;
}

export const createLeavePolicy = async (req: Request, res: Response) => {
  try {
    const roleError = validateApprovalLevels(req.body?.approvalLevels);
    if (roleError) return res.status(400).json({ message: roleError });

    const poolError = validateAnnualLeavePool(req.body?.annualLeavePool, req.body?.leaveTypes);
    if (poolError) return res.status(400).json({ message: poolError });

    const policy = new LeavePolicy(pickFields(req.body, POLICY_FIELDS));
    await policy.save();
    res.status(201).json(policy);
  } catch (error: any) {
    console.error('[createLeavePolicy] Error:', error);
    console.error('[createLeavePolicy] Error message:', error.message);
    console.error('[createLeavePolicy] Error stack:', error.stack);
    res.status(400).json({ 
      message: 'Error creating leave policy', 
      error: error.message || error,
      details: error.errors ? Object.keys(error.errors).map(k => ({ field: k, message: error.errors[k].message })) : undefined
    });
  }
};

export const getAllLeavePolicies = async (req: Request, res: Response) => {
  try {
    const policies = await LeavePolicy.find();
    res.json(policies);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching leave policies', error });
  }
};

export const updateLeavePolicy = async (req: Request, res: Response) => {
  try {
    const existing = await LeavePolicy.findById(req.params.id).select('validFrom validTo leaveTypes').lean();
    if (!existing) return res.status(404).json({ message: 'Policy not found' });

    // Checked against whatever the categories will be after this update, which
    // is the incoming list when one was sent and the stored one otherwise.
    if (req.body?.annualLeavePool !== undefined) {
      const poolError = validateAnnualLeavePool(
        req.body.annualLeavePool,
        req.body.leaveTypes ?? existing.leaveTypes,
      );
      if (poolError) return res.status(400).json({ message: poolError });
    }

    // The validity window is only ever changed on purpose.
    //
    // This used to spread req.body straight into the update, so any form that
    // did not round-trip validFrom/validTo silently wiped them — which is why
    // policy dates appeared to move on their own. An omitted date now keeps
    // whatever the policy already had.
    const payload: any = pickFields(req.body, POLICY_FIELDS);
    if (!('validFrom' in req.body)) delete payload.validFrom;
    if (!('validTo' in req.body)) delete payload.validTo;

    const from = payload.validFrom !== undefined ? parseDate(payload.validFrom) : existing.validFrom ?? null;
    const to = payload.validTo !== undefined ? parseDate(payload.validTo) : existing.validTo ?? null;
    if (payload.validFrom !== undefined && payload.validFrom !== null && !from) {
      return res.status(400).json({ message: 'validFrom must be a valid date' });
    }
    if (payload.validTo !== undefined && payload.validTo !== null && !to) {
      return res.status(400).json({ message: 'validTo must be a valid date' });
    }
    if (from && to && to < from) {
      return res.status(400).json({ message: 'validTo cannot be before validFrom' });
    }

    const roleError = validateApprovalLevels(payload.approvalLevels);
    if (roleError) return res.status(400).json({ message: roleError });

    const policy = await LeavePolicy.findByIdAndUpdate(req.params.id, payload, { new: true, runValidators: true });
    if (!policy) return res.status(404).json({ message: 'Policy not found' });
    res.json(policy);
  } catch (error: any) {
    logger.error('Error updating leave policy', { error: error?.message });
    res.status(400).json({ 
      message: 'Error updating leave policy', 
      error: error.message || error,
      details: error.errors ? Object.keys(error.errors).map(k => ({ field: k, message: error.errors[k].message })) : undefined
    });
  }
};

export const deleteLeavePolicy = async (req: Request, res: Response) => {
  try {
    const policy = await LeavePolicy.findByIdAndDelete(req.params.id);
    if (!policy) return res.status(404).json({ message: 'Policy not found' });
    res.json({ message: 'Policy deleted successfully' });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting leave policy', error });
  }
};

export const cloneLeavePolicy = async (req: Request, res: Response) => {
  try {
    const source = await LeavePolicy.findById(req.params.id);
    if (!source) return res.status(404).json({ message: 'Policy not found' });
    const { department } = req.body;
    if (!department) return res.status(400).json({ message: 'Department name is required' });
    const clone = new LeavePolicy({
      department,
      isDefault: false,
      leaveTypes: source.leaveTypes.map(({ type, totalDays, carryForwardLimit, encashmentAllowed, maxEncashmentDays, requiresApproval, maxConsecutiveDays, documentRequired, priorityLevel }) => ({ type, totalDays, carryForwardLimit, encashmentAllowed, maxEncashmentDays, requiresApproval, maxConsecutiveDays, documentRequired, priorityLevel })),
    });
    await clone.save();
    res.status(201).json(clone);
  } catch (error) {
    res.status(400).json({ message: 'Error cloning leave policy', error });
  }
};

export const getLeaveTypes = async (req: Request, res: Response) => {
  try {
    // The caller's own department unless one is asked for: a member applying for
    // leave must see their department's categories, not the default policy's.
    let department = typeof req.query.department === 'string' ? req.query.department : undefined;
    if (!department) {
      const own = await findLinkedTeamMemberId(req.user as any).catch(() => null);
      if (own) department = (await TeamMember.findById(own).select('department').lean<{ department?: string }>())?.department;
    }
    let policy = department ? await LeavePolicy.findOne({ department }) : null;
    if (!policy) policy = await LeavePolicy.findOne({ isDefault: true });
    if (!policy) {
      const policies = await LeavePolicy.find();
      if (policies.length > 0) policy = policies[0];
    }
    if (!policy) return res.json([]);
    // Each type carries the dating rule that applies to it, so the date picker's
    // `min` is the same rule the server enforces rather than a second copy of the
    // arithmetic that can drift from it.
    const { today } = await orgClock();
    const types: any[] = policy.leaveTypes.map((lt: any) => (typeof lt.toObject === 'function' ? lt.toObject() : lt));
    // Comp-off is spent like any other category but is earned, not granted by
    // the policy, so it is offered whether or not the policy lists it.
    if (!types.some(t => t.type === COMP_OFF_LEAVE_TYPE)) {
      types.push({ type: COMP_OFF_LEAVE_TYPE, displayName: 'Comp-off', totalDays: 0, requiresApproval: true, carryForwardLimit: 0, encashmentAllowed: false, maxEncashmentDays: 0 });
    }
    res.json(types.map((lt: any) => ({
      ...lt,
      earliestStartDate: earliestStartDateFor(lt.type, today),
      noticeDays: noticeRequiredDays(lt.type),
      backdateDays: backdateAllowanceDays(lt.type),
    })));
  } catch (error) {
    res.status(500).json({ message: 'Error fetching leave types', error });
  }
};

/**
 * The menu a policy form works from: every leave category it can include, with
 * the defaults each starts at, and the approval roles a step may name.
 *
 * Served rather than duplicated in the client so the two cannot drift — the
 * client renders whatever the server will accept.
 */
export const getLeavePolicyOptions = async (_req: Request, res: Response) => {
  res.json({
    success: true,
    data: {
      categories: LEAVE_CATEGORY_DEFAULTS,
      approvalRoles: LEAVE_APPROVAL_ROLES,
    },
  });
};
