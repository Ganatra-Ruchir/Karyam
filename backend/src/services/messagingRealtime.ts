/**
 * Real-time signals for messaging.
 *
 * Everything goes to the participants' own user rooms (`user-<id>`), which every
 * authenticated socket joins at the handshake. Nobody joins a room named after a
 * conversation, so emitting to the conversation id — as the typing relay used
 * to — reached no one.
 *
 * Payloads are ids only; the page fetches the message itself through the
 * participant-checked REST route.
 */
import mongoose from 'mongoose';
import type { Server, Socket } from 'socket.io';
import Conversation from '../models/Conversation';
import { notify, RealtimePayload, userRoom } from '../utils/realtime';
import { logger } from '../utils/logger';

type ParticipantList = ReadonlyArray<unknown>;

export const participantIds = (participants: ParticipantList): string[] =>
  [...new Set(participants.map((p) => String((p as { _id?: unknown })?._id ?? p)))];

/** Signal every participant (the sender included, so their other tabs update). */
export const signalParticipants = (
  participants: ParticipantList,
  event: string,
  payload: RealtimePayload,
): void => {
  notify(event, payload, { users: participantIds(participants) });
};

/**
 * Forward a typing indicator to the other participants of a conversation.
 *
 * Called from the socket handler in server.ts for both `typing` and
 * `stopTyping`. The sender must be a participant; anything else is dropped
 * silently, as a socket has no reply channel worth using for it.
 */
export async function relayTyping(
  io: Server,
  socket: Socket,
  data: unknown,
  isTyping: boolean,
): Promise<void> {
  const userId = (socket as unknown as { userId?: string }).userId;
  const conversationId = (data as { conversationId?: unknown } | null)?.conversationId;
  if (!userId || typeof conversationId !== 'string' || !mongoose.Types.ObjectId.isValid(conversationId)) return;

  try {
    const conversation = await Conversation.findOne(
      { _id: conversationId, participants: userId },
      { participants: 1 },
    ).lean<{ participants: unknown[] }>();
    if (!conversation) return;

    const rooms = participantIds(conversation.participants)
      .filter((id) => id !== String(userId))
      .map(userRoom);
    if (rooms.length === 0) return;

    io.to(rooms).emit(isTyping ? 'userTyping' : 'userStoppedTyping', {
      conversationId,
      userId: String(userId),
    });
  } catch (error) {
    logger.warn(`Typing relay failed: ${(error as Error)?.message}`);
  }
}
