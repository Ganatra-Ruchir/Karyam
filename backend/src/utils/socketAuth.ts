/**
 * Socket.IO handshake authentication and room membership.
 *
 * A socket is admitted only with a valid token (HS256), a live Session row and
 * an account that is not inactive or rejected — the same checks HTTP `protect`
 * makes. On connect it joins exactly the rooms `utils/realtime.ts` delivers to:
 * its user room, its session room, and one room per effective permission (or
 * `role:root`). When a user's roles or permissions change, `syncUserRooms`
 * brings every open socket of theirs back in line.
 */
import jwt from 'jsonwebtoken';
import type { Socket } from 'socket.io';
import Session from '../models/Session';
import { resolveAuthUser, type AuthUser } from '../middleware/auth.middleware';
import { resolveSessionIdleTimeoutMs } from '../services/securitySettings';
import { getSocketIO } from './socketManager';
import { ROOT_ROOM, permissionRoom, sessionRoom, userRoom } from './realtime';
import { logger } from './logger';

/** Message of the connect_error the client treats as "sign in again". */
export const SOCKET_UNAUTHORIZED = 'unauthorized';

export interface SocketIdentity {
  userId: string;
  role: string;
  sessionId: string;
}

const unauthorized = (reason: string): Error => {
  const error = new Error(SOCKET_UNAUTHORIZED) as Error & { data?: unknown };
  error.data = { code: 'UNAUTHORIZED', reason };
  return error;
};

const isBlocked = (user: Pick<AuthUser, 'status'>): boolean =>
  user.status === 'inactive' || user.status === 'rejected';

/** Rooms a socket of this user belongs in, besides its user and session rooms. */
export function accessRoomsFor(user: Pick<AuthUser, 'role' | 'permissions'>): string[] {
  if (user.role === 'root') return [ROOT_ROOM];
  return (user.permissions ?? []).map(permissionRoom);
}

const isAccessRoom = (room: string): boolean => room === ROOT_ROOM || room.startsWith('perm:');

/** `io.use` middleware. */
export async function authenticateSocket(socket: Socket, next: (err?: Error) => void): Promise<void> {
  try {
    const token = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
    if (typeof token !== 'string' || token.split('.').length !== 3) {
      return next(unauthorized('missing_token'));
    }
    const secret = process.env.JWT_SECRET;
    if (!secret) return next(unauthorized('server_misconfigured'));

    let decoded: { id?: string };
    try {
      decoded = jwt.verify(token, secret, { algorithms: ['HS256'] }) as { id?: string };
    } catch {
      return next(unauthorized('invalid_token'));
    }
    if (!decoded?.id) return next(unauthorized('invalid_token'));

    const session = await Session.findOne({ token, userId: decoded.id }).select('_id expiresAt lastActivity').lean();
    if (!session || session.expiresAt < new Date()) return next(unauthorized('session_expired'));
    const idleLimitMs = await resolveSessionIdleTimeoutMs();
    if (idleLimitMs && Date.now() - new Date(session.lastActivity).getTime() > idleLimitMs) {
      return next(unauthorized('session_idle'));
    }

    const user = await resolveAuthUser(decoded.id);
    if (!user || isBlocked(user)) return next(unauthorized('account_inactive'));

    const identity: SocketIdentity = {
      userId: String(user._id),
      role: user.role,
      sessionId: String(session._id),
    };
    socket.data.identity = identity;
    await socket.join([userRoom(identity.userId), sessionRoom(identity.sessionId), ...accessRoomsFor(user)]);
    next();
  } catch (error) {
    logger.warn('Socket handshake rejected', { error: (error as Error)?.message });
    next(unauthorized('error'));
  }
}

export const socketIdentity = (socket: Socket): SocketIdentity | undefined =>
  socket.data?.identity as SocketIdentity | undefined;

/**
 * Re-derive the permission rooms of every open socket of `userId`. Call after
 * `invalidateAuthCache(userId)` whenever their roles or permissions change.
 * A user who can no longer sign in loses their sockets instead.
 */
export async function syncUserRooms(userId: unknown): Promise<void> {
  const id = String((userId as { _id?: unknown })?._id ?? userId ?? '');
  const io = getSocketIO();
  if (!id || !io) return;
  try {
    const sockets = await io.in(userRoom(id)).fetchSockets();
    if (sockets.length === 0) return;
    const user = await resolveAuthUser(id);
    if (!user || isBlocked(user)) {
      io.in(userRoom(id)).disconnectSockets(true);
      return;
    }
    const desired = new Set(accessRoomsFor(user));
    for (const s of sockets) {
      for (const room of s.rooms) {
        if (isAccessRoom(room) && !desired.has(room)) s.leave(room);
      }
      s.join([...desired]);
      const identity = s.data?.identity as SocketIdentity | undefined;
      if (identity) identity.role = user.role;
    }
  } catch (error) {
    logger.error(`syncUserRooms failed for ${id}:`, error);
  }
}

/** Close the sockets opened with one login session (logout, session revoke). */
export function disconnectSession(sessionId: unknown): void {
  const io = getSocketIO();
  if (!io || !sessionId) return;
  try {
    io.in(sessionRoom(String(sessionId))).disconnectSockets(true);
  } catch (error) {
    logger.error('disconnectSession failed:', error);
  }
}
