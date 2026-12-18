import api from './client';

export type OvertimeStatus = 'pending' | 'approved' | 'rejected';

export interface Overtime {
  _id: string;
  teamMember: { _id: string; firstName: string; lastName: string; teamMemberId: string };
  /** Date-only value (UTC midnight of the organisation day). */
  date: string;
  hours: number;
  reason: string;
  status: OvertimeStatus;
  approvedBy?: { _id: string; name?: string };
  approvedAt?: string;
  rejectionReason?: string;
  createdAt: string;
}

export interface OvertimeQuery {
  /** mine: your own; team: the members you may decide for; all: everyone you may see. */
  scope?: 'mine' | 'team' | 'all';
  status?: OvertimeStatus;
  teamMember?: string;
  startDate?: string;
  endDate?: string;
}

const overtimeAPI = {
  list: async (params: OvertimeQuery = {}): Promise<Overtime[]> => {
    const { data } = await api.get('/overtimes', { params });
    return Array.isArray(data) ? data : [];
  },
  /** `teamMember` only when filing for someone else (needs create_overtime). */
  claim: async (body: { date: string; hours: number; reason: string; teamMember?: string }): Promise<Overtime> => {
    const { data } = await api.post('/overtimes', body);
    return data;
  },
  approve: async (id: string): Promise<Overtime> => {
    const { data } = await api.patch(`/overtimes/${id}/approve`);
    return data;
  },
  reject: async (id: string, rejectionReason: string): Promise<Overtime> => {
    const { data } = await api.patch(`/overtimes/${id}/reject`, { rejectionReason });
    return data;
  },
  withdraw: async (id: string): Promise<void> => {
    await api.delete(`/overtimes/${id}`);
  },
};

export default overtimeAPI;
