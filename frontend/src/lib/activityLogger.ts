// Uses the centralized API client — consistent auth token, interceptors, deduplication
import api from '@/lib/api/client';
import { getAuthToken } from '@/lib/secureStorage';

interface ActivityLogData {
  // Sign-in and sign-out are recorded by the server; entries the browser sends
  // for them are ignored there.
  action: 'create' | 'update' | 'delete' | 'view' | 'login' | 'logout' | 'export' | 'import';
  resource: string;
  details: string;
  status?: 'success' | 'error' | 'warning';
  metadata?: Record<string, unknown>;
}

export interface ActivityLogRow {
  _id: string;
  timestamp: string;
  user: { _id: string; name: string; email: string } | null;
  action: string;
  resource: string;
  status: 'success' | 'error' | 'warning';
  origin: 'server' | 'client';
  details: string;
  ipAddress: string;
}

export interface ActivityStats {
  totalLogs: number;
  successCount: number;
  errorCount: number;
  warningCount: number;
  activeUsers: number;
  successRate: number;
}

const BATCH_SIZE = 10;
/** Entries kept while the server is unreachable; older ones are dropped. */
const MAX_QUEUE = 100;

class ActivityLogger {
  private static instance: ActivityLogger;
  private queue: ActivityLogData[] = [];
  private isProcessing = false;

  static getInstance(): ActivityLogger {
    if (!ActivityLogger.instance) {
      ActivityLogger.instance = new ActivityLogger();
    }
    return ActivityLogger.instance;
  }

  async log(data: ActivityLogData) {
    this.queue.push({ ...data, status: data.status || 'success' });
    if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
    this.processQueue();
  }

  private async processQueue() {
    if (this.isProcessing || this.queue.length === 0) return;

    this.isProcessing = true;
    const batch = this.queue.splice(0, BATCH_SIZE);
    let retryLater = false;

    try {
      if (!getAuthToken()) return; // not signed in — nothing to attribute these to
      const logs = batch.map(({ action, resource, details, status }) => ({ action, resource, details, status }));
      await api.post('/activity/batch', { logs });
    } catch (error: unknown) {
      const status = (error as { response?: { status?: number } })?.response?.status;
      // A rejected batch (4xx) will be rejected again; only a network failure
      // or a server error is worth retrying.
      if (!status || status >= 500) {
        this.queue.unshift(...batch);
        retryLater = true;
      }
    } finally {
      this.isProcessing = false;
      if (this.queue.length > 0) {
        setTimeout(() => this.processQueue(), retryLater ? 15000 : 1000);
      }
    }
  }
}

export const logActivity = (data: ActivityLogData) => {
  ActivityLogger.getInstance().log(data);
};

export const logUserAction = (
  action: ActivityLogData['action'],
  userId: string,
  details: string,
  metadata?: Record<string, unknown>
) => {
  logActivity({ action, resource: 'user', details: `User ${userId}: ${details}`, metadata });
};

export const logSystemAction = (
  action: ActivityLogData['action'],
  details: string,
  metadata?: Record<string, unknown>
) => {
  logActivity({ action, resource: 'system', details, metadata });
};

export const logError = (resource: string, details: string, error?: unknown) => {
  logActivity({
    action: 'view',
    resource,
    details,
    status: 'error',
    metadata: { error: (error as Error)?.message ?? String(error) },
  });
};

export interface ActivityLogFilters {
  action?: string;
  status?: string;
  resource?: string;
  user?: string;
  search?: string;
  startDate?: string;
  endDate?: string;
  page?: number;
  limit?: number;
}

/** Throws on failure so the screen can say so instead of showing an empty table. */
export const getActivityLogs = async (filters?: ActivityLogFilters) => {
  const params: Record<string, string> = {};
  Object.entries(filters || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') params[key] = String(value);
  });

  const response = await api.get('/activity', { params });
  const { data, pagination } = response.data ?? {};
  return {
    logs: (Array.isArray(data) ? data : []) as ActivityLogRow[],
    total: (pagination?.total ?? 0) as number,
    page: (pagination?.page ?? 1) as number,
    totalPages: (pagination?.pages ?? 1) as number,
  };
};

export const getActivityStats = async (): Promise<ActivityStats | null> => {
  const response = await api.get('/activity/stats');
  // The endpoint answers `{ success, data }`; the tiles read the figures
  // directly, so hand them the inner object.
  return response.data?.data ?? null;
};
