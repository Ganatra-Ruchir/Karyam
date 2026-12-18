// path: frontend/src/lib/api/teamGroupsAPI.ts
//
// Teams — a named group of team members reporting to one manager.
//
// Named `teamGroups` rather than `teams` because `teamsAPI` in this codebase is
// an alias for the team MEMBER client, and reusing that name would make the two
// impossible to tell apart at a call site.
import api from './client';

export interface TeamMemberSummary {
  _id: string;
  firstName: string;
  lastName: string;
  teamMemberId?: string;
  email?: string;
  position?: string;
  avatarUrl?: string;
  status?: string;
  userId?: string;
}

export interface TeamMemberRole {
  member: string;
  role: string;
}

export interface Team {
  _id: string;
  name: string;
  description?: string;
  manager: TeamMemberSummary;
  members: TeamMemberSummary[];
  /** What each member does on this team. Annotates `members`; never replaces it. */
  memberRoles?: TeamMemberRole[];
  project?: { _id: string; name: string };
  department?: { _id: string; name: string };
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TeamPerformanceRow {
  teamMember: Pick<TeamMemberSummary, '_id' | 'firstName' | 'lastName' | 'teamMemberId' | 'position' | 'avatarUrl'>;
  consistencyScore: number;
  punctualityScore: number;
  qualityScore: number;
  regularityScore: number;
  totalTasks: number;
  totalCompleted: number;
  feedbackCount: number;
}

export interface TeamPerformance {
  team: { _id: string; name: string; manager: TeamMemberSummary };
  period: { year: number; month: number; start: string; end: string };
  members: TeamPerformanceRow[];
  summary: {
    headcount: number;
    consistencyScore: number;
    punctualityScore: number;
    qualityScore: number;
    regularityScore: number;
    totalTasks: number;
    totalCompleted: number;
  };
}

export interface LiveStatusPerson {
  _id: string;
  name: string;
  role: string;
  position: string | null;
  /** A socket is open for this person's linked user account. */
  online: boolean;
  /** The day is open in attendance: checked in and not yet out. */
  checkedIn: boolean;
  checkInTime: string | null;
  checkOutTime: string | null;
  attendanceStatus: string | null;
  workLocation: string | null;
  /** The allowed location or geofence the arrival fix fell inside. */
  locationName: string | null;
  /** Names of the projects this person is on the team of. */
  projects: string[];
}

export interface TeamLiveStatus {
  _id: string;
  name: string;
  manager: LiveStatusPerson | null;
  members: LiveStatusPerson[];
}

const unwrap = <T>(payload: { success?: boolean; data: T }): T => payload.data;

export const teamGroupsAPI = {
  getAll: async (params?: { includeInactive?: boolean }): Promise<Team[]> => {
    const response = await api.get<{ data: Team[] }>('/teams', { params });
    return unwrap(response.data);
  },

  /** Every team the caller may see, with where each person stands today. */
  getLiveStatus: async (): Promise<TeamLiveStatus[]> => {
    const response = await api.get<{ data: TeamLiveStatus[] }>('/teams/live-status');
    return unwrap(response.data);
  },

  getById: async (id: string): Promise<Team> => {
    const response = await api.get<{ data: Team }>(`/teams/${id}`);
    return unwrap(response.data);
  },

  /** The teams this user manages, and the ones they belong to. */
  getMine: async (): Promise<{ managing: Team[]; memberOf: Team[] }> => {
    const response = await api.get<{ data: { managing: Team[]; memberOf: Team[] } }>('/teams/mine');
    return unwrap(response.data);
  },

  create: async (payload: {
    name: string;
    description?: string;
    manager: string;
    members?: string[];
    memberRoles?: TeamMemberRole[];
    project?: string;
  }): Promise<Team> => {
    const response = await api.post<{ data: Team }>('/teams', payload);
    return unwrap(response.data);
  },

  update: async (id: string, payload: Partial<{
    name: string;
    description: string;
    manager: string;
    members: string[];
    memberRoles: TeamMemberRole[];
    project: string;
    isActive: boolean;
  }>): Promise<Team> => {
    const response = await api.put<{ data: Team }>(`/teams/${id}`, payload);
    return unwrap(response.data);
  },

  remove: async (id: string): Promise<void> => {
    await api.delete(`/teams/${id}`);
  },

  addMembers: async (id: string, members: string[]): Promise<Team> => {
    const response = await api.post<{ data: Team }>(`/teams/${id}/members`, { members });
    return unwrap(response.data);
  },

  removeMember: async (id: string, memberId: string): Promise<Team> => {
    const response = await api.delete<{ data: Team }>(`/teams/${id}/members/${memberId}`);
    return unwrap(response.data);
  },

  /** Performance of a team's members over a month. A team's own manager may read it. */
  getPerformance: async (id: string, params?: { year?: number; month?: number }): Promise<TeamPerformance> => {
    const response = await api.get<{ data: TeamPerformance }>(`/teams/${id}/performance`, { params });
    return unwrap(response.data);
  },
};

export default teamGroupsAPI;
