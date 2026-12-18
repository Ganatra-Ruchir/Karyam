import { Request, Response } from 'express';
import mongoose from 'mongoose';
import PolicyAccessLog from '../models/PolicyAccessLog';
import { logger } from '../utils/logger';

export const logPolicyAccess = async (
  policyId: string,
  userId: string,
  action: 'view' | 'download' | 'acknowledge' | 'print',
  req: Request,
  teamMemberId?: string
) => {
  try {
    await PolicyAccessLog.create({
      policyId,
      userId,
      teamMemberId: teamMemberId || undefined,
      action,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      deviceInfo: req.get('user-agent'),
      accessedAt: new Date()
    });
  } catch (error) {
    // Never block the request that is being logged.
    logger.warn('Policy access log write failed', { error: (error as Error)?.message });
  }
};

const ACTIONS = ['view', 'download', 'acknowledge', 'print', 'share', 'search', 'filter'];
const MAX_LIMIT = 500;

export const getPolicyAccessLogs = async (req: Request, res: Response) => {
  try {
    const { policyId, userId, action, limit } = req.query;
    const filter: Record<string, unknown> = {};
    if (typeof policyId === 'string' && policyId) {
      if (!mongoose.Types.ObjectId.isValid(policyId)) return res.status(400).json({ message: 'Invalid policy id' });
      filter.policyId = policyId;
    }
    if (typeof userId === 'string' && userId) {
      if (!mongoose.Types.ObjectId.isValid(userId)) return res.status(400).json({ message: 'Invalid user id' });
      filter.userId = userId;
    }
    if (typeof action === 'string' && ACTIONS.includes(action)) filter.action = action;

    const parsed = parseInt(String(limit ?? ''), 10);
    const max = Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, MAX_LIMIT) : 100;

    const logs = await PolicyAccessLog.find(filter)
      .populate('userId', 'name email')
      .populate('teamMemberId', 'firstName lastName teamMemberId')
      .populate('policyId', 'title version')
      .sort({ accessedAt: -1 })
      .limit(max)
      .lean();

    res.json(logs);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching access logs' });
  }
};
