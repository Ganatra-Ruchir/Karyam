import api from './client';

export type AllocationStatus = 'active' | 'pending' | 'completed' | 'cancelled';

export interface Allocation {
  _id: string;
  teamMember: {
    _id: string;
    firstName?: string;
    lastName?: string;
    email?: string;
    position?: string;
    department?: string;
  } | string;
  project: { _id: string; name?: string; status?: string } | string;
  percentage: number;
  /** Date-only, stored at UTC midnight; both ends inclusive. */
  startDate: string;
  endDate: string;
  role?: string;
  notes?: string;
  status: AllocationStatus;
  cancelledAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface AllocationWrite {
  teamMember?: string;
  project?: string;
  percentage?: number;
  /** YYYY-MM-DD */
  startDate?: string;
  endDate?: string;
  role?: string;
  notes?: string;
  status?: Exclude<AllocationStatus, 'cancelled'>;
}

export interface PeriodAllocation {
  allocationId: string;
  projectId: string | null;
  projectName: string | null;
  percentage: number;
  role: string | null;
  status: string | null;
}

export interface UtilisationPeriod {
  from: string;
  to: string;
  total: number;
  allocations: PeriodAllocation[];
}

export interface MemberUtilisation {
  teamMember: { _id: string; name: string; department: string | null };
  peak: number;
  overloaded: boolean;
  periods: UtilisationPeriod[];
}

export interface AllocationConflict {
  teamMember: { _id: string; name: string; department: string | null };
  peak: number;
  periods: UtilisationPeriod[];
}

/** Body of the 409 returned when a write would take a member past 100%. */
export interface CapacityRefusal {
  code: 'ALLOCATION_OVER_CAPACITY';
  message: string;
  peak: number;
  from: string;
  to: string;
  conflicts: PeriodAllocation[];
}

export const capacityRefusalFrom = (error: unknown): CapacityRefusal | null => {
  const response = (error as { response?: { status?: number; data?: Partial<CapacityRefusal> } })?.response;
  const data = response?.data;
  return response?.status === 409 && data?.code === 'ALLOCATION_OVER_CAPACITY'
    ? (data as CapacityRefusal)
    : null;
};

export interface AllocationListParams {
  teamMember?: string;
  project?: string;
  status?: AllocationStatus;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

export interface WindowParams {
  from?: string;
  to?: string;
  teamMember?: string;
  project?: string;
}

const clean = <T extends object>(params: T): Partial<T> =>
  Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== '')) as Partial<T>;

export const allocationsAPI = {
  list: async (params: AllocationListParams = {}) => {
    const response = await api.get('/allocations', { params: clean(params) });
    return {
      data: (response.data?.data ?? []) as Allocation[],
      pagination: response.data?.pagination as { page: number; limit: number; total: number; pages: number },
    };
  },

  mine: async (params: { from?: string; to?: string } = {}) => {
    const response = await api.get('/allocations/mine', { params: clean(params) });
    return response.data?.data as {
      allocations: Allocation[];
      periods: UtilisationPeriod[];
      peak: number;
      from?: string;
      to?: string;
    };
  },

  /** Active team members and live projects for the form, narrowed by `search`. */
  options: async (params: { search?: string; kind?: 'members' | 'projects'; limit?: number } = {}) => {
    const response = await api.get('/allocations/options', { params: clean(params) });
    return response.data?.data as {
      members: Array<{ _id: string; name: string; department: string | null }>;
      projects: Array<{ _id: string; name: string; status: string | null }>;
    };
  },

  utilisation: async (params: WindowParams = {}) => {
    const response = await api.get('/allocations/utilisation', { params: clean(params) });
    return response.data?.data as { from: string; to: string; members: MemberUtilisation[] };
  },

  conflicts: async (params: WindowParams = {}) => {
    const response = await api.get('/allocations/conflicts', { params: clean(params) });
    return response.data?.data as { from: string; to: string; conflicts: AllocationConflict[] };
  },

  create: async (data: AllocationWrite) => {
    const response = await api.post('/allocations', data);
    return response.data?.data as Allocation;
  },

  update: async (id: string, data: AllocationWrite) => {
    const response = await api.put(`/allocations/${id}`, data);
    return response.data?.data as Allocation;
  },

  /** Cancels; the allocation stays in history and stops holding capacity. */
  cancel: async (id: string) => {
    const response = await api.delete(`/allocations/${id}`);
    return response.data?.data as Allocation;
  },
};

export default allocationsAPI;
