import express from 'express';
import {
  getConversations,
  createConversation,
  getMessages,
  getMessage,
  sendMessage,
  editMessage,
  deleteMessage,
  downloadAttachment,
  addReaction,
  markAsRead,
  searchMessages,
  upload,
} from '../controllers/messageController';
import { peoplePickerHandler } from '../services/peopleDirectory';
import { protect } from '../middleware/auth.middleware';

const router = express.Router();

router.use(protect);

// Messaging is peer-to-peer: every team member may start a conversation, send
// into one, and react in one.
//
// Authorisation is per-conversation rather than per-role: each handler resolves
// the conversation and refuses anyone who is not a participant of it (see
// assertParticipant in the controller). Editing and deleting are further limited
// to the message's sender.
router.get('/people', peoplePickerHandler);
router.get('/conversations', getConversations);
router.post('/conversations', createConversation);
router.get('/conversations/:conversationId/messages', getMessages);
router.patch('/conversations/:conversationId/read', markAsRead);
router.post('/messages', upload.array('attachments', 5), sendMessage);
router.get('/messages/:messageId', getMessage);
router.patch('/messages/:messageId', editMessage);
router.delete('/messages/:messageId', deleteMessage);
// Attachments are served only here, to participants — never from /uploads.
router.get('/messages/:messageId/attachments/:attachmentId', downloadAttachment);
router.post('/messages/:messageId/reactions', addReaction);
router.get('/search', searchMessages);

export default router;
