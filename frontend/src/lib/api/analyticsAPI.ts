// path: frontend/src/lib/api/analyticsAPI.ts
import api from './client';

/** Organisation-wide figures behind the Organizational Analytics page. */
export interface AnalyticsMetrics {
  projects: {
    total: number; active: number; completed: number; onHold: number; avgProgress: number;
    highPriority: number; avgProjectDelayHours: number; delayedProjectCount: number;
  };
  tasks: {
    total: number; pending: number; completed: number; overdue: number;
    byStatus: Record<string, number>; byPriority: Record<string, number>;
    avgDelayHours: number; delayedTaskCount: number;
  };
  /** `total` is everyone not terminated; `active` is the working headcount. */
  teamMembers: { total: number; active: number; byDepartment: Record<string, number> };
  hr: { attendanceRate: number; onLeave: number; leaveRequestsPending: number; sosRequests: number };
  performance: { avgRating: number; reviewsCompleted: number; goalsAchieved: number; activeGoals: number };
}

export interface AnalyticsSnapshot {
  _id: string;
  type: 'hourly' | 'daily' | 'weekly' | 'snapshot';
  dayKey?: string;
  timestamp: string;
  metrics: AnalyticsMetrics;
}

export interface DashboardOverview {
  current: AnalyticsMetrics & { timestamp: string };
  /** Daily snapshots, oldest first, ending with today's. */
  trends: AnalyticsSnapshot[];
}

export const getDashboardAnalytics = async (): Promise<DashboardOverview> => {
  const response = await api.get<{ status: string; data: DashboardOverview }>('/analytics/dashboard-overview');
  return response.data.data;
};

/** Record an on-demand snapshot (needs generate_reports; throttled server-side). */
export const triggerAnalyticsSnapshot = async (): Promise<void> => {
  await api.post('/analytics/snapshot');
};

/**
 * The five work figures the Analytics Dashboard reports.
 *
 * Replaces the sales/inventory calls this module used to make — those served a
 * storefront's numbers (revenue, orders, product categories), which this system
 * does not have and never should have shown.
 */
export interface WorkSummary {
  period: { year: number; month: number; start?: string; end?: string };
  scope: 'user' | 'organization';
  /** Tasks assigned during the month. */
  tasksAssigned: number;
  finishedOnTime: number;
  submittedLate: number;
  /** Assigned but not yet submitted. */
  stillOpen: number;
  /** finishedOnTime / (finishedOnTime + submittedLate), or null with no submissions. */
  onTimeRate: number | null;
  /** Days present against the working days already elapsed, or null if unknown. */
  attendanceScore: number | null;
  daysExpected: number;
  daysPresent: number;
  workHours: number;
  averageHoursPerDay: number;
  targetHoursPerDay: number;
}

export const getWorkSummary = async (params?: {
  year?: number;
  month?: number;
  scope?: 'user' | 'organization';
  userId?: string;
}): Promise<WorkSummary> => {
  const response = await api.get<WorkSummary>('/analytics/work-summary', { params });
  return response.data;
};

export const analyticsAPI = {
  getDashboard: getDashboardAnalytics,
  triggerSnapshot: triggerAnalyticsSnapshot,
  getWorkSummary,
};

export default analyticsAPI;
