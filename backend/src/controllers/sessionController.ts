import { Request, Response } from 'express';
import Session from '../models/Session';
import User from '../models/User';
import { logger } from '../utils/logger';
import { getSocketIO } from '../utils/socketManager';
import { sessionRoom } from '../utils/realtime';
import { disconnectSession } from '../utils/socketAuth';
import { revokeUserAccess } from '../utils/accessRevocation';
import { holdsAllPermissions, isRoot, refuseSuperiorTarget } from '../utils/authorization';

const bearerToken = (req: Request): string | undefined => req.headers.authorization?.split(' ')[1];

export const getUserSessions = async (req: Request, res: Response) => {
  try {
    const { userId } = req.params;

    // Prevent non-root users from viewing root user's sessions
    const targetUser = await User.findById(userId).select('role').lean();
    if (!targetUser) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    if (targetUser.role === 'root' && req.user?.role !== 'root') {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const currentToken = bearerToken(req);
    const sessions = await Session.find({ userId })
      .sort({ lastActivity: -1 })
      .lean();

    res.status(200).json({
      success: true,
      count: sessions.length,
      // The token itself never leaves the server; only whether it is the
      // session making this request.
      sessions: sessions.map(({ token, ...rest }) => ({ ...rest, current: !!currentToken && token === currentToken })),
    });
  } catch (error: any) {
    logger.error(`Get user sessions error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Error retrieving sessions' });
  }
};

export const revokeSession = async (req: Request, res: Response) => {
  try {
    const { sessionId } = req.params;

    const session = await Session.findById(sessionId);
    if (!session) {
      return res.status(404).json({
        success: false,
        message: 'Session not found'
      });
    }

    // Your own session, or an administrator's call — never someone else's by id alone.
    const isOwnSession = String(session.userId) === String(req.user?._id);
    if (!isOwnSession && !isRoot(req.user) && !holdsAllPermissions(req.user, ['update_user'])) {
      return res.status(403).json({ success: false, message: 'You do not have permission to perform this action' });
    }

    // Prevent non-root users from revoking root user's sessions
    const sessionOwner = await User.findById(session.userId).select('role').lean();
    if (sessionOwner?.role === 'root' && !isRoot(req.user)) {
      return res.status(404).json({ success: false, message: 'Session not found' });
    }
    if (!isOwnSession) {
      const refusal = await refuseSuperiorTarget(req.user, session.userId);
      if (refusal) return res.status(403).json({ success: false, message: refusal });
    }

    await Session.findByIdAndDelete(sessionId);

    // Only the revoked session's own tabs sign out.
    getSocketIO()?.to(sessionRoom(String(session._id))).emit('forceLogout', { reason: 'This session was signed out' });
    disconnectSession(session._id);

    logger.info(`Session ${sessionId} revoked for user ${session.userId}`);

    res.status(200).json({
      success: true,
      message: 'Session revoked successfully'
    });
  } catch (error: any) {
    logger.error(`Revoke session error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Error revoking session' });
  }
};

export const revokeAllUserSessions = async (req: Request, res: Response) => {
  try {
    const { userId } = req.params;
    const { exceptCurrent } = req.query;

    // Prevent non-root users from revoking root user's sessions
    const targetUser = await User.findById(userId).select('role').lean();
    if (!targetUser) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    if (targetUser.role === 'root' && !isRoot(req.user)) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    const isSelf = String(req.user?._id) === String(userId);
    if (!isSelf) {
      const refusal = await refuseSuperiorTarget(req.user, userId);
      if (refusal) return res.status(403).json({ success: false, message: refusal });
    }

    let exceptSessionId: string | undefined;
    if (exceptCurrent === 'true' && isSelf) {
      const currentSession = await Session.findOne({ userId, token: bearerToken(req) }).select('_id').lean();
      if (currentSession) exceptSessionId = String(currentSession._id);
    }

    const count = await Session.countDocuments(exceptSessionId ? { userId, _id: { $ne: exceptSessionId } } : { userId });
    await revokeUserAccess(userId, {
      exceptSessionId,
      reason: isSelf ? 'You signed out your other sessions' : 'Your sessions were ended by an administrator',
    });

    logger.info(`${count} sessions revoked for user ${userId}`);

    res.status(200).json({
      success: true,
      message: `${count} session(s) revoked successfully`,
      count
    });
  } catch (error: any) {
    logger.error(`Revoke all sessions error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Error revoking sessions' });
  }
};
