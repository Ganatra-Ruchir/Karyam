import api from './client';

/**
 * Joiner onboarding.
 *
 * Distinct from the first-login policy gate at /onboarding, which decides
 * whether the app opens for a new joiner. This is the checklist around them —
 * much of it other people's work — and the HR view of where each has got to.
 */

export const ONBOARDING_OWNERS = [
  { value: 'team_member', label: 'Team member' },
  { value: 'hr', label: 'HR' },
  { value: 'manager', label: 'Manager' },
  { value: 'it', label: 'IT' },
] as const;

export type OnboardingOwner = (typeof ONBOARDING_OWNERS)[number]['value'];
/**
 * `skipped` is "not applicable" and only for optional items. A required item is
 * `done`, or `waived` by someone who manages onboarding with a recorded reason.
 */
export type OnboardingItemStatus = 'pending' | 'done' | 'skipped' | 'waived';

/** Whether an item counts towards completion. Mirrors the server's rule. */
export const isItemSettled = (item: Pick<OnboardingItem, 'required' | 'status'>): boolean =>
  item.required
    ? item.status === 'done' || item.status === 'waived'
    : item.status !== 'pending';

export interface OnboardingTemplateItem {
  _id: string;
  title: string;
  description?: string;
  owner: OnboardingOwner;
  order: number;
  required: boolean;
  isActive: boolean;
}

export interface OnboardingItem {
  template?: string;
  title: string;
  description?: string;
  owner: OnboardingOwner;
  required: boolean;
  order: number;
  status: OnboardingItemStatus;
  note?: string;
  completedBy?: { _id: string; name?: string } | string;
  completedAt?: string;
  waivedBy?: { _id: string; name?: string } | string;
  waivedAt?: string;
  waiverReason?: string;
}

export interface OnboardingProgress {
  _id: string;
  teamMember: {
    _id: string;
    firstName?: string;
    lastName?: string;
    teamMemberId?: string;
    email?: string;
    department?: string;
    position?: string;
    hireDate?: string;
    userId?: string;
  } | string;
  items: OnboardingItem[];
  startedAt: string;
  completedAt?: string;
  /** Server-computed, counting required items only. */
  requiredTotal?: number;
  requiredSettled?: number;
  percentComplete?: number;
}

export const onboardingAPI = {
  getTemplate: async (includeInactive = false) => {
    const response = await api.get('/onboarding/template', {
      params: includeInactive ? { includeInactive: 'true' } : {},
    });
    return (response.data?.data ?? []) as OnboardingTemplateItem[];
  },

  createTemplateItem: async (data: Partial<OnboardingTemplateItem>) => {
    const response = await api.post('/onboarding/template', data);
    return response.data?.data as OnboardingTemplateItem;
  },

  updateTemplateItem: async (id: string, data: Partial<OnboardingTemplateItem>) => {
    const response = await api.put(`/onboarding/template/${id}`, data);
    return response.data?.data as OnboardingTemplateItem;
  },

  /** Retires rather than deletes — joiners already using the item keep theirs. */
  retireTemplateItem: async (id: string) => {
    const response = await api.delete(`/onboarding/template/${id}`);
    return response.data;
  },

  getAllProgress: async (status?: 'complete' | 'in_progress') => {
    const response = await api.get('/onboarding/progress', { params: status ? { status } : {} });
    return (response.data?.data ?? []) as OnboardingProgress[];
  },

  getMyProgress: async () => {
    const response = await api.get('/onboarding/progress/me');
    return (response.data?.data ?? null) as OnboardingProgress | null;
  },

  startFor: async (teamMember: string) => {
    const response = await api.post('/onboarding/progress', { teamMember });
    return response.data?.data as OnboardingProgress;
  },

  setItemStatus: async (
    id: string,
    index: number,
    status: Exclude<OnboardingItemStatus, 'waived'>,
    note?: string,
  ) => {
    const response = await api.patch(`/onboarding/progress/${id}/items/${index}`, { status, note });
    return response.data?.data as OnboardingProgress;
  },

  /** Waive a required item. Needs `manage_onboarding`; never on your own checklist. */
  waiveItem: async (id: string, index: number, reason: string) => {
    const response = await api.patch(`/onboarding/progress/${id}/items/${index}`, { status: 'waived', reason });
    return response.data?.data as OnboardingProgress;
  },
};

export default onboardingAPI;
