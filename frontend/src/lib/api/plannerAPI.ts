import api from './client';

/**
 * Admin calendar and monthly planner.
 *
 * All state is server-side, which is what makes the planner identical on mobile,
 * laptop and desktop — there is no local store to reconcile.
 */

export interface MonthlyPlan {
  _id: string;
  title: string;
  description?: string;
  month: number;
  year: number;
  owner: string;
  createdAt: string;
}

export interface PlannerTask {
  _id: string;
  plan?: string;
  title: string;
  description?: string;
  date: string;
  /** Last day of a run, inclusive. Absent means the item occupies `date` alone. */
  endDate?: string | null;
  startTime?: string;
  endTime?: string;
  assignedTo?: { _id: string; name?: string; email?: string } | string | null;
  owner: string;
  status: 'pending' | 'completed';
  blocksAvailability: boolean;
  completedAt?: string;
}

export interface PlannerAssigneeProgress {
  userId: string;
  name: string | null;
  email: string | null;
  total: number;
  completed: number;
  pending: number;
  completionRate: number;
}

export interface PlannerProgress {
  month: number;
  year: number;
  total: number;
  completed: number;
  pending: number;
  completionRate: number;
  byAssignee: PlannerAssigneeProgress[];
}

export interface PlannerAvailability {
  date: string;
  busy: Array<{ startTime: string | null; endTime: string | null }>;
  unavailableAllDay: boolean;
}

/** Omit `owner` for your own planner; pass a user id to read someone else's
 *  (requires `view_planner`). */
interface OwnerScoped {
  owner?: string;
}

export const plannerAPI = {
  getPlans: async (params: OwnerScoped & { month?: number; year?: number } = {}) => {
    const response = await api.get('/planner/plans', { params });
    return (response.data?.data ?? []) as MonthlyPlan[];
  },

  createPlan: async (data: { title: string; description?: string; month: number; year: number }) => {
    const response = await api.post('/planner/plans', data);
    return response.data?.data as MonthlyPlan;
  },

  updatePlan: async (id: string, data: { title?: string; description?: string }) => {
    const response = await api.put(`/planner/plans/${id}`, data);
    return response.data?.data as MonthlyPlan;
  },

  deletePlan: async (id: string) => {
    const response = await api.delete(`/planner/plans/${id}`);
    return response.data;
  },

  getTasks: async (
    params: OwnerScoped & {
      month?: number;
      year?: number;
      status?: 'pending' | 'completed';
      /** 'me' narrows to the caller's own assigned items. */
      assignedTo?: string;
    } = {},
  ) => {
    const response = await api.get('/planner/tasks', { params });
    return (response.data?.data ?? []) as PlannerTask[];
  },

  createTask: async (data: {
    title: string;
    date: string;
    /** Omit for a single-day item. */
    endDate?: string;
    description?: string;
    plan?: string;
    assignedTo?: string;
    startTime?: string;
    endTime?: string;
    blocksAvailability?: boolean;
  }) => {
    const response = await api.post('/planner/tasks', data);
    return response.data?.data as PlannerTask;
  },

  /** Assignees may send only `status`; the server ignores the rest from them. */
  updateTask: async (
    id: string,
    data: Partial<{
      title: string;
      description: string;
      date: string;
      /** Empty string or null makes the item a single day again. */
      endDate: string | null;
      startTime: string;
      endTime: string;
      assignedTo: string | null;
      blocksAvailability: boolean;
      status: 'pending' | 'completed';
    }>,
  ) => {
    const response = await api.patch(`/planner/tasks/${id}`, data);
    return response.data?.data as PlannerTask;
  },

  deleteTask: async (id: string) => {
    const response = await api.delete(`/planner/tasks/${id}`);
    return response.data;
  },

  getProgress: async (params: OwnerScoped & { month?: number; year?: number } = {}) => {
    const response = await api.get('/planner/progress', { params });
    return response.data?.data as PlannerProgress;
  },

  /** Busy blocks only — titles are not disclosed. */
  getAvailability: async (params: OwnerScoped & { date: string }) => {
    const response = await api.get('/planner/availability', { params });
    return response.data?.data as PlannerAvailability;
  },
};

export default plannerAPI;
