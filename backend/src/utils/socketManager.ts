import { Server as SocketServer } from 'socket.io';
import { logger } from './logger';

let io: SocketServer | null = null;

export const setSocketIO = (socketInstance: SocketServer) => {
  io = socketInstance;
  logger.info('Socket.IO instance registered');
};

export const getSocketIO = (): SocketServer | null => io;

/** Room of root's sockets — mirrors ROOT_ROOM in ./realtime (not imported: realtime imports this module). */
const LEGACY_BROADCAST_ROOM = 'role:root';
const warnedLegacyEvents = new Set<string>();

/**
 * Former org-wide broadcast. A broadcast reached every connected socket, so it
 * now reaches root only, until each call site moves to `notify()` from
 * ./realtime with an explicit audience and an id-only payload.
 *
 * @deprecated use `notify(event, payload, { users, permissions })`.
 */
export const warnLegacyBroadcast = (event: string, source: string): void => {
  if (warnedLegacyEvents.has(event)) return;
  warnedLegacyEvents.add(event);
  logger.warn(`[deprecated] ${source}('${event}') broadcast is delivered to root only; migrate it to notify() with an audience`);
};

export const broadcastToRootOnly = (event: string, data: unknown, source: string): void => {
  warnLegacyBroadcast(event, source);
  try {
    if (io) io.to(LEGACY_BROADCAST_ROOM).emit(event, data);
  } catch (error) {
    logger.error(`Socket emit error [${event}]:`, error);
  }
};

/** @deprecated delivers to root only — use `notify()` from ./realtime. */
export const emitToSocket = (event: string, data: any) => broadcastToRootOnly(event, data, 'emitToSocket');

export const emitToRoom = (room: string, event: string, data: any) => {
  try {
    if (io) io.to(room).emit(event, data);
  } catch (error) {
    logger.error(`Socket room emit error [${event}]:`, error);
  }
};

export const emitToUser = (userId: string, event: string, data: any) => {
  try {
    if (io) io.to(`user-${userId}`).emit(event, data);
  } catch (error) {
    logger.error(`Socket user emit error [${event}]:`, error);
  }
};

export const getConnectedClientsCount = (): number => {
  try {
    return io?.engine?.clientsCount || 0;
  } catch (error) {
    logger.error('Failed to get clients count:', error);
    return 0;
  }
};

/**
 * Whether a user currently holds an authenticated socket.
 *
 * Presence is not stored anywhere: an authenticated socket joins `user-<id>`,
 * so the room's existence is the record, and it disappears on disconnect
 * without anything having to clean up after it. Derived rather than tracked
 * means it cannot go stale the way a registry does when a process restarts.
 */
export const isUserOnline = (userId: string): boolean => {
  try {
    const room = io?.sockets?.adapter?.rooms?.get(`user-${userId}`);
    return !!room && room.size > 0;
  } catch (error) {
    logger.error('Failed to read socket presence:', error);
    return false;
  }
};
