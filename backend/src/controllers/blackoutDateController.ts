import { Request, Response } from 'express';
import mongoose from 'mongoose';
import BlackoutDate from '../models/BlackoutDate';
import { parseDate } from '../utils/parseDate';
import { logger } from '../utils/logger';

const APPROVAL_LEVELS = ['manager', 'hr', 'ceo'];
const toDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/** Validate and normalise the editable fields; `partial` allows any subset. */
function readBlackout(body: any, partial: boolean): { data: Record<string, any> } | { error: string } {
  const data: Record<string, any> = {};
  if (!partial || body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim()) return { error: 'A name is required' };
    data.name = body.name.trim().slice(0, 120);
  }
  if (!partial || body.reason !== undefined) {
    if (typeof body.reason !== 'string' || !body.reason.trim()) return { error: 'A reason is required' };
    data.reason = body.reason.trim().slice(0, 1000);
  }
  for (const field of ['startDate', 'endDate'] as const) {
    if (!partial || body[field] !== undefined) {
      const d = parseDate(body[field]);
      if (!d) return { error: `${field} must be a valid date` };
      data[field] = toDay(d);
    }
  }
  if (body.departments !== undefined) {
    if (!Array.isArray(body.departments) || body.departments.some((d: unknown) => typeof d !== 'string')) return { error: 'departments must be a list of names' };
    data.departments = body.departments.map((d: string) => d.trim()).filter(Boolean).slice(0, 50);
  }
  if (body.allowExceptions !== undefined) data.allowExceptions = body.allowExceptions === true;
  if (body.exceptionApprovalLevel !== undefined) {
    if (!APPROVAL_LEVELS.includes(body.exceptionApprovalLevel)) return { error: `exceptionApprovalLevel must be one of: ${APPROVAL_LEVELS.join(', ')}` };
    data.exceptionApprovalLevel = body.exceptionApprovalLevel;
  }
  if (body.isActive !== undefined) data.isActive = body.isActive === true;
  return { data };
}

export const createBlackoutDate = async (req: Request, res: Response) => {
  try {
    const parsed = readBlackout(req.body ?? {}, false);
    if ('error' in parsed) return res.status(400).json({ message: parsed.error });
    if (parsed.data.endDate < parsed.data.startDate) return res.status(400).json({ message: 'endDate cannot be before startDate' });
    const blackoutDate = await BlackoutDate.create({ ...parsed.data, createdBy: req.user._id });
    await blackoutDate.populate('createdBy', 'name');
    res.status(201).json(blackoutDate);
  } catch (error: any) {
    logger.error('Error creating blackout date', { error: error?.message });
    res.status(500).json({ message: 'Error creating blackout date' });
  }
};

export const getBlackoutDates = async (req: Request, res: Response) => {
  try {
    const { department, isActive } = req.query;
    const filter: Record<string, any> = {};
    if (isActive === 'true' || isActive === 'false') filter.isActive = isActive === 'true';
    if (typeof department === 'string' && department) {
      filter.$or = [{ departments: department }, { departments: { $exists: false } }, { departments: { $size: 0 } }];
    }
    const from = parseDate(req.query.startDate);
    const to = parseDate(req.query.endDate);
    if (from) filter.endDate = { $gte: toDay(from) };
    if (to) filter.startDate = { $lte: toDay(to) };
    const blackoutDates = await BlackoutDate.find(filter).populate('createdBy', 'name').sort({ startDate: 1 }).limit(500);
    res.json(blackoutDates);
  } catch (error: any) {
    logger.error('Error fetching blackout dates', { error: error?.message });
    res.status(500).json({ message: 'Error fetching blackout dates' });
  }
};

export const updateBlackoutDate = async (req: Request, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ message: 'Invalid id' });
    const parsed = readBlackout(req.body ?? {}, true);
    if ('error' in parsed) return res.status(400).json({ message: parsed.error });
    const existing = await BlackoutDate.findById(req.params.id).select('startDate endDate').lean<any>();
    if (!existing) return res.status(404).json({ message: 'Blackout date not found' });
    const start = parsed.data.startDate ?? existing.startDate;
    const end = parsed.data.endDate ?? existing.endDate;
    if (end < start) return res.status(400).json({ message: 'endDate cannot be before startDate' });
    const blackoutDate = await BlackoutDate.findByIdAndUpdate(req.params.id, { $set: parsed.data }, { new: true, runValidators: true })
      .populate('createdBy', 'name');
    res.json(blackoutDate);
  } catch (error: any) {
    logger.error('Error updating blackout date', { error: error?.message });
    res.status(500).json({ message: 'Error updating blackout date' });
  }
};

export const deleteBlackoutDate = async (req: Request, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ message: 'Invalid id' });
    const blackoutDate = await BlackoutDate.findByIdAndUpdate(req.params.id, { $set: { isActive: false } }, { new: true });
    if (!blackoutDate) return res.status(404).json({ message: 'Blackout date not found' });
    res.json({ message: 'Blackout date deactivated', blackoutDate });
  } catch (error: any) {
    logger.error('Error deleting blackout date', { error: error?.message });
    res.status(500).json({ message: 'Error deleting blackout date' });
  }
};
