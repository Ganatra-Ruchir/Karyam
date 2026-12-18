import api from './client';
import type { Task, CreateTaskData, UpdateTaskData } from './tasksAPI';

export interface Project {
  _id: string;
  name: string;
  description: string;
  startDate: string;
  /** Absent on ongoing projects — always guard before formatting. */
  endDate?: string;
  /** True while the project has no committed end date; adding one clears it. */
  isOngoing?: boolean;
  status: 'planning' | 'active' | 'on-hold' | 'completed' | 'cancelled';
  priority: 'low' | 'medium' | 'high' | 'critical';
  /** Rupees. Amounts are quantised to whole paise server-side before storage. */
  budget: number;
  budgetUnit?: 'fixed' | 'per_hour' | 'per_day' | 'per_month';
  spentBudget?: number;
  progress: number;
  manager: string | { _id: string; firstName: string; lastName: string; userId?: string; role?: string };
  team: (string | { _id: string; firstName: string; lastName: string; userId?: string; role?: string })[];
  partner?: string | { _id: string; name: string; email: string };
  collaboratingPartners?: (string | { _id: string; name: string; email: string })[];
  tags?: string[];
  isArchived?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type { Task };

/**
 * Write payload for create/update. It is not `Partial<Project>`: relations are
 * sent as ids rather than populated objects, and `endDate: null` is meaningful
 * — it clears a stored end date and returns the project to the ongoing state,
 * which `string | undefined` cannot express.
 */
export type ProjectWriteInput = Omit<
  Partial<Project>,
  // Server-owned: spend is recorded by expenses, progress by tasks, archiving
  // by its own endpoint. The server ignores them; the type keeps them out.
  | 'endDate' | 'manager' | 'team' | 'partner' | 'collaboratingPartners'
  | '_id' | 'createdAt' | 'updatedAt' | 'isArchived' | 'spentBudget' | 'progress'
> & {
  endDate?: string | null;
  manager?: string;
  team?: string[];
  partner?: string;
  collaboratingPartners?: string[];
};

/**
 * An ongoing project has no end date, so every due-date read site has to render
 * something else. Centralised here so the wording stays identical across the
 * list, detail and Gantt views, and so adding an end date later switches all of
 * them over at once.
 */
export const formatProjectEndDate = (
  project: Pick<Project, 'endDate' | 'isOngoing'>
): string => (project.endDate
  ? new Date(project.endDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
  : 'Ongoing');

/**
 * Project amounts are stored in rupees (quantised to whole paise server-side).
 * `en-IN` grouping gives the lakh/crore separators Indian users expect.
 */
/**
 * Absent is not zero.
 *
 * The server strips budget, spentBudget and assignedBudget from the response for
 * callers without `view_project_finance`, so `undefined` here means "not shown to
 * you", and coercing it to 0 reported every project as costing nothing. A real
 * zero still renders as ₹0; anything unknown renders as a dash.
 */
export const formatRupees = (amount?: number | null): string =>
  amount === undefined || amount === null ? '—' : `₹${amount.toLocaleString('en-IN')}`;



export const projectsAPI = {
  // Projects
  getAll: async (params = {}) => {
    const response = await api.get("/projects", { params });
    // Handle paginated response from backend
    if (response.data && Array.isArray(response.data.data)) {
      return response.data.data;
    }
    // Fallback for non-paginated response
    return Array.isArray(response.data) ? response.data : [];
  },

  /**
   * Every project the caller belongs to (manager, team member or creator),
   * resolved server-side from the caller's login — not a filter over the first
   * page of all projects.
   */
  getMyProjects: async (params: Record<string, unknown> = {}) => {
    const response = await api.get("/projects", { params: { ...params, mine: true, limit: 200 } });
    if (response.data && Array.isArray(response.data.data)) return response.data.data;
    return Array.isArray(response.data) ? response.data : [];
  },

  getById: async (id: string) => {
    const response = await api.get(`/projects/${id}`);
    return response.data;
  },

  create: async (projectData: ProjectWriteInput) => {
    const response = await api.post("/projects", projectData);
    return response.data;
  },

  update: async (id: string, projectData: ProjectWriteInput) => {
    const response = await api.put(`/projects/${id}`, projectData);
    return response.data;
  },

  delete: async (id: string) => {
    const response = await api.delete(`/projects/${id}`);
    return response.data;
  },
  
  /** The actor is the caller; the server records it from the session. */
  updateStatus: async (id: string, status: string) => {
    const response = await api.patch(`/projects/${id}/status`, { status });
    return response.data;
  },

  archive: async (id: string) => {
    const response = await api.patch(`/projects/${id}/archive`);
    return response.data;
  },

  unarchive: async (id: string) => {
    const response = await api.patch(`/projects/${id}/unarchive`);
    return response.data;
  },

  // Tasks
  getTasks: async (projectId: string) => {
    const response = await api.get(`/projects/${projectId}/tasks`);
    return response.data;
  },

  createTask: async (projectId: string, taskData: CreateTaskData) => {
    const response = await api.post(`/projects/${projectId}/tasks`, taskData);
    return response.data;
  },

  updateTask: async (projectId: string, taskId: string, taskData: UpdateTaskData) => {
    // Edits go through /tasks/:id, which enforces ownership and field rules.
    const response = await api.put(`/tasks/${taskId}`, taskData);
    return response.data;
  },

  deleteTask: async (projectId: string, taskId: string) => {
    const response = await api.delete(`/tasks/${taskId}`);
    return response.data;
  },

  // Dashboard stats
  getStats: async () => {
    const response = await api.get("/projects/stats");
    return response.data;
  },
};

export const getAllProjects = projectsAPI.getAll;
export const getProjectById = projectsAPI.getById;
export const createProject = projectsAPI.create;
export const updateProject = projectsAPI.update;
export const deleteProject = projectsAPI.delete;
export const getProjectTasks = projectsAPI.getTasks;
export const createProjectTask = projectsAPI.createTask;
export const updateProjectTask = projectsAPI.updateTask;
export const deleteProjectTask = projectsAPI.deleteTask;
export const getProjectStats = projectsAPI.getStats;

export default projectsAPI;

/** Organisation-wide task and project counts for the visible projects. */
export interface ProjectStats {
  totalProjects: number;
  activeProjects: number;
  completedProjects: number;
  totalTasks: number;
  completedTasks: number;
  overdueTasks: number;
}

/**
 * The server refuses to delete a project that has tasks (they carry review
 * and performance history) and asks for it to be archived instead.
 */
export const projectHasTasksMessage = (error: unknown): string | null => {
  const response = (error as { response?: { status?: number; data?: { code?: string; message?: string } } })?.response;
  return response?.status === 409 && response.data?.code === 'PROJECT_HAS_TASKS'
    ? response.data.message || 'This project has tasks. Archive it instead of deleting it.'
    : null;
};

/** Human label for a budget unit. */
export const BUDGET_UNITS = [
  { value: 'fixed', label: 'Fixed' },
  { value: 'per_hour', label: 'Per hour' },
  { value: 'per_day', label: 'Per day' },
  { value: 'per_month', label: 'Per month' },
] as const;

/** Amount with its unit, e.g. "₹5,000 per day". A fixed sum needs no suffix. */
export const formatProjectCost = (amount?: number | null, unit?: string): string => {
  const shown = formatRupees(amount);
  if (shown === '—' || !unit || unit === 'fixed') return shown;
  return `${shown} ${BUDGET_UNITS.find(u => u.value === unit)?.label.toLowerCase() ?? ''}`.trim();
};
