import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Shift from '../models/Shift';
import TeamMember from '../models/TeamMember';
import { pickFields } from '../utils/pickFields';
import { logger } from '../utils/logger';
import { parseHHmm } from '../constants/workingHours';

const SHIFT_FIELDS = ['name', 'type', 'startTime', 'endTime', 'workDays', 'isActive', 'nightShiftAllowance', 'rotationPattern', 'breakDuration', 'gracePeriodMinutes', 'overtimeMultiplier'] as const;
const isId = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);

/** Allow-listed shift fields, checked beyond what the schema can express. */
function readShift(body: unknown, existing?: { startTime: string; endTime: string; breakDuration?: number }): { data: Record<string, any> } | { error: string } {
  const data = pickFields(body, SHIFT_FIELDS);
  if (typeof data.name === 'string') data.name = data.name.trim();
  for (const field of ['startTime', 'endTime'] as const) {
    if (data[field] !== undefined && parseHHmm(data[field]) === null) return { error: `${field} must be HH:mm` };
  }
  if (data.workDays !== undefined) {
    if (!Array.isArray(data.workDays) || data.workDays.length === 0) return { error: 'Choose at least one working day' };
    const days = data.workDays.map(Number);
    if (days.some((d: number) => !Number.isInteger(d) || d < 0 || d > 6)) return { error: 'workDays must be weekday numbers 0 (Sunday) to 6 (Saturday)' };
    data.workDays = [...new Set<number>(days)].sort();
  }
  const start = parseHHmm(data.startTime ?? existing?.startTime);
  const end = parseHHmm(data.endTime ?? existing?.endTime);
  if (start !== null && end !== null) {
    if (start === end) return { error: 'A shift cannot start and end at the same time' };
    const span = end > start ? end - start : end + 1440 - start;
    if (span > 16 * 60) return { error: 'A shift can be at most 16 hours long' };
    const breakMinutes = Number(data.breakDuration ?? existing?.breakDuration ?? 0);
    if (breakMinutes >= span) return { error: 'The break must be shorter than the shift' };
  }
  return { data };
}

export const getAllShifts = async (_req: Request, res: Response) => {
  try {
    const [shifts, counts] = await Promise.all([
      Shift.find().sort({ name: 1 }).lean(),
      TeamMember.aggregate([{ $match: { shift: { $ne: null } } }, { $group: { _id: '$shift', count: { $sum: 1 } } }]),
    ]);
    const byShift = new Map(counts.map(c => [String(c._id), c.count]));
    res.json(shifts.map(s => ({ ...s, overnight: (parseHHmm(s.endTime) ?? 0) < (parseHHmm(s.startTime) ?? 0), memberCount: byShift.get(String(s._id)) ?? 0 })));
  } catch (error: any) {
    logger.error('Error fetching shifts', { error: error?.message });
    res.status(500).json({ message: 'Error fetching shifts' });
  }
};

export const createShift = async (req: Request, res: Response) => {
  try {
    const parsed = readShift(req.body);
    if ('error' in parsed) return res.status(400).json({ message: parsed.error });
    const shift = await Shift.create(parsed.data);
    res.status(201).json(shift);
  } catch (error: any) {
    if (error?.name === 'ValidationError') return res.status(400).json({ message: error.message });
    logger.error('Error creating shift', { error: error?.message });
    res.status(500).json({ message: 'Error creating shift' });
  }
};

export const updateShift = async (req: Request, res: Response) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: 'Invalid shift id' });
    const existing = await Shift.findById(req.params.id).select('startTime endTime breakDuration').lean();
    if (!existing) return res.status(404).json({ message: 'Shift not found' });
    const parsed = readShift(req.body, existing);
    if ('error' in parsed) return res.status(400).json({ message: parsed.error });
    const shift = await Shift.findByIdAndUpdate(req.params.id, { $set: parsed.data }, { new: true, runValidators: true });
    res.json(shift);
  } catch (error: any) {
    if (error?.name === 'ValidationError') return res.status(400).json({ message: error.message });
    logger.error('Error updating shift', { error: error?.message });
    res.status(500).json({ message: 'Error updating shift' });
  }
};

export const deleteShift = async (req: Request, res: Response) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: 'Invalid shift id' });
    const assigned = await TeamMember.countDocuments({ shift: req.params.id });
    if (assigned > 0) {
      return res.status(409).json({ message: `${assigned} team member(s) are on this shift. Move them to another shift first.`, code: 'SHIFT_IN_USE' });
    }
    const shift = await Shift.findByIdAndDelete(req.params.id);
    if (!shift) return res.status(404).json({ message: 'Shift not found' });
    res.json({ message: 'Shift deleted successfully' });
  } catch (error: any) {
    logger.error('Error deleting shift', { error: error?.message });
    res.status(500).json({ message: 'Error deleting shift' });
  }
};

const readMemberIds = (body: any): string[] | null => {
  const ids = body?.teamMemberIds;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 500 || !ids.every(isId)) return null;
  return [...new Set<string>(ids)];
};

/** PUT /shifts/:id/assign — put team members on this shift; check-in windows follow it from their next check-in. */
export const assignShift = async (req: Request, res: Response) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: 'Invalid shift id' });
    const ids = readMemberIds(req.body);
    if (!ids) return res.status(400).json({ message: 'teamMemberIds must be a list of 1-500 team member ids' });
    const shift = await Shift.findById(req.params.id).select('isActive name').lean();
    if (!shift) return res.status(404).json({ message: 'Shift not found' });
    if (shift.isActive === false) return res.status(400).json({ message: 'Activate the shift before assigning people to it' });
    const result = await TeamMember.updateMany({ _id: { $in: ids } }, { $set: { shift: shift._id } });
    res.json({ message: `${result.modifiedCount} team member(s) moved to ${shift.name}`, matched: result.matchedCount, modified: result.modifiedCount });
  } catch (error: any) {
    logger.error('Error assigning shift', { error: error?.message });
    res.status(500).json({ message: 'Error assigning shift' });
  }
};

/** PUT /shifts/unassign — return team members to the organisation's default working day. */
export const unassignShift = async (req: Request, res: Response) => {
  try {
    const ids = readMemberIds(req.body);
    if (!ids) return res.status(400).json({ message: 'teamMemberIds must be a list of 1-500 team member ids' });
    const result = await TeamMember.updateMany({ _id: { $in: ids } }, { $unset: { shift: 1 } });
    res.json({ message: `${result.modifiedCount} team member(s) returned to the default working day`, modified: result.modifiedCount });
  } catch (error: any) {
    logger.error('Error unassigning shift', { error: error?.message });
    res.status(500).json({ message: 'Error unassigning shift' });
  }
};
