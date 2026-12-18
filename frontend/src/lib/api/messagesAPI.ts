import api from './client';

export interface MessagePerson {
  _id: string;
  name: string;
  email: string;
}

export interface MessageAttachment {
  _id?: string;
  url: string;
  name: string;
  type: string;
  size?: number;
}

export interface ChatMessage {
  _id: string;
  conversationId: string;
  sender: MessagePerson;
  content: string;
  attachments?: MessageAttachment[];
  reactions?: Array<{ user: string; emoji: string }>;
  readBy?: Array<{ user: string; readAt: string }>;
  replyTo?: ChatMessage;
  editedAt?: string;
  deletedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Conversation {
  _id: string;
  participants: MessagePerson[];
  isGroup: boolean;
  groupName?: string;
  lastMessageAt?: string;
  unreadCount?: number;
}

export interface MessagePage {
  messages: ChatMessage[];
  hasMore: boolean;
  nextCursor: string | null;
}

/** API path of a message attachment, for downloadViaApi / openViaApi / AuthedImage. */
export const attachmentPath = (messageId: string, attachmentId: string): string =>
  `/messages/messages/${messageId}/attachments/${attachmentId}`;

export const messagesAPI = {
  conversations: async (): Promise<Conversation[]> => {
    const res = await api.get('/messages/conversations');
    return Array.isArray(res.data) ? res.data : [];
  },

  /** A direct conversation with one person (returns the existing one if any). */
  startConversation: async (participantId: string): Promise<Conversation> => {
    const res = await api.post('/messages/conversations', { participantIds: [participantId], isGroup: false });
    return res.data;
  },

  /** The newest page, or the page just older than `before` (a message id). */
  page: async (conversationId: string, before?: string, limit = 50): Promise<MessagePage> => {
    const res = await api.get(`/messages/conversations/${conversationId}/messages`, {
      params: { limit, ...(before ? { before } : {}) },
    });
    const data = res.data;
    return {
      messages: Array.isArray(data?.messages) ? data.messages : [],
      hasMore: !!data?.hasMore,
      nextCursor: data?.nextCursor ?? null,
    };
  },

  get: async (messageId: string): Promise<ChatMessage> => {
    const res = await api.get(`/messages/messages/${messageId}`);
    return res.data;
  },

  send: async (form: FormData): Promise<ChatMessage> => {
    const res = await api.post('/messages/messages', form);
    return res.data;
  },

  edit: async (messageId: string, content: string): Promise<ChatMessage> => {
    const res = await api.patch(`/messages/messages/${messageId}`, { content });
    return res.data;
  },

  remove: async (messageId: string): Promise<void> => {
    await api.delete(`/messages/messages/${messageId}`);
  },

  react: async (messageId: string, emoji: string): Promise<ChatMessage> => {
    const res = await api.post(`/messages/messages/${messageId}/reactions`, { emoji });
    return res.data;
  },

  markRead: async (conversationId: string): Promise<void> => {
    await api.patch(`/messages/conversations/${conversationId}/read`);
  },

  /** People the caller can start a conversation with (active; id, name, email). */
  people: async (search = '', limit = 20): Promise<MessagePerson[]> => {
    const res = await api.get('/messages/people', { params: { search, limit } });
    return Array.isArray(res.data?.data) ? res.data.data : [];
  },
};

export default messagesAPI;
