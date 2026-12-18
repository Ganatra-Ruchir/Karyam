import api from '@/lib/api';

export type ContractType = 'permanent' | 'contract' | 'temporary' | 'internship';
export type ContractStatus = 'active' | 'expired' | 'renewed' | 'terminated';

export const CONTRACT_TYPE_OPTIONS: { value: ContractType; label: string }[] = [
  { value: 'permanent', label: 'Permanent' },
  { value: 'contract', label: 'Fixed-term contract' },
  { value: 'temporary', label: 'Temporary' },
  { value: 'internship', label: 'Internship' },
];

export const CONTRACT_STATUS_OPTIONS: { value: ContractStatus; label: string }[] = [
  { value: 'active', label: 'Active' },
  { value: 'renewed', label: 'Renewed' },
  { value: 'expired', label: 'Expired' },
  { value: 'terminated', label: 'Terminated' },
];

export interface ContractRenewal {
  renewedOn: string;
  previousEndDate?: string;
  newEndDate: string;
  renewedBy?: { _id: string; name?: string } | string;
  salaryChange?: number;
}

export interface Contract {
  _id: string;
  teamMember: { _id: string; firstName: string; lastName: string; teamMemberId?: string; position?: string } | null;
  contractType: ContractType;
  startDate: string;
  endDate?: string;
  /** Monthly salary in INR. */
  salary: number;
  terms?: string;
  status: ContractStatus;
  renewalDue?: boolean;
  renewalHistory: ContractRenewal[];
  terminatedAt?: string;
  terminatedBy?: { _id: string; name?: string } | string;
  terminationReason?: string;
  createdAt: string;
}

export interface ContractInput {
  teamMember: string;
  contractType: ContractType;
  startDate: string;
  endDate?: string;
  salary: number;
  terms?: string;
}

export interface ContractFilters {
  status?: ContractStatus;
  teamMember?: string;
  contractType?: ContractType;
  expiringWithinDays?: number;
}

export interface ContractTeamMemberOption {
  _id: string;
  name: string;
  teamMemberId?: string;
  position?: string;
}

export const contractsAPI = {
  getAll: async (filters: ContractFilters = {}): Promise<Contract[]> => {
    const res = await api.get('/contracts', { params: filters });
    return Array.isArray(res.data) ? res.data : [];
  },
  teamMemberOptions: async (): Promise<ContractTeamMemberOption[]> => {
    const res = await api.get('/contracts/team-member-options');
    return Array.isArray(res.data) ? res.data : [];
  },
  create: async (data: ContractInput): Promise<Contract> => {
    const res = await api.post('/contracts', data);
    return res.data;
  },
  renew: async (id: string, newEndDate: string, salaryChange?: number): Promise<Contract> => {
    const res = await api.put(`/contracts/${id}/renew`, { newEndDate, salaryChange });
    return res.data;
  },
  terminate: async (id: string, reason: string): Promise<Contract> => {
    const res = await api.patch(`/contracts/${id}/terminate`, { reason });
    return res.data;
  },
};
