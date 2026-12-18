/**
 * End a user's access everywhere, immediately (gap audit PLAT-08 / PPL-06).
 *
 * Call whenever an account must stop working NOW: deactivation, deletion,
 * termination/separation, signup rejection, admin password reset, privilege
 * removal. Without it a revoked user keeps working until the 10-minute auth
 * cache expires, and their sockets stay connected indefinitely.
 */
import Session from '../models/Session';
import { invalidateAuthCache } from '../middleware/auth.middleware';
import { getSocketIO } from './socketManager';
import { sessionRoom, userRoom } from './realtime';
import { syncUserRooms } from './socketAuth';
import { logger } from './logger';

export interface RevokeOptions {
  /** Keep this session (e.g. the caller changing their own password). */
  exceptSessionId?: string;
  /** Why — sent to the client so it can show a message before logging out. */
  reason?: string;
}

const idOf = (userId: unknown): string => String((userId as { _id?: unknown })?._id ?? userId ?? '');

export async function revokeUserAccess(userId: unknown, options: RevokeOptions = {}): Promise<void> {
  const id = idOf(userId);
  if (!id) return;
  try {
    const filter: Record<string, unknown> = { userId: id };
    if (options.exceptSessionId) filter._id = { $ne: options.exceptSessionId };
    await Session.deleteMany(filter);
  } catch (error) {
    logger.error(`revokeUserAccess: session delete failed for ${id}:`, error);
  }
  await invalidateAuthCache(id);
  const io = getSocketIO();
  if (io) {
    try {
      const reason = options.reason ?? 'Your access has changed. Please sign in again.';
      // The kept session's sockets must neither be logged out nor dropped.
      const target = options.exceptSessionId
        ? io.to(userRoom(id)).except(sessionRoom(options.exceptSessionId))
        : io.to(userRoom(id));
      target.emit('forceLogout', { reason });
      target.disconnectSockets(true);
    } catch (error) {
      logger.error(`revokeUserAccess: socket disconnect failed for ${id}:`, error);
    }
  }
}

/**
 * A user's effective permissions changed but their sessions stay valid: drop
 * the cached permission set, move their open sockets to the right permission
 * rooms, and tell the client to refetch what it may do.
 */
export async function refreshUserAccess(userId: unknown, payload: Record<string, string> = {}): Promise<void> {
  const id = idOf(userId);
  if (!id) return;
  await invalidateAuthCache(id);
  await syncUserRooms(id);
  const io = getSocketIO();
  try {
    io?.to(userRoom(id)).emit('permissions_updated', payload);
  } catch (error) {
    logger.error(`refreshUserAccess: emit failed for ${id}:`, error);
  }
}
