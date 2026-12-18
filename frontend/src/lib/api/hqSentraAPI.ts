import api from './client';

export type HQSentraTab = 'tasks' | 'activities' | 'attendance' | 'leaves' | 'projects';

export interface HQSentraFilters {
  teamMemberId?: string;
  /** Calendar days (YYYY-MM-DD), inclusive, in the organisation's time zone. */
  startDate?: string;
  endDate?: string;
}

export interface HQSentraPagination {
  total: number;
  page: number;
  limit: number;
  pages: number;
}

interface UserRef { _id?: string; name?: string; email?: string }
interface MemberRef { _id?: string; firstName?: string; lastName?: string; email?: string; department?: string; position?: string }

/** Directory fields only — the server sends no HR or salary data here. */
export interface HQSentraMember extends MemberRef {
  _id: string;
  status?: string;
}

export interface HQSentraTask {
  _id: string;
  title: string;
  description?: string;
  status: string;
  priority?: string;
  dueDate?: string;
  assignedTo?: UserRef | null;
  assignedBy?: UserRef | null;
  project?: { _id?: string; name?: string } | null;
}

export interface HQSentraActivity {
  _id: string;
  action: string;
  resource?: string;
  status?: string;
  details?: string;
  timestamp: string;
  user?: UserRef | null;
  /** Present only for holders of view_all_team_member_activities. */
  ipAddress?: string;
}

export interface HQSentraAttendance {
  _id: string;
  teamMember?: MemberRef | null;
  date: string;
  status: string;
  workLocation?: string;
  checkIn?: string;
  checkOut?: string;
  totalHours?: number;
}

export interface HQSentraLeave {
  _id: string;
  teamMember?: MemberRef | null;
  status: string;
  leaveType?: string;
  priority?: string;
  reason?: string;
  startDate: string;
  endDate: string;
  totalDays?: number;
  appliedDate?: string;
}

export interface HQSentraProject {
  _id: string;
  name: string;
  description?: string;
  status: string;
  priority?: string;
  progress?: number;
  manager?: MemberRef | null;
  team?: MemberRef[];
  /** Absent unless the caller holds view_project_finance. */
  budget?: number;
  spentBudget?: number;
}

export interface HQSentraRows {
  tasks: HQSentraTask;
  activities: HQSentraActivity;
  attendance: HQSentraAttendance;
  leaves: HQSentraLeave;
  projects: HQSentraProject;
}

export interface HQSentraPage<T> {
  data: T[];
  pagination: HQSentraPagination;
  /** Projects tab only: whether budget fields were included. */
  financeVisible?: boolean;
}

export interface HQSentraDashboard {
  summary: {
    totalTeamMembers: number;
    activeTeamMembers: number;
    totalTasks: number;
    totalProjects: number;
    todayAttendance: number;
    pendingLeaves: number;
  };
  /** null when the caller may not see team activity. */
  recentActivities: HQSentraActivity[] | null;
}

const clean = (params: Record<string, string | number | undefined>) =>
  Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));

export const hqSentraAPI = {
  getDashboard: async (filters: HQSentraFilters = {}): Promise<HQSentraDashboard> => {
    const res = await api.get('/hq-sentra/dashboard', {
      params: clean({ startDate: filters.startDate, endDate: filters.endDate }),
    });
    return res.data.data;
  },

  /**
   * Directory list used for the member filter (no HR or salary fields). The
   * server pages at 100, so every page is read — a filter that silently
   * stopped at the first hundred people would hide the rest.
   */
  getTeamMembers: async (): Promise<HQSentraMember[]> => {
    const members: HQSentraMember[] = [];
    for (let page = 1; page <= 50; page += 1) {
      const res = await api.get('/hq-sentra/team-members', { params: { page, limit: 100 } });
      const rows: HQSentraMember[] = Array.isArray(res.data?.data) ? res.data.data : [];
      members.push(...rows);
      const pages = Number(res.data?.pagination?.pages ?? 1);
      if (rows.length === 0 || page >= pages) break;
    }
    return members;
  },

  getTab: async <K extends HQSentraTab>(
    tab: K,
    filters: HQSentraFilters,
    page: number,
    limit: number,
  ): Promise<HQSentraPage<HQSentraRows[K]>> => {
    const res = await api.get(`/hq-sentra/${tab}`, {
      params: clean({ ...filters, page, limit }),
    });
    return {
      data: Array.isArray(res.data?.data) ? res.data.data : [],
      pagination: res.data?.pagination ?? { total: 0, page, limit, pages: 1 },
      financeVisible: res.data?.financeVisible,
    };
  },
};

export default hqSentraAPI;
