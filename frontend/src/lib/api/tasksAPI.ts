import api from './client';
import { downloadViaApi } from './download';

export interface ChecklistItem {
  _id: string;
  title: string;
  completed: boolean;
  completedAt?: string;
  completedBy?: { _id: string; name: string };
  order: number;
}

export interface TimerSession {
  _id: string;
  startedAt: string;
  endedAt?: string;
  durationSeconds?: number;
  user: { _id: string; name: string };
}

export interface ActivityLogEntry {
  _id: string;
  action: string;
  description: string;
  user: { _id: string; name: string };
  timestamp: string;
  meta?: Record<string, any>;
}

export type TaskCategory =
  | 'Coordination'
  | 'Documentation'
  | 'Execution'
  | 'Planning'
  | 'Monitoring'
  | 'Field Work'
  | 'Communication'
  | 'Procurement'
  | 'Training'
  | 'Research'
  | 'Design'
  | 'Follow up';

export interface Task {
  _id: string;
  title: string;
  description: string;
  status: 'todo' | 'in-progress' | 'review' | 'feedback' | 'completed';
  /** Who is expected to review the submission. Defaults to the assigner. */
  reviewer?: { _id: string; name?: string; email?: string } | string;
  reviewRequestedAt?: string;
  /** Feedback is expected by this time — 24h after entering review by default. */
  reviewDueAt?: string;
  /** Server-computed on the review queue. */
  reviewOverdue?: boolean;
  lateSubmissionReason?: string;
  priority: 'low' | 'medium' | 'high' | 'critical';
  category?: TaskCategory;
  taskType: 'general' | 'project';
  project?: {
    _id: string;
    name: string;
  };
  assignedTo: {
    _id: string;
    firstName: string;
    lastName: string;
    name?: string;
    email?: string;
    userId?: string;
  };
  assignedBy: {
    _id: string;
    firstName: string;
    lastName: string;
    name?: string;
    email?: string;
    userId?: string;
  };
  dueDate: string;
  estimatedHours?: number;
  actualHours?: number;
  tags?: string[];
  comments: Array<{
    _id?: string;
    user: {
      _id: string;
      firstName?: string;
      lastName?: string;
      name?: string;
    };
    comment: string;
    createdAt: string;
  }>;
  attachments?: Array<{
    _id?: string;
    name: string;
    url: string;
    /** Bytes, for an uploaded file. Absent on a link. */
    size?: number;
    /** Absent on records written before links were supported — treat as 'file'. */
    kind?: 'file' | 'link';
    uploadedBy: { _id: string; name: string };
    uploadedAt: string;
  }>;
  checklist?: ChecklistItem[];
  timerSessions?: TimerSession[];
  totalTimerSeconds?: number;
  activeTimerSession?: { startedAt: string; user: string };
  parentTask?: string;
  activityLog?: ActivityLogEntry[];
  isArchived: boolean;
  isOverdue?: boolean;
  assignedAt?: string;
  assignDate?: string;
  delays: Array<{
    status: string;
    reason: string;
    timestamp: string;
  }>;
  /** The assignee's attestation that their part of the work is finished. */
  completedFromMySide?: boolean;
  completedFromMySideAt?: string;
  /** Outcome of the reviewer's decision on the submission. */
  review?: {
    decision: 'approved' | 'rework';
    rating?: number;
    reason?: string;
    reviewedBy: string;
    reviewedAt: string;
  };
  createdAt: string;
  updatedAt: string;
}

export interface CreateTaskData {
  /** Omit to default to the assigner, which is what the server does. */
  reviewer?: string;
  title: string;
  description: string;
  project?: string;
  assignedTo: string;
  assignedBy: string;
  priority: 'low' | 'medium' | 'high' | 'critical';
  /** The server starts new work in To Do or In Progress, whatever is sent. */
  status?: 'todo' | 'in-progress' | 'review' | 'completed';
  taskType?: 'general' | 'project';
  category?: TaskCategory;
  dueDate?: string;
  estimatedHours?: number;
  tags?: string[];
  parentTask?: string;
  assignDate?: string;
}

export interface UpdateTaskData {
  title?: string;
  description?: string;
  assignedTo?: string;
  assignedBy?: string;
  priority?: 'low' | 'medium' | 'high' | 'critical';
  /** The server accepts only the working states here (400 USE_STATUS_ENDPOINT otherwise). */
  status?: 'todo' | 'in-progress' | 'review' | 'completed';
  category?: TaskCategory;
  dueDate?: string;
  estimatedHours?: number;
  actualHours?: number;
  tags?: string[];
  updatedBy?: string;
  assignDate?: string;
}

/** Monthly task submission cutoff state, as reported by the server. */
export interface TaskSubmissionWindow {
  /** The window is closed for ordinary users right now. */
  locked: boolean;
  /** The caller holds `override_task_submission_deadline`. */
  canOverride: boolean;
  /** The caller may write: window open, or override held. */
  canSubmit: boolean;
  /** ISO timestamp when the window reopens, or null while it is open. */
  reopensAt: string | null;
}

/** Server-side paging metadata returned alongside `GET /tasks`. */
export interface TaskPagination {
  total: number;
  page: number;
  limit: number;
  pages: number;
}

export interface TaskPage {
  tasks: Task[];
  pagination: TaskPagination;
}

/** Normalise the several shapes `GET /tasks` has historically returned. */
const readTaskList = (data: unknown): Task[] => {
  if (Array.isArray(data)) return data as Task[];
  const body = (data ?? {}) as { tasks?: unknown; data?: unknown };
  if (Array.isArray(body.tasks)) return body.tasks as Task[];
  if (Array.isArray(body.data)) return body.data as Task[];
  return [];
};

/** Board counters, as returned by `GET /tasks/stats`. */
export interface TaskStats {
  total: number;
  todo: number;
  inProgress: number;
  review: number;
  feedback: number;
  completed: number;
  /** Completed tasks whether archived or not, even when `isArchived` narrows the rest. */
  completedOverall?: number;
  overdue: number;
  completionRate: number;
}

/**
 * `scope` mirrors the task board's tabs (`mine` = assigned to me, `by-me` = I
 * assigned, `review` = waiting on my review; omitted = everything I can see).
 * `isArchived` limits the counts to the active board or the archive.
 */
export interface TaskStatsParams {
  scope?: 'mine' | 'by-me' | 'review';
  isArchived?: boolean;
}

export const tasksAPI = {
  getAll: async (params = {}) => {
    const response = await api.get('/tasks', { params });
    return readTaskList(response.data);
  },

  /**
   * Same endpoint as `getAll`, but keeps the paging metadata. The server caps a
   * page at 50 by default, so a caller that drops `pagination` silently shows a
   * truncated list — anything rendering "all" tasks must page through this.
   */
  getAllPaged: async (params: Record<string, unknown> = {}): Promise<TaskPage> => {
    const response = await api.get('/tasks', { params });
    const tasks = readTaskList(response.data);
    const pagination = (response.data as { pagination?: TaskPagination })?.pagination;
    return {
      tasks,
      pagination: pagination ?? { total: tasks.length, page: 1, limit: tasks.length, pages: 1 },
    };
  },

  // Get tasks for a specific project
  getByProject: async (projectId: string) => {
    const response = await api.get(`/projects/${projectId}/tasks`);
    return response.data;
  },

  // Get task by ID
  getById: async (id: string) => {
    const response = await api.get(`/tasks/${id}`);
    return response.data;
  },

  // Create new task
  create: async (taskData: CreateTaskData) => {
    const response = await api.post('/tasks', taskData);
    return response.data;
  },

  // Update task
  update: async (id: string, taskData: UpdateTaskData) => {
    const response = await api.put(`/tasks/${id}`, taskData);
    return response.data;
  },

  // Delete task
  delete: async (id: string) => {
    const response = await api.delete(`/tasks/${id}`);
    return response.data;
  },

  // Update task status
  // `completedFromMySide` is the assignee's own attestation; the server rejects
  // it from anyone else, so only send it when the caller is the assignee.
  updateStatus: async (
    id: string,
    status: string,
    user?: string,
    completedFromMySide?: boolean,
    /**
     * Submitting for review carries the time actually spent, and a reason when
     * the task is past its due date plus any configured grace. The server 400s
     * with code LATE_SUBMISSION_REASON_REQUIRED if the reason is missing.
     */
    submission?: { actualHours?: number; lateSubmissionReason?: string },
  ) => {
    const response = await api.patch(`/tasks/${id}/status`, {
      status, user, completedFromMySide, ...submission,
    });
    return response.data;
  },

  /** Reassign who reviews. Assigner or a `review_task_submissions` holder. */
  setReviewer: async (id: string, reviewer: string) => {
    const response = await api.patch(`/tasks/${id}/reviewer`, { reviewer });
    return response.data;
  },

  /**
   * Submissions awaiting review, soonest deadline first.
   *
   * `mine` restricts it to the ones this person has to decide on. Without it a
   * holder of `review_task_submissions` gets the organisation's whole queue,
   * which is what the Feedback page wants and what the sidebar badge must not
   * have — a count of other people's work never falls to zero by acting.
   */
  awaitingMyReview: async (options?: { mine?: boolean }) => {
    const response = await api.get('/tasks/awaiting-review', {
      params: options?.mine ? { mine: true } : undefined,
    });
    return (response.data?.data ?? []) as Task[];
  },

  /**
   * This person's own work sitting in review, waiting on somebody else's
   * decision. The counterpart to awaitingMyReview.
   */
  myWorkAwaitingDecision: async () => {
    const response = await api.get('/tasks/awaiting-decision');
    return (response.data?.data ?? []) as Task[];
  },

  unarchive: async (id: string) => {
    const response = await api.patch(`/tasks/${id}/unarchive`);
    return response.data;
  },

  // Add comment to task
  addComment: async (id: string, comment: string, user: string, mentionedUserIds: string[] = []) => {
    const response = await api.post(`/tasks/${id}/comments`, { comment, user, mentionedUserIds });
    return response.data;
  },

  // Get task timeline
  getTimeline: async (id: string) => {
    const response = await api.get(`/tasks/${id}/timeline`);
    return response.data;
  },

  // Get task stats
  /**
   * Board counters, counted on the server.
   *
   * Not derived from `getAll`: accepting a task archives it, and the list hides
   * archived work, so a client-side count of completed tasks was always zero.
   */
  getStats: async (params?: TaskStatsParams): Promise<TaskStats> => {
    const response = await api.get('/tasks/stats', { params });
    return response.data?.data ?? response.data;
  },

  // Whether the monthly submission window is currently open for this caller.
  // The server enforces it regardless; this only shapes the UI.
  getSubmissionWindow: async (): Promise<TaskSubmissionWindow> => {
    const response = await api.get('/tasks/submission-window');
    return response.data?.data;
  },

  // ── Checklist ─────────────────────────────────────────────────────────────
  addChecklistItem: async (id: string, title: string) => {
    const response = await api.post(`/tasks/${id}/checklist`, { title });
    return response.data;
  },

  updateChecklistItem: async (id: string, itemId: string, data: { completed?: boolean; title?: string }) => {
    const response = await api.patch(`/tasks/${id}/checklist/${itemId}`, data);
    return response.data;
  },

  deleteChecklistItem: async (id: string, itemId: string) => {
    const response = await api.delete(`/tasks/${id}/checklist/${itemId}`);
    return response.data;
  },

  // ── Timer ─────────────────────────────────────────────────────────────────
  startTimer: async (id: string) => {
    const response = await api.post(`/tasks/${id}/timer/start`);
    return response.data;
  },

  stopTimer: async (id: string) => {
    const response = await api.post(`/tasks/${id}/timer/stop`);
    return response.data;
  },

  // ── Sub-tasks ─────────────────────────────────────────────────────────────
  getSubTasks: async (id: string) => {
    const response = await api.get(`/tasks/${id}/subtasks`);
    return response.data;
  },

  createSubTask: async (id: string, data: CreateTaskData) => {
    const response = await api.post(`/tasks/${id}/subtasks`, data);
    return response.data;
  },

  // ── Attachments ───────────────────────────────────────────────────────────
  // A task's output can be a file, a link, or both.
  //
  // Attach a link — a shared drive, a repository, a deployed page. `name` is
  // optional; without one the server labels it with the link's host. There is no
  // `size`: a link has no byte count, and demanding one was what made link-only
  // submission impossible.
  addAttachment: async (id: string, data: { url: string; name?: string }) => {
    const response = await api.post(`/tasks/${id}/attachments`, data);
    return response.data;
  },

  // Upload a real file via multipart/form-data. Backend stores it in GridFS
  // and returns the persisted attachment record (with a /download URL).
  uploadAttachmentFile: async (id: string, file: File, onProgress?: (pct: number) => void) => {
    const form = new FormData();
    form.append('file', file);
    const response = await api.post(`/tasks/${id}/attachments/upload`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      onUploadProgress: (evt) => {
        if (onProgress && evt.total) onProgress(Math.round((evt.loaded * 100) / evt.total));
      },
    });
    return response.data;
  },

  /**
   * Download an uploaded attachment. The route needs the bearer token, which a
   * plain link cannot send, so the file is fetched through the API client and
   * handed to the browser. `url` is the stored `/api/tasks/attachments/<id>/download`.
   */
  downloadAttachment: async (url: string, fallbackName = 'attachment') => {
    const fileId = url.match(/\/tasks\/attachments\/([^/]+)\/download/)?.[1];
    if (!fileId) throw new Error('This attachment has no downloadable file');
    await downloadViaApi(`/tasks/attachments/${fileId}/download`, fallbackName);
  },

  deleteAttachment: async (id: string, attachmentId: string) => {
    const response = await api.delete(`/tasks/${id}/attachments/${attachmentId}`);
    return response.data;
  },

  // ── Feedback ──────────────────────────────────────────────────────────────
  /**
   * Rate a task. From the reviewer, a `completion` rating is the approval and
   * needs the task to be in review (409 otherwise); `periodic` is reviewer-only.
   * A repeat answers 409 with `existingFeedbackId` to edit instead.
   */
  addFeedback: async (taskId: string, data: { rating: number; comment?: string; type?: 'completion' | 'periodic' }) => {
    const response = await api.post(`/tasks/${taskId}/feedback`, data);
    return response.data;
  },
  getFeedback: async (taskId: string) => {
    const response = await api.get(`/tasks/${taskId}/feedback`);
    return response.data;
  },
  updateFeedback: async (taskId: string, feedbackId: string, data: { rating?: number; comment?: string }) => {
    const response = await api.patch(`/tasks/${taskId}/feedback/${feedbackId}`, data);
    return response.data;
  },
  // Reject / request rework. Reason is mandatory — the server 400s without it.
  requestRework: async (taskId: string, reason: string) => {
    const response = await api.post(`/tasks/${taskId}/rework`, { reason });
    return response.data;
  },
  // Add delay to task
  addDelay: async (id: string, data: { reason: string; status: string }) => {
    const response = await api.post(`/tasks/${id}/delay`, data);
    return response.data;
  },
};

export default tasksAPI;
