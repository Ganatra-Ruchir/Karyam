/**
 * Scoped real-time notifications.
 *
 * The rule (gap audit PLAT-01): a socket event is a *signal that something
 * changed*, never the thing itself. Payloads carry ids and small status fields;
 * the client refetches through the permission-checked REST endpoint to get the
 * data. Events are delivered only to the people the change concerns.
 *
 * Never call `io.emit` / `emitToSocket` for record data — it reaches every
 * connected socket in the organisation.
 *
 * Rooms (joined in the authenticated Socket.IO handshake, see server.ts):
 *   user-<userId>         every socket of that user
 *   perm:<permission>     every socket whose user holds that permission
 *   role:root             root's sockets (root holds every permission)
 */
import { Types } from 'mongoose';
import { getSocketIO } from './socketManager';
import { logger } from './logger';
import type { PermissionName } from '../constants/permissions';

export const ROOT_ROOM = 'role:root';
export const userRoom = (userId: string): string => `user-${userId}`;
export const permissionRoom = (permission: string): string => `perm:${permission}`;
/** Every socket opened with one login session — closed when that session ends. */
export const sessionRoom = (sessionId: string): string => `session:${sessionId}`;

type Primitive = string | number | boolean | null | undefined;
/** Flat, primitive-only payload — the type system keeps documents out of events. */
export type RealtimePayload = Record<string, Primitive | Primitive[]>;

type IdLike = string | Types.ObjectId | { _id?: unknown } | null | undefined;

const toId = (value: IdLike): string | null => {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (value instanceof Types.ObjectId) return value.toString();
  const nested = (value as { _id?: unknown })._id;
  return nested ? String(nested) : null;
};

export interface Audience {
  /** Users directly involved (owner, assignee, approver, requester…). */
  users?: IdLike[];
  /** Holders of ANY of these permissions (root is always included). */
  permissions?: PermissionName[];
}

/**
 * Deliver `event` to exactly the audience. A socket in several of the target
 * rooms receives the event once.
 */
export function notify(event: string, payload: RealtimePayload, audience: Audience): void {
  const io = getSocketIO();
  if (!io) return;
  const rooms = new Set<string>();
  for (const u of audience.users ?? []) {
    const id = toId(u);
    if (id) rooms.add(userRoom(id));
  }
  if (audience.permissions?.length) {
    rooms.add(ROOT_ROOM);
    for (const p of audience.permissions) rooms.add(permissionRoom(p));
  }
  if (rooms.size === 0) return;
  try {
    io.to([...rooms]).emit(event, payload);
  } catch (error) {
    logger.error(`Realtime emit failed [${event}]:`, error);
  }
}

export const notifyUsers = (users: IdLike[], event: string, payload: RealtimePayload): void =>
  notify(event, payload, { users });

export const notifyPermissionHolders = (
  permissions: PermissionName[],
  event: string,
  payload: RealtimePayload,
): void => notify(event, payload, { permissions });
