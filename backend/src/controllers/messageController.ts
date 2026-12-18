import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { UPLOADS_ROOT } from '../utils/safeUploadPath';
import Message from '../models/Message';
import Conversation from '../models/Conversation';
import User from '../models/User';
import { isUserOnline } from '../utils/socketManager';
import { logger } from '../utils/logger';
import { pickFields } from '../utils/pickFields';
import { searchRegex } from '../utils/textSafety';
import { notifyUser } from '../services/notificationService';
import { participantIds, signalParticipants } from '../services/messagingRealtime';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import {
  attachmentTypeFor,
  safeAttachmentFilename,
  unsupportedAttachmentMessage,
} from '../constants/messageAttachments';

const uploadDir = path.join(UPLOADS_ROOT, 'messages');
const STORED_URL_PREFIX = '/uploads/messages/';

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_CONTENT_LENGTH = 5000;
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;
const MAX_GROUP_SIZE = 50;
/** A recipient who has not read a conversation is emailed about it at most this often. */
const EMAIL_THROTTLE_MS = 6 * 60 * 60 * 1000;

const storage = multer.diskStorage({
  // Created per request rather than once at module load: the directory is not
  // in version control, so a fresh deployment has no `messages/` folder and a
  // container restart can hand back an empty volume.
  destination: (_req, _file, cb) => {
    try {
      fs.mkdirSync(uploadDir, { recursive: true });
      cb(null, uploadDir);
    } catch (err) {
      cb(err as Error, uploadDir);
    }
  },
  // Random prefix: the stored name must not be guessable from the original.
  filename: (_req, file, cb) =>
    cb(null, `${crypto.randomBytes(12).toString('hex')}-${safeAttachmentFilename(file.originalname)}`),
});

const messageUpload = multer({
  storage,
  limits: { fileSize: MAX_ATTACHMENT_BYTES },
  fileFilter: (_req, file, cb) => {
    if (attachmentTypeFor(file.originalname)) {
      cb(null, true);
    } else {
      cb(new UnsupportedAttachmentError(file.originalname));
    }
  },
});

class UnsupportedAttachmentError extends Error {
  constructor(originalname: string) {
    super(unsupportedAttachmentMessage(originalname));
    this.name = 'UnsupportedAttachmentError';
  }
}

/**
 * Multer's own failures — too large, too many, an unsupported type, a disk that
 * will not take the write — reach the shared error middleware carrying no
 * status, so every one of them was reported as a 500. Answer them here, in the
 * terms the sender can act on.
 */
export const upload = {
  array: (field: string, maxCount: number) => {
    const handler = messageUpload.array(field, maxCount);
    return (req: Request, res: Response, next: NextFunction) => {
      handler(req, res, (err: any) => {
        if (!err) return next();

        if (err instanceof UnsupportedAttachmentError) {
          return res.status(415).json({ message: err.message });
        }
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            return res.status(413).json({
              message: `Each attachment must be ${MAX_ATTACHMENT_BYTES / (1024 * 1024)}MB or smaller`,
            });
          }
          if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
            return res.status(400).json({ message: `At most ${maxCount} attachments per message` });
          }
          return res.status(400).json({ message: err.message });
        }

        logger.error(`Message attachment upload failed: ${err?.message || err}`);
        return res.status(500).json({ message: 'Could not store the attachment' });
      });
    };
  },
};

/**
 * The file on disk behind a stored attachment url, or null when the url does not
 * name a file inside the messages upload folder. Every read and unlink goes
 * through this, so a crafted url can never reach outside that folder.
 */
const storedAttachmentPath = (url: unknown): string | null => {
  if (typeof url !== 'string' || !url.startsWith(STORED_URL_PREFIX)) return null;
  const name = path.basename(url);
  if (!name || name === '.' || name === '..') return null;
  const full = path.resolve(uploadDir, name);
  return full.startsWith(uploadDir + path.sep) ? full : null;
};

const removeFile = (full: string | null): void => {
  if (!full) return;
  fs.promises.unlink(full).catch((err: NodeJS.ErrnoException) => {
    if (err?.code !== 'ENOENT') logger.warn(`Could not remove message attachment: ${err?.message}`);
  });
};

/** Discard what multer stored for a request that is being refused. */
const discardUploads = (req: Request): void => {
  for (const file of (req.files as Express.Multer.File[] | undefined) ?? []) {
    const full = path.resolve(file.path);
    removeFile(full.startsWith(uploadDir + path.sep) ? full : null);
  }
};

const callerOf = (req: Request): { id: string; role: string } => {
  const user = (req as any).user ?? {};
  return { id: String(user._id ?? user.id ?? ''), role: String(user.role ?? '') };
};

const isValidId = (value: unknown): value is string =>
  typeof value === 'string' && mongoose.Types.ObjectId.isValid(value);

const hasRootParticipant = (conversation: any): boolean =>
  (conversation.participants as any[]).some((p: any) => p?.role === 'root');

/**
 * The conversation `userId` is entitled to act on, or null.
 *
 * Membership is the only thing that grants access to a conversation's contents:
 * being root does not put you in someone else's thread, and not being root never
 * kept you out of your own. Every read and write below goes through this, so a
 * conversation id guessed or copied from elsewhere resolves to nothing.
 *
 * Non-root callers additionally cannot see a conversation that has a root
 * participant, which is the pre-existing visibility rule and is kept as-is.
 */
async function assertParticipant(
  conversationId: unknown,
  userId: string,
  userRole: string,
) {
  if (!isValidId(String(conversationId ?? ''))) return null;

  const conversation = await Conversation.findOne({
    _id: String(conversationId),
    participants: userId,
  }).populate('participants', 'role');

  if (!conversation) return null;
  if (userRole !== 'root' && hasRootParticipant(conversation)) return null;

  return conversation;
}

/** The message `messageId` plus its conversation, if the caller is in it. */
async function messageForParticipant(messageId: unknown, caller: { id: string; role: string }) {
  if (!isValidId(messageId)) return null;
  const message = await Message.findById(messageId);
  if (!message) return null;
  const conversation = await assertParticipant(message.conversationId.toString(), caller.id, caller.role);
  return conversation ? { message, conversation } : null;
}

const populateMessage = async (message: any) => {
  await message.populate('sender', 'name email');
  await message.populate({ path: 'replyTo', populate: { path: 'sender', select: 'name email' } });
  return message;
};

/**
 * Tell recipients who are not connected that a message is waiting — in the bell
 * and by email, each under their 'messages' preference. At most one per
 * conversation per recipient until they read it (and never more than one per
 * throttle window), claimed atomically so concurrent sends cannot double up.
 * The message text is not included: the notification points to the thread.
 */
async function notifyOfflineRecipients(conversation: any, senderId: string, senderName: string): Promise<void> {
  const hasRoot = hasRootParticipant(conversation);
  const recipients = (conversation.participants as any[])
    .filter((p: any) => String(p?._id ?? p) !== senderId)
    // A non-root member cannot open a conversation that includes root.
    .filter((p: any) => !hasRoot || p?.role === 'root')
    .map((p: any) => String(p?._id ?? p))
    .filter((id) => !isUserOnline(id));

  const now = new Date();
  const label = conversation.isGroup && conversation.groupName ? ` in ${conversation.groupName}` : '';

  await Promise.all(recipients.map(async (recipientId) => {
    const key = `emailNotifiedAt.${recipientId}`;
    const claimed = await Conversation.updateOne(
      {
        _id: conversation._id,
        $or: [{ [key]: { $exists: false } }, { [key]: { $lt: new Date(now.getTime() - EMAIL_THROTTLE_MS) } }],
      },
      { $set: { [key]: now } },
    );
    if (claimed.modifiedCount !== 1) return;

    await notifyUser({
      userId: recipientId,
      type: 'MESSAGE_RECEIVED',
      title: `New message from ${senderName}`,
      message: `${senderName} sent you a message${label}. Open Messages to read it.`,
      category: 'messages',
      email: { subject: `New message from ${senderName}`, linkPath: '/dashboard/messages' },
    });
  }));
}

export const getConversations = async (req: Request, res: Response) => {
  try {
    const caller = callerOf(req);

    let conversations = await Conversation.find({ participants: caller.id })
      .populate('participants', 'name email role')
      .sort({ lastMessageAt: -1 })
      .limit(500);

    // Hide conversations that include root users from non-root users
    if (caller.role !== 'root') {
      conversations = conversations.filter(conv => !hasRootParticipant(conv));
    }

    const me = new mongoose.Types.ObjectId(caller.id);
    const counts = await Message.aggregate<{ _id: mongoose.Types.ObjectId; unread: number }>([
      {
        $match: {
          conversationId: { $in: conversations.map(c => c._id) },
          sender: { $ne: me },
          'readBy.user': { $ne: me },
          deletedAt: { $exists: false },
        },
      },
      { $group: { _id: '$conversationId', unread: { $sum: 1 } } },
    ]);
    const unreadBy = new Map(counts.map(c => [String(c._id), c.unread]));

    res.json(conversations.map((conv) => {
      const convObj: any = conv.toObject();
      // Role decides visibility above; it is not the client's business.
      convObj.participants = (convObj.participants as any[]).map((p: any) => ({
        _id: p._id,
        name: p.name,
        email: p.email,
      }));
      return { ...convObj, unreadCount: unreadBy.get(String(conv._id)) ?? 0 };
    }));
  } catch (error: any) {
    logger.error(`Get conversations error: ${error?.message}`);
    res.status(500).json({ message: 'Could not load conversations' });
  }
};

export const createConversation = async (req: Request, res: Response) => {
  try {
    const caller = callerOf(req);
    const body = pickFields(req.body, ['participantIds', 'isGroup', 'groupName']);
    const { participantIds: requested } = body;

    if (body.isGroup !== undefined && typeof body.isGroup !== 'boolean') {
      return res.status(400).json({ message: 'isGroup must be true or false' });
    }
    const isGroup = body.isGroup === true;

    // The participant list is untrusted input: it has to be real ids, of real,
    // active users, before it becomes a conversation.
    if (!Array.isArray(requested) || requested.length === 0) {
      return res.status(400).json({ message: 'At least one participant is required' });
    }
    if (!requested.every((id: unknown) => isValidId(id))) {
      return res.status(400).json({ message: 'One or more participants not found' });
    }

    // De-duplicate, and drop the caller: they are added once, below.
    const others = [...new Set<string>(requested as string[])].filter((id) => id !== caller.id);
    if (others.length === 0) {
      return res.status(400).json({ message: 'A conversation needs someone other than yourself' });
    }
    if (!isGroup && others.length !== 1) {
      return res.status(400).json({ message: 'A direct conversation is with exactly one person; start a group for more' });
    }
    if (others.length + 1 > MAX_GROUP_SIZE) {
      return res.status(400).json({ message: `A group can have at most ${MAX_GROUP_SIZE} people` });
    }

    let groupName: string | undefined;
    if (isGroup) {
      groupName = typeof body.groupName === 'string' ? body.groupName.trim().slice(0, 100) : '';
      if (!groupName) return res.status(400).json({ message: 'A group needs a name' });
    }

    const found = await User.find({ _id: { $in: others }, status: 'active' }).select('_id role').lean();
    if (found.length !== others.length) {
      return res.status(404).json({ message: 'One or more participants not found' });
    }

    // Non-root users cannot start conversations with root users.
    if (caller.role !== 'root' && found.some((u: any) => u.role === 'root')) {
      return res.status(404).json({ message: 'One or more participants not found' });
    }

    const participants = [caller.id, ...others];

    if (!isGroup) {
      const existing = await Conversation.findOne({
        isGroup: false,
        participants: { $all: participants, $size: 2 },
      }).populate('participants', 'name email');
      if (existing) return res.json(existing);
    }

    const conversation = await Conversation.create({
      participants,
      isGroup,
      groupName,
      createdBy: caller.id,
    });

    const populated = await conversation.populate('participants', 'name email');
    signalParticipants(participants, 'conversationCreated', { conversationId: String(conversation._id) });
    res.status(201).json(populated);
  } catch (error: any) {
    logger.error(`Create conversation error: ${error?.message}`);
    res.status(500).json({ message: 'Could not start the conversation' });
  }
};

/**
 * A page of a conversation, oldest first within the page.
 *
 * `before` is the id of the oldest message the client already has (a timestamp
 * is also accepted); the page holds the messages just older than it. `hasMore`
 * says whether there is anything older still.
 */
export const getMessages = async (req: Request, res: Response) => {
  try {
    const { conversationId } = req.params;
    const caller = callerOf(req);

    // Reading a thread requires being in it.
    if (!(await assertParticipant(conversationId, caller.id, caller.role))) {
      return res.status(404).json({ message: 'Conversation not found' });
    }

    const parsedLimit = Number.parseInt(String(req.query.limit ?? ''), 10);
    const limit = Number.isFinite(parsedLimit) && parsedLimit > 0
      ? Math.min(parsedLimit, MAX_PAGE_SIZE)
      : DEFAULT_PAGE_SIZE;

    const query: Record<string, unknown> = { conversationId };
    const before = req.query.before;
    if (before !== undefined) {
      if (isValidId(before)) {
        const anchor = await Message.findOne({ _id: before, conversationId }).select('createdAt').lean();
        if (!anchor) return res.status(400).json({ message: 'Invalid cursor' });
        query.$or = [
          { createdAt: { $lt: anchor.createdAt } },
          { createdAt: anchor.createdAt, _id: { $lt: anchor._id } },
        ];
      } else {
        const at = typeof before === 'string' ? new Date(before) : new Date(NaN);
        if (Number.isNaN(at.getTime())) return res.status(400).json({ message: 'Invalid cursor' });
        query.createdAt = { $lt: at };
      }
    }

    const rows = await Message.find(query)
      .populate('sender', 'name email')
      .populate({ path: 'replyTo', populate: { path: 'sender', select: 'name email' } })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit).reverse();

    res.json({
      messages: page,
      hasMore,
      nextCursor: hasMore && page.length ? String(page[0]._id) : null,
    });
  } catch (error: any) {
    logger.error(`Get messages error: ${error?.message}`);
    res.status(500).json({ message: 'Could not load messages' });
  }
};

/** One message, for a page that was told by socket that it arrived or changed. */
export const getMessage = async (req: Request, res: Response) => {
  try {
    const found = await messageForParticipant(req.params.messageId, callerOf(req));
    if (!found) return res.status(404).json({ message: 'Message not found' });
    res.json(await populateMessage(found.message));
  } catch (error: any) {
    logger.error(`Get message error: ${error?.message}`);
    res.status(500).json({ message: 'Could not load the message' });
  }
};

export const sendMessage = async (req: Request, res: Response) => {
  try {
    const caller = callerOf(req);
    const { conversationId, replyTo } = req.body;
    const content = typeof req.body.content === 'string' ? req.body.content.trim() : '';
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];

    // Posting into a thread requires being in it.
    const conversation = await assertParticipant(conversationId, caller.id, caller.role);
    if (!conversation) {
      discardUploads(req);
      return res.status(404).json({ message: 'Conversation not found' });
    }
    if (!content && files.length === 0) {
      return res.status(400).json({ message: 'A message needs text or an attachment' });
    }
    if (content.length > MAX_CONTENT_LENGTH) {
      discardUploads(req);
      return res.status(400).json({ message: `A message can be at most ${MAX_CONTENT_LENGTH} characters` });
    }

    if (replyTo) {
      // A reply may only point at a message in this same conversation; otherwise
      // the populate below would hand its content to anyone who knew the id.
      const validReply = isValidId(String(replyTo))
        && (await Message.exists({ _id: String(replyTo), conversationId: conversation._id }));
      if (!validReply) {
        discardUploads(req);
        return res.status(400).json({ message: 'Invalid message to reply to' });
      }
    }

    const attachments = files.map((file) => ({
      url: `${STORED_URL_PREFIX}${file.filename}`,
      name: file.originalname,
      // The extension's agreed type, not `file.mimetype`, which the client chose.
      type: attachmentTypeFor(file.originalname) ?? 'application/octet-stream',
      size: file.size,
    }));

    const now = new Date();
    const message = await Message.create({
      conversationId: conversation._id,
      sender: caller.id,
      content,
      readBy: [{ user: caller.id, readAt: now }],
      ...(attachments.length ? { attachments } : {}),
      ...(replyTo ? { replyTo: String(replyTo) } : {}),
    });

    await Conversation.updateOne(
      { _id: conversation._id },
      { lastMessage: message._id, lastMessageAt: now },
    );

    const populated = await populateMessage(message);

    signalParticipants(conversation.participants, 'newMessage', {
      messageId: String(message._id),
      conversationId: String(conversation._id),
      senderId: caller.id,
    });

    const senderName = (populated.sender as any)?.name || 'A colleague';
    notifyOfflineRecipients(conversation, caller.id, senderName).catch((err) =>
      logger.warn(`Message notification failed: ${(err as Error)?.message}`),
    );

    res.status(201).json(populated);
  } catch (error: any) {
    discardUploads(req);
    logger.error(`Send message error: ${error?.message || error}`);
    res.status(500).json({ message: 'Could not send the message' });
  }
};

/** Change the text of your own message. */
export const editMessage = async (req: Request, res: Response) => {
  try {
    const caller = callerOf(req);
    const found = await messageForParticipant(req.params.messageId, caller);
    if (!found) return res.status(404).json({ message: 'Message not found' });
    const { message, conversation } = found;

    if (String(message.sender) !== caller.id) {
      return res.status(403).json({ message: 'You can only edit your own messages' });
    }
    if (message.deletedAt) return res.status(409).json({ message: 'This message was deleted' });

    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!content && !(message.attachments?.length)) {
      return res.status(400).json({ message: 'A message needs text; delete it instead' });
    }
    if (content.length > MAX_CONTENT_LENGTH) {
      return res.status(400).json({ message: `A message can be at most ${MAX_CONTENT_LENGTH} characters` });
    }

    if (content !== message.content) {
      message.content = content;
      message.editedAt = new Date();
      await message.save();
      signalParticipants(conversation.participants, 'messageUpdated', {
        messageId: String(message._id),
        conversationId: String(conversation._id),
      });
    }

    res.json(await populateMessage(message));
  } catch (error: any) {
    logger.error(`Edit message error: ${error?.message}`);
    res.status(500).json({ message: 'Could not edit the message' });
  }
};

/**
 * Delete your own message. The slot stays in the thread ("message deleted") so
 * replies to it still make sense; its text, files and reactions are removed.
 */
export const deleteMessage = async (req: Request, res: Response) => {
  try {
    const caller = callerOf(req);
    const found = await messageForParticipant(req.params.messageId, caller);
    if (!found) return res.status(404).json({ message: 'Message not found' });
    const { message, conversation } = found;

    if (String(message.sender) !== caller.id) {
      return res.status(403).json({ message: 'You can only delete your own messages' });
    }
    if (message.deletedAt) return res.json({ message: 'Message deleted' });

    const files = (message.attachments ?? []).map(a => storedAttachmentPath(a.url));
    await Message.updateOne(
      { _id: message._id },
      { $set: { deletedAt: new Date(), content: '', attachments: [], reactions: [] } },
    );
    files.forEach(removeFile);

    signalParticipants(conversation.participants, 'messageDeleted', {
      messageId: String(message._id),
      conversationId: String(conversation._id),
    });

    res.json({ message: 'Message deleted' });
  } catch (error: any) {
    logger.error(`Delete message error: ${error?.message}`);
    res.status(500).json({ message: 'Could not delete the message' });
  }
};

/**
 * Stream a message attachment to a participant of its conversation.
 *
 * Always as a download, with the type the server stored and `nosniff`, so a
 * file is never rendered as a page on the API's origin.
 */
export const downloadAttachment = async (req: Request, res: Response) => {
  try {
    const { attachmentId } = req.params;
    const found = await messageForParticipant(req.params.messageId, callerOf(req));
    if (!found || found.message.deletedAt || !isValidId(attachmentId)) {
      return res.status(404).json({ message: 'Attachment not found' });
    }

    const attachment = found.message.attachments?.find(a => String(a._id) === attachmentId);
    const full = storedAttachmentPath(attachment?.url);
    if (!attachment || !full) return res.status(404).json({ message: 'Attachment not found' });

    let size: number;
    try {
      size = (await fs.promises.stat(full)).size;
    } catch {
      return res.status(404).json({ message: 'Attachment not found' });
    }

    const name = String(attachment.name || path.basename(full));
    const asciiName = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '');
    res.set('Content-Type', attachment.type || 'application/octet-stream');
    res.set('Content-Length', String(size));
    res.set('Content-Disposition', `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cache-Control', 'private, no-store');

    const stream = fs.createReadStream(full);
    stream.on('error', (err) => {
      logger.error(`Attachment stream failed: ${err?.message}`);
      if (!res.headersSent) res.status(500).end();
      else res.destroy(err);
    });
    stream.pipe(res);
  } catch (error: any) {
    logger.error(`Download attachment error: ${error?.message}`);
    if (!res.headersSent) res.status(500).json({ message: 'Could not download the attachment' });
  }
};

export const addReaction = async (req: Request, res: Response) => {
  try {
    const caller = callerOf(req);
    const emoji = typeof req.body?.emoji === 'string' ? req.body.emoji.trim() : '';
    if (!emoji || emoji.length > 16) {
      return res.status(400).json({ message: 'A reaction emoji is required' });
    }

    // Reacting is a write to someone else's thread unless you are in it.
    const found = await messageForParticipant(req.params.messageId, caller);
    if (!found) return res.status(404).json({ message: 'Message not found' });
    const { message, conversation } = found;
    if (message.deletedAt) return res.status(409).json({ message: 'This message was deleted' });

    const mine = (r: { user: unknown; emoji: string }) => String(r.user) === caller.id && r.emoji === emoji;
    if (message.reactions?.some(mine)) {
      message.reactions = message.reactions.filter(r => !mine(r));
    } else {
      message.reactions = message.reactions || [];
      message.reactions.push({ user: new mongoose.Types.ObjectId(caller.id), emoji });
    }

    await message.save();

    signalParticipants(conversation.participants, 'messageReaction', {
      messageId: String(message._id),
      conversationId: String(conversation._id),
    });

    res.json(await populateMessage(message));
  } catch (error: any) {
    logger.error(`Reaction error: ${error?.message}`);
    res.status(500).json({ message: 'Could not save the reaction' });
  }
};

export const markAsRead = async (req: Request, res: Response) => {
  try {
    const caller = callerOf(req);
    const { conversationId } = req.params;

    const conversation = await assertParticipant(conversationId, caller.id, caller.role);
    if (!conversation) {
      return res.status(404).json({ message: 'Conversation not found' });
    }

    const result = await Message.updateMany(
      {
        conversationId: conversation._id,
        sender: { $ne: caller.id },
        'readBy.user': { $ne: caller.id },
      },
      {
        $push: { readBy: { user: caller.id, readAt: new Date() } },
      }
    );

    // Caught up: the next message after this may email them again.
    await Conversation.updateOne(
      { _id: conversation._id },
      { $unset: { [`emailNotifiedAt.${caller.id}`]: 1 } },
    );

    // Senders' read ticks and the reader's own unread badge in other tabs.
    if (result.modifiedCount > 0) {
      signalParticipants(participantIds(conversation.participants), 'messagesRead', {
        conversationId: String(conversation._id),
        userId: caller.id,
      });
    }

    res.json({ message: 'Messages marked as read' });
  } catch (error: any) {
    logger.error(`Mark read error: ${error?.message}`);
    res.status(500).json({ message: 'Could not mark messages as read' });
  }
};

export const searchMessages = async (req: Request, res: Response) => {
  try {
    const caller = callerOf(req);
    const { query } = req.query;
    if (typeof query !== 'string' || !query.trim() || query.length > 100) {
      return res.status(400).json({ message: 'A search query of up to 100 characters is required' });
    }
    const pattern = searchRegex(query);
    if (!pattern) return res.status(400).json({ message: 'A search query is required' });

    const conversations = await Conversation.find({ participants: caller.id })
      .select('_id participants')
      .populate('participants', 'role');

    const visible = caller.role === 'root'
      ? conversations
      : conversations.filter(conv => !hasRootParticipant(conv));

    const messages = await Message.find({
      conversationId: { $in: visible.map((c) => c._id) },
      content: pattern,
      deletedAt: { $exists: false },
    })
      .populate('sender', 'name email')
      .populate('conversationId', 'isGroup groupName')
      .sort({ createdAt: -1 })
      .limit(50);

    res.json(messages);
  } catch (error: any) {
    logger.error(`Search messages error: ${error?.message}`);
    res.status(500).json({ message: 'Could not search messages' });
  }
};
