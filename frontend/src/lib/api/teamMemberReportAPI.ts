import api from './client';

export interface TeamMemberReportData {
  teamMember: {
    _id: string;
    teamMemberId: string;
    name: string;
    department: string;
    position: string;
    salary: number;
  };
  attendance: {
    totalDays: number;
    presentDays: number;
    lateDays: number;
    totalHours: number;
  };
  leaves: {
    totalLeaves: number;
    leavesByType: Record<string, number>;
  };
}

/** Unwraps the backend's `{ data, pagination }` envelope; tolerates a bare array. */
const asRows = <T,>(payload: any): T[] =>
  Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : [];

export const teamMemberReportAPI = {
  // Paginated server-side (default 20, max 100) — the report used to load every
  // team member at once with two extra queries each.
  getTeamMemberReport: async (params?: {
    startDate?: string;
    endDate?: string;
    department?: string;
    page?: number;
    limit?: number;
  }) => {
    const response = await api.get('/team-member-reports/team-member-report', { params });
    return asRows<TeamMemberReportData>(response.data);
  },

  getDepartmentSummary: async () => {
    const response = await api.get('/team-member-reports/department-summary');
    return asRows<any>(response.data);
  },

  getAttendanceSummary: async (month: string, year: string) => {
    const response = await api.get('/team-member-reports/attendance-summary', { params: { month, year } });
    return asRows<any>(response.data);
  }
};

export default teamMemberReportAPI;