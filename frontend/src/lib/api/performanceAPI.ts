import api from './client';

/**
 * Reviews, goals, improvement plans, stats and scorecards.
 *
 * What a caller sees is decided on the server: their own records, the people
 * who report to them (view_performance), or everyone (view_team_performance).
 * 360° feedback lives in feedbackAPI.
 */

/** A team member as the performance endpoints populate it. */
export interface PerfMember {
  _id: string;
  firstName?: string;
  lastName?: string;
  teamMemberId?: string;
  position?: string;
  department?: string;
  avatarUrl?: string;
  userId?: string;
}

export const memberName = (m?: PerfMember | string | null): string => {
  if (!m || typeof m === 'string') return 'Unknown';
  const name = `${m.firstName ?? ''} ${m.lastName ?? ''}`.trim();
  return name || 'Unknown';
};

export type ReviewStatus = 'draft' | 'pending' | 'in_progress' | 'completed' | 'acknowledged';
export type ReviewType = 'annual' | 'quarterly' | 'probation' | 'project' | 'custom';

export interface CompetencyRating {
  competency: string;
  rating: number;
  comments?: string;
}

export interface PerformanceReview {
  _id: string;
  teamMember: PerfMember;
  reviewer: PerfMember;
  reviewCycle: string;
  reviewType: ReviewType;
  reviewPeriod: { startDate: string; endDate: string };
  ratings: CompetencyRating[];
  overallRating?: number;
  strengths: string[];
  areasForImprovement: string[];
  achievements: string[];
  goals: string[];
  reviewerComments?: string;
  teamMemberComments?: string;
  status: ReviewStatus;
  dueDate: string;
  completedAt?: string;
  acknowledgedAt?: string;
  createdAt: string;
}

export interface ReviewInput {
  teamMember?: string;
  reviewer?: string;
  reviewCycle: string;
  reviewType: ReviewType;
  reviewPeriod: { startDate: string; endDate: string };
  ratings: CompetencyRating[];
  strengths: string[];
  areasForImprovement: string[];
  achievements: string[];
  goals: string[];
  reviewerComments: string;
  dueDate: string;
  /** true completes the review (the subject is notified); false keeps it a draft. */
  submit: boolean;
}

export type GoalStatus = 'not_started' | 'in_progress' | 'at_risk' | 'completed' | 'cancelled';

export interface Goal {
  _id: string;
  teamMember: PerfMember;
  assignedBy?: PerfMember | null;
  title: string;
  description: string;
  type: 'OKR' | 'KPI' | 'personal' | 'team' | 'company';
  category: string;
  priority: 'low' | 'medium' | 'high' | 'critical';
  status: GoalStatus;
  progress: number;
  targetValue?: number;
  currentValue?: number;
  unit?: string;
  startDate: string;
  dueDate: string;
  notes?: string;
}

export type PipStatus = 'active' | 'completed' | 'failed' | 'cancelled';

export interface PipCheckIn {
  _id?: string;
  date: string;
  notes: string;
  progress: string;
  conductedBy?: PerfMember | null;
}

export interface Pip {
  _id: string;
  teamMember: PerfMember;
  manager: PerfMember;
  title: string;
  reason: string;
  status: PipStatus;
  startDate: string;
  endDate: string;
  reviewDate?: string;
  areasOfConcern: Array<{ area: string; description: string; severity: 'low' | 'medium' | 'high' }>;
  goals: Array<{ description: string; targetDate: string; status?: string }>;
  supportProvided: string[];
  checkIns: PipCheckIn[];
  outcome?: string;
  finalReview?: { date?: string; result?: string; comments?: string; nextSteps?: string };
}

export interface PipInput {
  teamMember: string;
  manager?: string;
  title: string;
  reason: string;
  startDate: string;
  endDate: string;
  reviewDate?: string;
  areasOfConcern: Pip['areasOfConcern'];
  goals: Array<{ description: string; targetDate: string }>;
  supportProvided: string[];
}

export interface PerformanceStats {
  scope: 'organization' | 'member';
  totalReviews: number;
  totalGoals: number;
  activeGoals: number;
  totalFeedback: number;
  totalPIPs: number;
  activePIPs: number;
}

export interface ScoreSet {
  consistencyScore: number;
  punctualityScore: number;
  qualityScore: number;
  regularityScore: number;
  totalTasks: number;
  totalCompleted: number;
  feedbackCount: number;
}

export interface Scorecard {
  userId: string;
  period: 'monthly' | 'yearly';
  year: number;
  month?: number;
  current: ScoreSet & { improvementRate: number };
  previous: ScoreSet;
  monthlyBreakdown: Array<ScoreSet & { month: string; year: number }>;
}

export interface TeamScorecardRow extends ScoreSet {
  userId: string;
  teamMemberId: string;
  name: string;
  email?: string;
}

export interface PeriodParams {
  period: 'monthly' | 'yearly';
  year: number;
  month?: number;
}

const rows = <T,>(data: unknown): T[] => (Array.isArray(data) ? (data as T[]) : []);

export const performanceAPI = {
  // Reviews
  listReviews: async (params: { teamMember?: string; status?: string } = {}) =>
    rows<PerformanceReview>((await api.get('/performance/reviews', { params })).data),
  getReview: async (id: string) => (await api.get(`/performance/reviews/${id}`)).data as PerformanceReview,
  createReview: async (data: ReviewInput) => (await api.post('/performance/reviews', data)).data as PerformanceReview,
  updateReview: async (id: string, data: Partial<ReviewInput>) =>
    (await api.put(`/performance/reviews/${id}`, data)).data as PerformanceReview,
  acknowledgeReview: async (id: string, teamMemberComments?: string) =>
    (await api.post(`/performance/reviews/${id}/acknowledge`, { teamMemberComments })).data as PerformanceReview,
  deleteReview: async (id: string) => (await api.delete(`/performance/reviews/${id}`)).data,

  // Goals
  listGoals: async (params: { teamMember?: string; status?: string } = {}) =>
    rows<Goal>((await api.get('/performance/goals', { params })).data),
  createGoal: async (data: Record<string, unknown>) => (await api.post('/performance/goals', data)).data as Goal,
  updateGoal: async (id: string, data: Partial<Goal>) => (await api.put(`/performance/goals/${id}`, data)).data as Goal,
  deleteGoal: async (id: string) => (await api.delete(`/performance/goals/${id}`)).data,

  // Improvement plans
  listPips: async (params: { teamMember?: string; status?: string } = {}) =>
    rows<Pip>((await api.get('/performance/pips', { params })).data),
  createPip: async (data: PipInput) => (await api.post('/performance/pips', data)).data as Pip,
  addPipCheckIn: async (id: string, data: { notes: string; progress: string }) =>
    (await api.post(`/performance/pips/${id}/check-ins`, data)).data as Pip,
  closePip: async (id: string, data: { status: 'completed' | 'failed' | 'cancelled'; comments: string; nextSteps?: string }) =>
    (await api.post(`/performance/pips/${id}/close`, data)).data as Pip,
  deletePip: async (id: string) => (await api.delete(`/performance/pips/${id}`)).data,

  // Stats and scorecards
  getStats: async (teamMember?: string) =>
    (await api.get('/performance/stats', { params: teamMember ? { teamMember } : {} })).data as PerformanceStats,
  getScorecard: async (userId: string, params: PeriodParams) =>
    (await api.get(`/performance/scorecard/${userId}`, { params })).data as Scorecard,
  getTeamScorecards: async (params: PeriodParams) =>
    (await api.get('/performance/scorecard/all', { params })).data as { users: TeamScorecardRow[] },
};

export default performanceAPI;
