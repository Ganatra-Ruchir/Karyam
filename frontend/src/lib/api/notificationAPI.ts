import api from './client';

export interface NotificationPage<T = unknown> {
  success: boolean;
  count: number;
  unreadCount: number;
  hasMore: boolean;
  /** Pass as `before` to load the next (older) page; null on the last page. */
  nextCursor: string | null;
  data: T[];
}

export const notificationAPI = {
  getAll: async (unreadOnly = false, limit = 20) => {
    const response = await api.get('/notifications', { params: { unreadOnly, limit } });
    return response.data;
  },

  /** Newest first; `before` is the `nextCursor` of the previous page. */
  getPage: async <T = unknown>(
    params: { before?: string | null; limit?: number; unreadOnly?: boolean } = {},
  ): Promise<NotificationPage<T>> => {
    const { before, limit = 20, unreadOnly = false } = params;
    const response = await api.get('/notifications', {
      params: { limit, unreadOnly, ...(before ? { before } : {}) },
    });
    return response.data;
  },

  getUnreadCount: async (): Promise<number> => {
    const response = await api.get('/notifications/unread-count');
    return Number(response.data?.unreadCount ?? 0);
  },

  markAsRead: async (id: string) => {
    const response = await api.patch(`/notifications/${id}/read`);
    return response.data;
  },

  markAllAsRead: async () => {
    const response = await api.patch('/notifications/read-all');
    return response.data;
  },

  delete: async (id: string) => {
    const response = await api.delete(`/notifications/${id}`);
    return response.data;
  },
};

export default notificationAPI;
