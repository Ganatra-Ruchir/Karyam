import { Request, Response } from 'express';
import mongoose from 'mongoose';
import SandwichRule from '../models/SandwichRule';
import { SandwichRuleService } from '../services/sandwichRuleService';
import { LeaveCountError } from '../services/workCalendarService';
import { callerMemberId, canViewMember } from '../services/timeAccessService';
import { orgClock } from '../services/orgClock';
import { parseDate } from '../utils/parseDate';
import { logger } from '../utils/logger';

const RULE_TYPES = ['none', 'weekend_only', 'holiday_only', 'both', 'extended'];

function readRule(body: any, partial: boolean): { data: Record<string, any> } | { error: string } {
  const data: Record<string, any> = {};
  if (!partial || body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim()) return { error: 'A name is required' };
    data.name = body.name.trim().slice(0, 120);
  }
  if (!partial || body.leaveTypes !== undefined) {
    if (!Array.isArray(body.leaveTypes) || body.leaveTypes.length === 0 || body.leaveTypes.some((t: unknown) => typeof t !== 'string' || !t.trim())) {
      return { error: 'Choose at least one leave type the rule applies to' };
    }
    data.leaveTypes = [...new Set<string>(body.leaveTypes.map((t: string) => t.trim()))];
  }
  if (!partial || body.ruleType !== undefined) {
    if (!RULE_TYPES.includes(body.ruleType)) return { error: `ruleType must be one of: ${RULE_TYPES.join(', ')}` };
    data.ruleType = body.ruleType;
    data.includeWeekends = ['weekend_only', 'both', 'extended'].includes(body.ruleType);
    data.includeHolidays = ['holiday_only', 'both', 'extended'].includes(body.ruleType);
  }
  if (body.department !== undefined) data.department = typeof body.department === 'string' && body.department.trim() ? body.department.trim() : undefined;
  if (body.isDefault !== undefined) data.isDefault = body.isDefault === true;
  if (body.isActive !== undefined) data.isActive = body.isActive === true;
  if (body.priority !== undefined) {
    const priority = Number(body.priority);
    if (!Number.isInteger(priority)) return { error: 'priority must be a whole number' };
    data.priority = priority;
  }
  return { data };
}

export const createSandwichRule = async (req: Request, res: Response) => {
  try {
    const parsed = readRule(req.body ?? {}, false);
    if ('error' in parsed) return res.status(400).json({ message: parsed.error });
    const rule = await SandwichRule.create({ priority: 0, ...parsed.data });
    res.status(201).json(rule);
  } catch (error: any) {
    logger.error('Error creating sandwich rule', { error: error?.message });
    res.status(500).json({ message: 'Error creating sandwich rule' });
  }
};

export const getSandwichRules = async (req: Request, res: Response) => {
  try {
    const filter: Record<string, any> = {};
    if (typeof req.query.department === 'string' && req.query.department) filter.department = req.query.department;
    if (req.query.isActive === 'true' || req.query.isActive === 'false') filter.isActive = req.query.isActive === 'true';
    res.json(await SandwichRule.find(filter).sort({ priority: -1, createdAt: -1 }));
  } catch (error: any) {
    logger.error('Error fetching sandwich rules', { error: error?.message });
    res.status(500).json({ message: 'Error fetching sandwich rules' });
  }
};

export const updateSandwichRule = async (req: Request, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ message: 'Invalid id' });
    const parsed = readRule(req.body ?? {}, true);
    if ('error' in parsed) return res.status(400).json({ message: parsed.error });
    const rule = await SandwichRule.findByIdAndUpdate(req.params.id, { $set: parsed.data }, { new: true, runValidators: true });
    if (!rule) return res.status(404).json({ message: 'Sandwich rule not found' });
    res.json(rule);
  } catch (error: any) {
    logger.error('Error updating sandwich rule', { error: error?.message });
    res.status(500).json({ message: 'Error updating sandwich rule' });
  }
};

async function subjectFor(req: Request, res: Response): Promise<string | null> {
  let memberId = typeof req.query.teamMemberId === 'string' && req.query.teamMemberId !== 'me' ? req.query.teamMemberId : (await callerMemberId(req.user)) ?? '';
  if (!mongoose.Types.ObjectId.isValid(memberId)) { res.status(400).json({ message: 'Invalid team member' }); return null; }
  if (!(await canViewMember(req.user, 'leave', memberId))) { res.status(403).json({ message: 'You may not view this team member\'s leave' }); return null; }
  return memberId;
}

export const calculateSandwichImpact = async (req: Request, res: Response) => {
  try {
    const memberId = await subjectFor(req, res);
    if (!memberId) return;
    const start = parseDate(req.query.startDate);
    const end = parseDate(req.query.endDate);
    const leaveType = typeof req.query.leaveType === 'string' ? req.query.leaveType : '';
    if (!start || !end || !leaveType) return res.status(400).json({ message: 'startDate, endDate and leaveType are required' });
    res.json(await SandwichRuleService.calculateSandwichDays(memberId, start, end, leaveType));
  } catch (error: any) {
    if (error instanceof LeaveCountError) return res.status(400).json({ message: error.message });
    logger.error('Error calculating sandwich impact', { error: error?.message });
    res.status(500).json({ message: 'Error calculating sandwich impact' });
  }
};

export const suggestOptimalLeaveSplit = async (req: Request, res: Response) => {
  try {
    const memberId = await subjectFor(req, res);
    if (!memberId) return;
    const days = Number(req.query.totalDaysNeeded);
    const month = Number(req.query.preferredMonth);
    const leaveType = typeof req.query.leaveType === 'string' ? req.query.leaveType : '';
    const clock = await orgClock();
    const year = req.query.year ? Number(req.query.year) : clock.year;
    if (!Number.isInteger(days) || days < 1 || days > 30 || !Number.isInteger(month) || month < 0 || month > 11 || !leaveType || !Number.isInteger(year)) {
      return res.status(400).json({ message: 'totalDaysNeeded (1-30), preferredMonth (0-11) and leaveType are required' });
    }
    res.json({ suggestions: await SandwichRuleService.suggestOptimalLeaveSplit(memberId, days, leaveType, month, year) });
  } catch (error: any) {
    logger.error('Error suggesting leave split', { error: error?.message });
    res.status(500).json({ message: 'Error generating suggestions' });
  }
};
