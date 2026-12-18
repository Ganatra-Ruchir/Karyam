import { Request, Response } from 'express';
import mongoose from 'mongoose';
import LeaveQuota from '../models/LeaveQuota';
import { calculateQuotas, processMonthlyAccrual as runAccrual } from '../services/leaveBalanceService';
import { callerMemberId, canViewMember } from '../services/timeAccessService';
import { orgClock } from '../services/orgClock';
import { logger } from '../utils/logger';

async function subject(req: Request, res: Response): Promise<{ memberId: string; year: number } | null> {
  let memberId = req.params.teamMemberId;
  if (memberId === 'me') memberId = (await callerMemberId(req.user)) ?? '';
  if (!mongoose.Types.ObjectId.isValid(memberId)) { res.status(400).json({ message: 'Invalid team member' }); return null; }
  if (!(await canViewMember(req.user, 'leave', memberId))) { res.status(403).json({ message: 'You may not view this team member\'s leave quota' }); return null; }
  const clock = await orgClock();
  const year = req.query.year ? Number(req.query.year) : clock.year;
  if (!Number.isInteger(year) || year < 2000 || year > clock.year + 1) { res.status(400).json({ message: 'Invalid year' }); return null; }
  return { memberId, year };
}

export const calculateProratedQuota = async (req: Request, res: Response) => {
  try {
    const s = await subject(req, res);
    if (!s) return;
    const quotas = await calculateQuotas(s.memberId, s.year);
    if (!quotas) return res.status(404).json({ message: 'Unable to calculate quota. Check the team member and their leave policy.' });
    res.json({ quotas });
  } catch (error: any) {
    logger.error('Error calculating prorated quota', { error: error?.message });
    res.status(500).json({ message: 'Error calculating prorated quota' });
  }
};

export const getTeamMemberQuota = async (req: Request, res: Response) => {
  try {
    const s = await subject(req, res);
    if (!s) return;
    res.json({ quotas: await LeaveQuota.find({ teamMember: s.memberId, year: s.year }) });
  } catch (error: any) {
    logger.error('Error fetching leave quota', { error: error?.message });
    res.status(500).json({ message: 'Error fetching quota' });
  }
};

/** Credits monthly categories up to the given (or current) month; re-running it changes nothing. */
export const processMonthlyAccrual = async (req: Request, res: Response) => {
  try {
    const clock = await orgClock();
    const year = req.body?.year !== undefined ? Number(req.body.year) : clock.year;
    const month = req.body?.month !== undefined ? Number(req.body.month) : clock.month;
    if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
      return res.status(400).json({ message: 'year and month (1-12) must be whole numbers' });
    }
    if (year > clock.year || (year === clock.year && month > clock.month)) {
      return res.status(400).json({ message: 'Accrual cannot run for a month that has not started' });
    }
    res.json({ message: 'Monthly accrual processed', results: await runAccrual(year, month) });
  } catch (error: any) {
    logger.error('Error processing accrual', { error: error?.message });
    res.status(500).json({ message: 'Error processing accrual' });
  }
};
