import api from './client';

export interface BaseFeedback {
  _id: string;
  rating: number;
  comment: string;
  createdAt: string;
  updatedAt: string;
}

export interface TaskFeedback extends BaseFeedback {
  taskId: string;
  userId: {
    _id: string;
    name: string;
    email: string;
  };
  feedbackId: string;
  type: 'completion' | 'periodic';
  /**
   * Who wrote it. Only a reviewer's completion rating is evidence of quality;
   * an assignee's rating, or periodic feedback, never counts toward a score.
   */
  authorRole: 'reviewer' | 'assignee';
}

/** Whether a task rating counts as quality evidence (scorecards, Champion). */
export const isQualityEvidence = (f: Pick<TaskFeedback, 'type' | 'authorRole'>): boolean =>
  f.type === 'completion' && f.authorRole === 'reviewer';

export interface ProjectFeedback extends BaseFeedback {
  project: string;
  feedbackId: string;
  createdBy: {
    _id: string;
    name: string;
    email: string;
  };
}

export interface PerformanceRating {
  competency: string;
  rating: number;
  comments?: string;
}

export interface PerformanceFeedback extends BaseFeedback {
  /** The team member the feedback is about. */
  teamMember: {
    _id: string;
    firstName?: string;
    lastName?: string;
    teamMemberId?: string;
    position?: string;
    department?: string;
    userId?: string;
  } | null;
  /** The login that wrote it; null when anonymous and the viewer may not see who. */
  provider: {
    _id: string;
    name: string;
    email: string;
  } | null;
  /** True when the caller wrote it. */
  isOwn?: boolean;
  feedbackType: 'self' | 'manager' | 'peer' | 'subordinate' | 'customer';
  linkedReview?: string;
  ratings: PerformanceRating[];
  strengths: string[];
  improvements: string[];
  generalComments: string;
  isAnonymous: boolean;
  status: 'pending' | 'submitted' | 'reviewed';
  submittedAt?: string;
}

export const feedbackAPI = {
  // ── Task Feedback ────────────────────────────────────────────────────────
  getTaskFeedback: async (taskId: string): Promise<TaskFeedback[]> => {
    const response = await api.get(`/tasks/${taskId}/feedback`);
    return response.data;
  },

  addTaskFeedback: async (taskId: string, data: { rating: number; comment?: string; type?: string }) => {
    const response = await api.post(`/tasks/${taskId}/feedback`, data);
    return response.data;
  },

  updateTaskFeedback: async (taskId: string, feedbackId: string, data: { rating?: number; comment?: string }) => {
    const response = await api.patch(`/tasks/${taskId}/feedback/${feedbackId}`, data);
    return response.data;
  },

  deleteTaskFeedback: async (taskId: string, feedbackId: string) => {
    const response = await api.delete(`/tasks/${taskId}/feedback/${feedbackId}`);
    return response.data;
  },

  // ── Project Feedback ─────────────────────────────────────────────────────
  getProjectFeedback: async (projectId: string): Promise<ProjectFeedback[]> => {
    const response = await api.get(`/projects/${projectId}/feedback`);
    return response.data.status === 'success' ? response.data.data : response.data;
  },

  addProjectFeedback: async (projectId: string, data: { rating: number; comment?: string }) => {
    const response = await api.post(`/projects/${projectId}/feedback`, data);
    return response.data;
  },

  updateProjectFeedback: async (projectId: string, feedbackId: string, data: { rating?: number; comment?: string }) => {
    const response = await api.patch(`/projects/${projectId}/feedback/${feedbackId}`, data);
    return response.data;
  },

  deleteProjectFeedback: async (projectId: string, feedbackId: string) => {
    const response = await api.delete(`/projects/${projectId}/feedback/${feedbackId}`);
    return response.data;
  },

  // ── Performance (360°) Feedback ──────────────────────────────────────────
  getPerformanceFeedback: async (params?: { teamMember?: string; feedbackType?: string; status?: string }): Promise<PerformanceFeedback[]> => {
    const response = await api.get('/performance/feedback', { params });
    return response.data;
  },

  getPerformanceFeedbackById: async (id: string): Promise<PerformanceFeedback> => {
    const response = await api.get(`/performance/feedback/${id}`);
    return response.data;
  },

  createPerformanceFeedback: async (data: Record<string, unknown>) => {
    const response = await api.post('/performance/feedback', data);
    return response.data;
  },

  updatePerformanceFeedback: async (id: string, data: Record<string, unknown>) => {
    const response = await api.put(`/performance/feedback/${id}`, data);
    return response.data;
  },

  deletePerformanceFeedback: async (id: string) => {
    const response = await api.delete(`/performance/feedback/${id}`);
    return response.data;
  },

  getPerformanceStats: async (teamMember?: string) => {
    const response = await api.get('/performance/stats', { params: { teamMember } });
    return response.data;
  },

  getScorecard: async (userId: string, params: { period: 'monthly' | 'yearly'; year: number; month?: number }) => {
    const response = await api.get(`/performance/scorecard/${userId}`, { params });
    return response.data;
  },

  getAllScorecards: async (params: { period: 'monthly' | 'yearly'; year: number; month?: number }) => {
    const response = await api.get('/performance/scorecard/all', { params });
    return response.data;
  }
};

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  department: string | null;
  position: string | null;
  avatarUrl: string | null;
  score: number;
  tasksCompleted: number;
  isCurrentUser: boolean;
}

export interface LeaderboardResult {
  year: number;
  month: number;
  totalRanked: number;
  entries: LeaderboardEntry[];
  /** The caller's own standing, even when they fall outside the returned top N. */
  ownRank: {
    rank: number;
    score: number;
    tasksCompleted: number;
    outsideTop: boolean;
  } | null;
}

export const championAPI = {
  getAll: async () => {
    const response = await api.get('/champion');
    return response.data;
  },
  getAnnounced: async () => {
    const response = await api.get('/champion/announced');
    return response.data;
  },
  getScores: async (year: number, month: number) => {
    const response = await api.get('/champion/scores', { params: { year, month } });
    return response.data;
  },
  /**
   * Ranked standings, visible to every authenticated user. Carries rank, name and
   * the composite score only — the per-component breakdown stays on `getScores`,
   * which is permission-gated.
   */
  getLeaderboard: async (params: { year?: number; month?: number; limit?: number } = {}) => {
    const response = await api.get('/champion/leaderboard', { params });
    return response.data?.data as LeaderboardResult;
  },
  /** Without `teamMember` the top eligible score is nominated. */
  nominate: async (month: number, year: number, teamMember?: string, note?: string) => {
    const response = await api.post('/champion/nominate', {
      month,
      year,
      ...(teamMember ? { teamMember } : {}),
      ...(note ? { note } : {}),
    });
    return response.data;
  },
  review: async (id: string, action: 'approve' | 'reject', rejectionReason?: string) => {
    const response = await api.patch(`/champion/${id}/review`, { action, rejectionReason });
    return response.data;
  },
  announce: async (id: string) => {
    const response = await api.patch(`/champion/${id}/announce`, {});
    return response.data;
  },
};

export default feedbackAPI;
