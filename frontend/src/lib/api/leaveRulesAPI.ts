import api from './client';

export type BlackoutApprovalLevel = 'manager' | 'hr' | 'ceo';

export interface BlackoutDate {
  _id: string;
  name: string;
  startDate: string;
  endDate: string;
  departments?: string[];
  reason: string;
  allowExceptions: boolean;
  exceptionApprovalLevel: BlackoutApprovalLevel;
  isActive: boolean;
  createdBy?: { _id: string; name?: string } | string;
}

export interface BlackoutInput {
  name: string;
  startDate: string;
  endDate: string;
  departments: string[];
  reason: string;
  allowExceptions: boolean;
  exceptionApprovalLevel: BlackoutApprovalLevel;
  isActive?: boolean;
}

export const SANDWICH_RULE_TYPES = [
  { value: 'none', label: 'No sandwich — only working days count' },
  { value: 'weekend_only', label: 'Weekly offs between leave days count' },
  { value: 'holiday_only', label: 'Holidays between leave days count' },
  { value: 'both', label: 'Weekly offs and holidays between leave days count' },
  { value: 'extended', label: 'Extended (same as above; kept for existing rules)' },
] as const;

export type SandwichRuleType = (typeof SANDWICH_RULE_TYPES)[number]['value'];

export interface SandwichRule {
  _id: string;
  name: string;
  department?: string;
  leaveTypes: string[];
  ruleType: SandwichRuleType;
  isDefault: boolean;
  isActive: boolean;
  priority: number;
}

export interface SandwichRuleInput {
  name: string;
  department?: string;
  leaveTypes: string[];
  ruleType: SandwichRuleType;
  isDefault: boolean;
  isActive: boolean;
  priority: number;
}

export interface PolicyLeaveType {
  type: string;
  displayName?: string;
  totalDays: number;
  unlimited?: boolean;
}

export const leaveRulesAPI = {
  getBlackouts: async (params?: { isActive?: boolean }): Promise<BlackoutDate[]> => {
    const response = await api.get('/blackout-dates', { params });
    return Array.isArray(response.data) ? response.data : [];
  },
  createBlackout: async (data: BlackoutInput): Promise<BlackoutDate> => (await api.post('/blackout-dates', data)).data,
  updateBlackout: async (id: string, data: Partial<BlackoutInput>): Promise<BlackoutDate> => (await api.put(`/blackout-dates/${id}`, data)).data,
  /** Deactivates; the record is kept for history. */
  deactivateBlackout: async (id: string): Promise<void> => { await api.delete(`/blackout-dates/${id}`); },

  getSandwichRules: async (): Promise<SandwichRule[]> => {
    const response = await api.get('/sandwich-rules');
    return Array.isArray(response.data) ? response.data : [];
  },
  createSandwichRule: async (data: SandwichRuleInput): Promise<SandwichRule> => (await api.post('/sandwich-rules', data)).data,
  updateSandwichRule: async (id: string, data: Partial<SandwichRuleInput>): Promise<SandwichRule> => (await api.put(`/sandwich-rules/${id}`, data)).data,

  /** Categories of the caller's leave policy. */
  getLeaveTypes: async (): Promise<PolicyLeaveType[]> => {
    const response = await api.get('/leave-policies/leave-types');
    return Array.isArray(response.data) ? response.data : [];
  },
};

export default leaveRulesAPI;
