import { Request, Response } from 'express';
import Transfer from '../models/Transfer';
import { holdsAllPermissions, isRoot, refuseSelfDecision } from '../utils/authorization';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import { recordHRAudit } from '../utils/hrAudit';
import { notifyPeople } from '../services/peopleNotifications';
import { resolveDepartmentInput, resolveLocationInput } from '../services/orgStructureService';
import {
  applyTransfer, locationName, orgToday, readDay, signalLifecycleChange,
} from '../services/lifecycleService';
import {
  DECIDER_SELECT, MEMBER_SELECT, activeMember, fail, isId, ok, reasonFrom, withoutSalary,
} from './lifecycleHelpers';

const SALARY_FIELDS = ['salaryChange'];

const populate = (q: any) =>
  q.populate('teamMember', MEMBER_SELECT).populate('requestedBy', DECIDER_SELECT).populate('approvedBy', DECIDER_SELECT);

const dayLabel = (d: Date) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export const getAllTransfers = async (req: Request, res: Response) => {
  try {
    const filter: Record<string, unknown> = {};
    if (isId(req.query.teamMember)) filter.teamMember = req.query.teamMember;
    if (typeof req.query.status === 'string' && req.query.status) filter.status = req.query.status;
    const rows = await populate(Transfer.find(filter)).sort({ createdAt: -1 }).limit(500).lean();
    ok(res, rows.map((r: any) => withoutSalary(r, req, SALARY_FIELDS)));
  } catch (error) {
    fail(res, error, 'transfer');
  }
};

export const createTransfer = async (req: Request, res: Response) => {
  try {
    const member = await activeMember(req.body?.teamMember);
    if (!member) return res.status(400).json({ message: 'Choose an active team member' });
    const refusal = await refuseSelfDecision(req.user, { teamMemberId: member._id });
    if (refusal) return res.status(403).json({ message: 'You cannot request your own transfer here' });

    const reason = reasonFrom(req.body?.reason);
    if (!reason) return res.status(400).json({ message: 'Give the reason for the transfer (at least 5 characters)' });
    const effectiveDate = await readDay(req.body?.effectiveDate);
    if (!effectiveDate) return res.status(400).json({ message: 'Choose the effective date' });

    const dept = await resolveDepartmentInput(req.body?.toDepartmentId ? { departmentId: req.body.toDepartmentId } : {});
    if (!dept.ok) return res.status(dept.status).json({ message: dept.message });
    const loc = await resolveLocationInput(req.body?.toLocationId ? { locationId: req.body.toLocationId } : {});
    if (!loc.ok) return res.status(loc.status).json({ message: loc.message });
    const toDepartmentId = dept.value?.departmentId ?? null;
    const toLocationId = loc.value?.locationId ?? null;
    if (!toDepartmentId && !toLocationId) {
      return res.status(400).json({ message: 'Choose the department and/or location the team member moves to' });
    }
    if (toDepartmentId && String(toDepartmentId) === String(member.departmentId ?? '') && !toLocationId) {
      return res.status(400).json({ message: 'The team member is already in that department' });
    }

    let salaryChange: number | undefined;
    if (req.body?.salaryChange !== undefined && req.body?.salaryChange !== null && req.body?.salaryChange !== '' && Number(req.body.salaryChange) !== 0) {
      if (!holdsAllPermissions(req.user, ['update_salary'])) {
        return res.status(403).json({ message: 'A salary change needs the update_salary permission' });
      }
      salaryChange = Math.round(Number(req.body.salaryChange) * 100) / 100;
      if (!Number.isFinite(salaryChange)) return res.status(400).json({ message: 'Enter a valid salary change' });
    }

    const transfer = await Transfer.create({
      teamMember: member._id,
      fromDepartment: member.department,
      toDepartment: dept.value?.department ?? undefined,
      toDepartmentId: toDepartmentId ?? undefined,
      fromLocationId: member.locationId ?? undefined,
      fromLocation: await locationName(member.locationId),
      toLocationId: toLocationId ?? undefined,
      toLocation: await locationName(toLocationId),
      effectiveDate,
      reason,
      salaryChange,
      status: 'pending',
      requestedBy: (req.user as any)?._id,
    });
    await recordHRAudit(req, {
      action: 'transfer_requested',
      entityType: 'transfer',
      entityId: transfer._id,
      changes: { teamMember: String(member._id), department: !!toDepartmentId, location: !!toLocationId, salaryChange: salaryChange !== undefined },
    });
    await notifyPeople({
      type: 'HR_LIFECYCLE',
      title: 'Transfer awaiting approval',
      message: 'A transfer request needs a decision.',
      permissions: ['approve_transfer'],
      exclude: [(req.user as any)?._id, member.userId],
    });
    await signalLifecycleChange('transfer', transfer._id, member._id);
    ok(res, withoutSalary(await populate(Transfer.findById(transfer._id)).lean(), req, SALARY_FIELDS), 201);
  } catch (error) {
    fail(res, error, 'transfer');
  }
};

async function loadForDecision(req: Request, res: Response) {
  if (!isId(req.params.id)) {
    res.status(400).json({ message: 'Invalid transfer id' });
    return null;
  }
  const transfer = await Transfer.findById(req.params.id).lean();
  if (!transfer) {
    res.status(404).json({ message: 'Transfer not found' });
    return null;
  }
  const refusal = await refuseSelfDecision(req.user, { teamMemberId: transfer.teamMember });
  if (refusal) {
    res.status(403).json({ message: 'You cannot decide your own transfer' });
    return null;
  }
  return transfer;
}

export const approveTransfer = async (req: Request, res: Response) => {
  try {
    const transfer = await loadForDecision(req, res);
    if (!transfer) return;
    if (!isRoot(req.user as any) && String(transfer.requestedBy) === String((req.user as any)?._id)) {
      return res.status(403).json({ message: 'A transfer must be approved by someone other than the person who requested it' });
    }
    if (typeof transfer.salaryChange === 'number' && transfer.salaryChange !== 0 && !holdsAllPermissions(req.user, ['update_salary'])) {
      return res.status(403).json({ message: 'This transfer changes salary; approving it needs the update_salary permission' });
    }
    const updated = await transition(Transfer, transfer._id, 'pending', {
      $set: { status: 'approved', approvedBy: (req.user as any)?._id, decidedAt: new Date() },
    });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);
    await recordHRAudit(req, { action: 'transfer_approved', entityType: 'transfer', entityId: transfer._id });

    if (new Date(transfer.effectiveDate) <= (await orgToday())) {
      await applyTransfer(transfer._id, req);
    } else {
      await notifyPeople({
        type: 'HR_LIFECYCLE',
        title: 'Transfer approved',
        message: `Your transfer has been approved and takes effect on ${dayLabel(transfer.effectiveDate)}.`,
        teamMembers: [transfer.teamMember],
      });
      await signalLifecycleChange('transfer', transfer._id, transfer.teamMember);
    }
    ok(res, withoutSalary(await populate(Transfer.findById(transfer._id)).lean(), req, SALARY_FIELDS));
  } catch (error) {
    fail(res, error, 'transfer');
  }
};

export const rejectTransfer = async (req: Request, res: Response) => {
  try {
    const transfer = await loadForDecision(req, res);
    if (!transfer) return;
    const reason = reasonFrom(req.body?.reason ?? req.body?.rejectionReason);
    if (!reason) return res.status(400).json({ message: 'Give the reason for rejecting (at least 5 characters)' });
    const updated = await transition(Transfer, transfer._id, 'pending', {
      $set: { status: 'rejected', rejectionReason: reason, approvedBy: (req.user as any)?._id, decidedAt: new Date() },
    });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);
    await recordHRAudit(req, { action: 'transfer_rejected', entityType: 'transfer', entityId: transfer._id });
    await notifyPeople({
      type: 'HR_LIFECYCLE',
      title: 'Transfer request rejected',
      message: `The transfer you requested was rejected: ${reason}`,
      users: [transfer.requestedBy],
    });
    await signalLifecycleChange('transfer', transfer._id, transfer.teamMember);
    ok(res, withoutSalary(await populate(Transfer.findById(transfer._id)).lean(), req, SALARY_FIELDS));
  } catch (error) {
    fail(res, error, 'transfer');
  }
};

/** Apply an approved transfer now (on or after its effective date). */
export const completeTransfer = async (req: Request, res: Response) => {
  try {
    const transfer = await loadForDecision(req, res);
    if (!transfer) return;
    if (transfer.status !== 'approved') return res.status(409).json(TRANSITION_CONFLICT);
    if (new Date(transfer.effectiveDate) > (await orgToday())) {
      return res.status(409).json({ message: `This transfer takes effect on ${dayLabel(transfer.effectiveDate)}` });
    }
    if (!(await applyTransfer(transfer._id, req))) return res.status(409).json(TRANSITION_CONFLICT);
    ok(res, withoutSalary(await populate(Transfer.findById(transfer._id)).lean(), req, SALARY_FIELDS));
  } catch (error) {
    fail(res, error, 'transfer');
  }
};

export const cancelTransfer = async (req: Request, res: Response) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: 'Invalid transfer id' });
    const transfer = await Transfer.findById(req.params.id).lean();
    if (!transfer) return res.status(404).json({ message: 'Transfer not found' });
    const isRequester = String(transfer.requestedBy) === String((req.user as any)?._id);
    if (!isRequester && !holdsAllPermissions(req.user, ['approve_transfer'])) {
      return res.status(403).json({ message: 'Only the requester or an approver can cancel this transfer' });
    }
    const updated = await transition(Transfer, transfer._id, ['pending', 'approved'], { $set: { status: 'cancelled', decidedAt: new Date() } });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);
    await recordHRAudit(req, { action: 'transfer_cancelled', entityType: 'transfer', entityId: transfer._id });
    await signalLifecycleChange('transfer', transfer._id, transfer.teamMember);
    ok(res, withoutSalary(await populate(Transfer.findById(transfer._id)).lean(), req, SALARY_FIELDS));
  } catch (error) {
    fail(res, error, 'transfer');
  }
};

/** PUT /:id/status — kept for older clients, dispatched by status. */
export const updateTransferStatus = (req: Request, res: Response) => {
  switch (req.body?.status) {
    case 'approved': return approveTransfer(req, res);
    case 'rejected': return rejectTransfer(req, res);
    case 'completed': return completeTransfer(req, res);
    case 'cancelled': return cancelTransfer(req, res);
    default: return res.status(400).json({ message: 'Status must be approved, rejected, completed or cancelled' });
  }
};
