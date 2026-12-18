import { Request, Response } from 'express';
import mongoose from 'mongoose';
import TeamMember from '../models/TeamMember';
import { LeaveForecastingService } from '../services/leaveForecastingService';
import { callerMemberId, canViewMember, hasOrgWideScope } from '../services/timeAccessService';
import { parseDate } from '../utils/parseDate';
import { logger } from '../utils/logger';

const MAX_RANGE_MS = 366 * 86_400_000;

/** The department the caller may look across: any for an org-wide viewer, otherwise only their own. */
async function allowedDepartment(req: Request, requested: unknown): Promise<string | null | false> {
  const wanted = typeof requested === 'string' && requested ? requested : null;
  if (hasOrgWideScope(req.user, 'leave')) return wanted;
  const own = await callerMemberId(req.user);
  const department = own ? (await TeamMember.findById(own).select('department').lean<{ department?: string }>())?.department : undefined;
  if (!department) return false;
  if (wanted && wanted !== department) return false;
  return department;
}

function readRange(req: Request): { start: Date; end: Date } | null {
  const start = parseDate(req.query.startDate);
  const end = parseDate(req.query.endDate);
  if (!start || !end || end < start || end.getTime() - start.getTime() > MAX_RANGE_MS) return null;
  return { start, end };
}

export const detectLeaveConflicts = async (req: Request, res: Response) => {
  try {
    const memberId = String(req.query.teamMemberId ?? '');
    const range = readRange(req);
    if (!mongoose.Types.ObjectId.isValid(memberId) || !range) {
      return res.status(400).json({ message: 'teamMemberId, startDate and endDate (at most a year apart) are required' });
    }
    if (!(await canViewMember(req.user, 'leave', memberId))) return res.status(403).json({ message: 'You may not view this team member\'s leave' });
    const department = await allowedDepartment(req, req.query.department);
    if (department === false) return res.status(403).json({ message: 'You may only look across your own department' });
    const conflicts = await LeaveForecastingService.detectConflicts(memberId, range.start, range.end, department ?? undefined);
    res.json({ conflicts, hasConflicts: conflicts.length > 0 });
  } catch (error: any) {
    logger.error('Error detecting leave conflicts', { error: error?.message });
    res.status(500).json({ message: 'Error detecting conflicts' });
  }
};

export const getDepartmentLeaveDensity = async (req: Request, res: Response) => {
  try {
    const range = readRange(req);
    if (!range) return res.status(400).json({ message: 'startDate and endDate (at most a year apart) are required' });
    const department = await allowedDepartment(req, req.query.department);
    if (department === false) return res.status(403).json({ message: 'You may only look at your own department' });
    if (!department) return res.status(400).json({ message: 'department is required' });
    res.json(await LeaveForecastingService.getDepartmentLeaveDensity(department, range.start, range.end));
  } catch (error: any) {
    logger.error('Error calculating leave density', { error: error?.message });
    res.status(500).json({ message: 'Error calculating density' });
  }
};

export const predictLeavePatterns = async (req: Request, res: Response) => {
  try {
    const { teamMemberId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(teamMemberId)) return res.status(400).json({ message: 'Invalid team member' });
    if (!(await canViewMember(req.user, 'leave', teamMemberId))) return res.status(403).json({ message: 'You may not view this team member\'s leave' });
    res.json(await LeaveForecastingService.predictLeavePatterns(teamMemberId));
  } catch (error: any) {
    logger.error('Error predicting leave patterns', { error: error?.message });
    res.status(500).json({ message: 'Error predicting patterns' });
  }
};

export const getTeamLeaveCalendar = async (req: Request, res: Response) => {
  try {
    const department = await allowedDepartment(req, req.query.department);
    if (department === false) return res.status(403).json({ message: 'You may only look at your own department' });
    res.json(await LeaveForecastingService.getTeamLeaveCalendar(
      department ?? undefined,
      parseDate(req.query.startDate) ?? undefined,
      parseDate(req.query.endDate) ?? undefined,
    ));
  } catch (error: any) {
    logger.error('Error fetching team leave calendar', { error: error?.message });
    res.status(500).json({ message: 'Error fetching team calendar' });
  }
};
