import api from './client';

export type WFHStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface WFHRequest {
  _id: string;
  teamMember: { _id: string; firstName: string; lastName: string; teamMemberId: string; department?: string } | string;
  startDate: string;
  endDate: string;
  /** Working days covered — weekly offs and holidays are not counted. */
  totalDays: number;
  workingDates: string[];
  reason: string;
  workPlan?: string;
  status: WFHStatus;
  rejectionReason?: string;
  approvalWorkflow: Array<{
    level: number;
    approver?: { _id: string; firstName: string; lastName: string } | string;
    status: 'pending' | 'approved' | 'rejected';
    comments?: string;
    actionDate?: string;
  }>;
  createdAt: string;
}

export interface WFHPolicy {
  _id: string;
  name: string;
  department?: string;
  maxWFHDaysPerWeek: number;
  maxWFHDaysPerMonth: number;
  requiresApproval: boolean;
  mandatoryOfficeDays: number[];
  advanceNoticeDays: number;
  isDefault: boolean;
  isActive: boolean;
  eligibilityCriteria?: { minTenureMonths?: number; allowedDesignations?: string[] };
}

export type WFHPolicyInput = Omit<WFHPolicy, '_id'>;

export type WFHEligibility =
  | { eligible: true; workingDays: number; workingDates: string[]; requiresApproval: boolean }
  | { eligible: false; reason: string };

const wfhAPI = {
  eligibility: async (startDate: string, endDate: string): Promise<WFHEligibility> => {
    const { data } = await api.get('/wfh/eligibility', { params: { startDate, endDate } });
    return data;
  },
  request: async (body: { startDate: string; endDate: string; reason: string; workPlan?: string }): Promise<WFHRequest> => {
    const { data } = await api.post('/wfh', body);
    return data;
  },
  list: async (params: { scope?: 'mine' | 'team' | 'all'; status?: WFHStatus } = {}): Promise<WFHRequest[]> => {
    const { data } = await api.get('/wfh', { params });
    return Array.isArray(data) ? data : [];
  },
  decide: async (id: string, decision: 'approved' | 'rejected', note: string): Promise<WFHRequest> => {
    const { data } = await api.patch(`/wfh/${id}/decision`, { decision, note });
    return data;
  },
  cancel: async (id: string): Promise<WFHRequest> => {
    const { data } = await api.patch(`/wfh/${id}/cancel`);
    return data;
  },
  policies: async (): Promise<WFHPolicy[]> => {
    const { data } = await api.get('/wfh/policies');
    return Array.isArray(data) ? data : [];
  },
  createPolicy: async (body: WFHPolicyInput): Promise<WFHPolicy> => {
    const { data } = await api.post('/wfh/policies', body);
    return data;
  },
  updatePolicy: async (id: string, body: Partial<WFHPolicyInput>): Promise<WFHPolicy> => {
    const { data } = await api.put(`/wfh/policies/${id}`, body);
    return data;
  },
};

export default wfhAPI;
