import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Contract, { CONTRACT_STATUSES, CONTRACT_TYPES } from '../models/Contract';
import TeamMember from '../models/TeamMember';
import { pickFields } from '../utils/pickFields';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import { notify } from '../utils/realtime';
import { logger } from '../utils/logger';
import { expiryWindow, orgToday, parseWithinDays } from '../services/crmExpiryService';

const userOf = (req: Request): any => (req as any).user;
const MEMBER_FIELDS = 'firstName lastName teamMemberId department position';

const parseDate = (value: unknown): Date | null => {
  if (value === undefined || value === null || value === '') return null;
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
};

const parseAmount = (value: unknown): number | null => {
  if (value === undefined || value === null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
};

const announce = (contract: { _id?: unknown; status: string }) =>
  notify('contract:updated', { _id: String(contract._id), status: contract.status }, { permissions: ['view_salaries'] });

export const getAllContracts = async (req: Request, res: Response) => {
  try {
    const { status, teamMember, contractType, expiringWithinDays } = req.query;
    const filter: Record<string, any> = {};
    if (typeof status === 'string' && status) {
      if (!(CONTRACT_STATUSES as readonly string[]).includes(status)) return res.status(400).json({ message: 'Invalid status' });
      filter.status = status;
    }
    if (typeof teamMember === 'string' && teamMember) {
      if (!mongoose.Types.ObjectId.isValid(teamMember)) return res.status(400).json({ message: 'Invalid team member id' });
      filter.teamMember = teamMember;
    }
    if (typeof contractType === 'string' && contractType) {
      if (!(CONTRACT_TYPES as readonly string[]).includes(contractType)) return res.status(400).json({ message: 'Invalid contract type' });
      filter.contractType = contractType;
    }
    let sort: Record<string, 1 | -1> = { startDate: -1 };
    if (expiringWithinDays !== undefined && expiringWithinDays !== '') {
      const days = parseWithinDays(expiringWithinDays);
      if (days === null) return res.status(400).json({ message: 'expiringWithinDays must be a whole number from 1 to 365' });
      const { from, to } = await expiryWindow(days);
      filter.endDate = { $gte: from, $lte: to };
      if (!filter.status) filter.status = { $in: ['active', 'renewed'] };
      sort = { endDate: 1 };
    }

    const contracts = await Contract.find(filter)
      .populate('teamMember', MEMBER_FIELDS)
      .populate('renewalHistory.renewedBy', 'name')
      .populate('terminatedBy', 'name')
      .sort(sort)
      .limit(1000)
      .lean();
    res.json(contracts);
  } catch (error) {
    logger.error('Error fetching contracts', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error fetching contracts' });
  }
};

export const getContractById = async (req: Request, res: Response) => {
  try {
    const contract = await Contract.findById(req.params.id)
      .populate('teamMember', MEMBER_FIELDS)
      .populate('renewalHistory.renewedBy', 'name')
      .populate('terminatedBy', 'name');
    if (!contract) return res.status(404).json({ message: 'Contract not found' });
    res.json(contract);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching contract' });
  }
};

/** Active team members for the contract form's picker. */
export const getContractTeamMemberOptions = async (_req: Request, res: Response) => {
  try {
    const members = await TeamMember.find({ status: 'active' })
      .select('_id firstName lastName teamMemberId position')
      .sort({ firstName: 1, lastName: 1 })
      .lean();
    res.json(members.map((m) => ({
      _id: m._id,
      name: `${m.firstName} ${m.lastName}`.trim(),
      teamMemberId: m.teamMemberId,
      position: m.position,
    })));
  } catch (error) {
    res.status(500).json({ message: 'Error loading team members' });
  }
};

export const createContract = async (req: Request, res: Response) => {
  try {
    const body = pickFields(req.body, ['teamMember', 'contractType', 'startDate', 'endDate', 'salary', 'terms']);

    if (typeof body.teamMember !== 'string' || !mongoose.Types.ObjectId.isValid(body.teamMember)) {
      return res.status(400).json({ message: 'Choose a team member' });
    }
    if (!(await TeamMember.exists({ _id: body.teamMember }))) {
      return res.status(400).json({ message: 'That team member does not exist' });
    }
    if (!(CONTRACT_TYPES as readonly string[]).includes(body.contractType)) {
      return res.status(400).json({ message: 'Choose a contract type' });
    }
    const startDate = parseDate(body.startDate);
    if (!startDate) return res.status(400).json({ message: 'A valid start date is required' });
    const endDate = parseDate(body.endDate);
    if (body.endDate && !endDate) return res.status(400).json({ message: 'End date is not a valid date' });
    if (endDate && endDate < startDate) return res.status(400).json({ message: 'End date must not be before the start date' });
    const salary = parseAmount(body.salary);
    if (salary === null || salary < 0) return res.status(400).json({ message: 'Salary must be a number of at least 0' });

    const today = await orgToday();
    const contract = await Contract.create({
      teamMember: body.teamMember,
      contractType: body.contractType,
      startDate,
      endDate: endDate ?? undefined,
      salary,
      terms: typeof body.terms === 'string' ? body.terms.trim() : undefined,
      // A contract recorded after it ended is history, not a live contract.
      status: endDate && endDate < today ? 'expired' : 'active',
      createdBy: userOf(req)._id,
    });
    await contract.populate('teamMember', MEMBER_FIELDS);
    announce(contract);
    res.status(201).json(contract);
  } catch (error: any) {
    if (error?.name === 'ValidationError') return res.status(400).json({ message: error.message });
    logger.error('Error creating contract', { error: error?.message });
    res.status(500).json({ message: 'Error creating contract' });
  }
};

/**
 * Extend a contract to a new end date, optionally changing the monthly
 * salary. Atomic against a concurrent renewal or termination: the update only
 * applies if the record is unchanged since it was read.
 */
export const renewContract = async (req: Request, res: Response) => {
  try {
    const newEndDate = parseDate(req.body?.newEndDate);
    if (!newEndDate) return res.status(400).json({ message: 'A valid new end date is required' });
    const rawChange = req.body?.salaryChange;
    const salaryChange = rawChange === undefined || rawChange === null || rawChange === '' ? 0 : parseAmount(rawChange);
    if (salaryChange === null) return res.status(400).json({ message: 'Salary change must be a number' });

    const contract = await Contract.findById(req.params.id);
    if (!contract) return res.status(404).json({ message: 'Contract not found' });
    if (!['active', 'renewed', 'expired'].includes(contract.status)) {
      return res.status(409).json({ message: 'A terminated contract cannot be renewed' });
    }
    if (newEndDate <= (contract.endDate ?? contract.startDate)) {
      return res.status(400).json({ message: 'The new end date must be after the current end date' });
    }
    const newSalary = Math.round((contract.salary + salaryChange) * 100) / 100;
    if (newSalary < 0) return res.status(400).json({ message: 'The salary change would make the salary negative' });

    const renewed = await transition(Contract, contract._id, ['active', 'renewed', 'expired'], {
      $set: { endDate: newEndDate, status: 'renewed', salary: newSalary, renewalDue: false },
      $push: {
        renewalHistory: {
          renewedOn: new Date(),
          previousEndDate: contract.endDate,
          newEndDate,
          renewedBy: userOf(req)._id,
          salaryChange: salaryChange || undefined,
        },
      },
    }, { where: { updatedAt: contract.updatedAt } });
    if (!renewed) return res.status(409).json(TRANSITION_CONFLICT);

    announce(renewed);
    res.json(await Contract.findById(renewed._id).populate('teamMember', MEMBER_FIELDS));
  } catch (error: any) {
    logger.error('Error renewing contract', { error: error?.message });
    res.status(500).json({ message: 'Error renewing contract' });
  }
};

export const terminateContract = async (req: Request, res: Response) => {
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 3) return res.status(400).json({ message: 'A reason is required to terminate a contract' });
    if (reason.length > 1000) return res.status(400).json({ message: 'Reason is too long' });

    const exists = await Contract.exists({ _id: req.params.id });
    if (!exists) return res.status(404).json({ message: 'Contract not found' });

    const terminated = await transition(Contract, req.params.id, ['active', 'renewed'], {
      $set: {
        status: 'terminated',
        renewalDue: false,
        terminatedAt: new Date(),
        terminatedBy: userOf(req)._id,
        terminationReason: reason,
      },
    });
    if (!terminated) return res.status(409).json(TRANSITION_CONFLICT);

    announce(terminated);
    res.json(await Contract.findById(terminated._id).populate('teamMember', MEMBER_FIELDS));
  } catch (error: any) {
    logger.error('Error terminating contract', { error: error?.message });
    res.status(500).json({ message: 'Error terminating contract' });
  }
};
