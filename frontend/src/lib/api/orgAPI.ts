import api from './client';

export type Department = {
  _id: string;
  name: string;
  code: string;
  description?: string;
  head?: { _id: string; firstName: string; lastName: string; teamMemberId?: string } | null;
  costCenter?: string;
  parentDepartment?: { _id: string; name: string; code: string } | null;
  isActive: boolean;
  memberCount?: number;
  subDepartmentCount?: number;
  createdAt: string;
  updatedAt: string;
};

export type DepartmentInput = {
  name: string;
  code: string;
  description?: string;
  head?: string | null;
  costCenter?: string;
  parentDepartment?: string | null;
  isActive?: boolean;
};

export type LocationType = 'office' | 'branch' | 'region' | 'state' | 'country';

export type OrgLocation = {
  _id: string;
  name: string;
  code: string;
  type: LocationType;
  address: {
    street?: string;
    city?: string;
    state?: string;
    zipCode?: string;
    country: string;
  };
  timezone: string;
  parentLocation?: { _id: string; name: string; code: string } | null;
  isActive: boolean;
  memberCount?: number;
  subLocationCount?: number;
  geofenceCount?: number;
  createdAt: string;
  updatedAt: string;
};

export type LocationInput = {
  name: string;
  code: string;
  type: LocationType;
  address: {
    street?: string;
    city?: string;
    state?: string;
    zipCode?: string;
    country: string;
  };
  timezone: string;
  parentLocation?: string | null;
  isActive?: boolean;
};

export type HeadcountSummary = {
  activeHeadcount: number;
  departmentCount: number;
  attritionRate: number;
  separatedCount: number;
  byDepartment: Array<{ department: string; count: number }>;
};

export type ExpiringDocument = {
  _id: string;
  documentName: string;
  documentType: string;
  expiryDate: string;
  daysLeft: number;
  expired: boolean;
  employee: {
    _id: string;
    firstName: string;
    lastName: string;
    employeeId: string;
    department?: string;
  } | null;
};

export type OrgAnalytics = {
  managerCount: number;
  individualContributorCount: number;
  spanOfControl: {
    average: number;
    max: number;
    overloadedManagers: number;
    topManagers: Array<{
      _id: string;
      firstName: string;
      lastName: string;
      position?: string;
      department?: string;
      directReports: number;
    }>;
  };
  tenure: {
    averageYears: number;
    distribution: Array<{ bucket: string; count: number }>;
  };
  attritionByDepartment: Array<{ department: string; separated: number; total: number; rate: number }>;
  headlessDepartments: number;
  headlessDepartmentNames: string[];
};

export type OrgChartNode = {
  _id: string;
  firstName: string;
  lastName: string;
  employeeId: string;
  position?: string;
  department?: string;
  avatarUrl?: string;
  managerId: string | null;
  /**
   * Where this reporting line came from. `reporting` is a manager recorded on
   * the person; `team` is inferred from the manager of a team they are in, and
   * is shown as inferred so it is not read as a stated line.
   */
  via?: 'reporting' | 'team' | null;
};

export type OrgChart = {
  nodes: OrgChartNode[];
  roots: string[];
  truncated?: boolean;
  /**
   * False when nothing connects anybody — no reporting lines recorded and no
   * teams to infer them from. The chart says so rather than drawing a row of
   * disconnected cards.
   */
  hierarchyKnown?: boolean;
};

type Envelope<T> = { success: boolean; message?: string; data: T };

/** A department or location as offered in a select. */
export type OrgOption = { _id: string; name: string; code: string };

/** A member row of a department or location — names and role only. */
export type OrgMember = {
  _id: string;
  firstName: string;
  lastName: string;
  teamMemberId?: string;
  position?: string;
  status?: 'active' | 'inactive' | 'terminated';
};

export type OrgMemberPage = {
  data: OrgMember[];
  pagination: { page: number; limit: number; total: number; pages: number; hasNext: boolean; hasPrev: boolean };
};

const toOptions = (rows: Array<{ _id: string; name: string; code: string }> | undefined): OrgOption[] =>
  (rows ?? []).map(({ _id, name, code }) => ({ _id, name, code }));

/** Active departments, for any screen that assigns one. */
export const listDepartmentOptions = async (): Promise<OrgOption[]> => {
  const response = await api.get<Envelope<Department[]>>('/departments', { params: { isActive: 'true' } });
  return toOptions(response.data.data);
};

/** Active locations, for any screen that assigns one. */
export const listLocationOptions = async (): Promise<OrgOption[]> => {
  const response = await api.get<Envelope<OrgLocation[]>>('/locations', { params: { isActive: 'true' } });
  return toOptions(response.data.data);
};

export const orgAPI = {
  // Departments
  listDepartments: async (params?: { search?: string; isActive?: boolean }) => {
    const response = await api.get<Envelope<Department[]>>('/departments', { params });
    return response.data.data;
  },
  createDepartment: async (data: DepartmentInput) => {
    const response = await api.post<Envelope<Department>>('/departments', data);
    return response.data.data;
  },
  updateDepartment: async (id: string, data: Partial<DepartmentInput>) => {
    const response = await api.put<Envelope<Department>>(`/departments/${id}`, data);
    return response.data.data;
  },
  deleteDepartment: async (id: string, reassignTo?: string) => {
    const response = await api.delete<Envelope<null>>(`/departments/${id}`, {
      params: reassignTo ? { reassignTo } : undefined
    });
    return response.data;
  },
  listDepartmentMembers: async (id: string, page = 1, limit = 20, includeInactive = false): Promise<OrgMemberPage> => {
    const response = await api.get<Envelope<OrgMember[]> & { pagination: OrgMemberPage['pagination'] }>(
      `/departments/${id}/members`,
      { params: { page, limit, ...(includeInactive ? { includeInactive: 'true' } : {}) } }
    );
    return { data: response.data.data ?? [], pagination: response.data.pagination };
  },

  // Locations
  listLocations: async (params?: { search?: string; type?: LocationType; isActive?: boolean }) => {
    const response = await api.get<Envelope<OrgLocation[]>>('/locations', { params });
    return response.data.data;
  },
  createLocation: async (data: LocationInput) => {
    const response = await api.post<Envelope<OrgLocation>>('/locations', data);
    return response.data.data;
  },
  updateLocation: async (id: string, data: Partial<LocationInput>) => {
    const response = await api.put<Envelope<OrgLocation>>(`/locations/${id}`, data);
    return response.data.data;
  },
  deleteLocation: async (id: string, reassignTo?: string) => {
    const response = await api.delete<Envelope<null>>(`/locations/${id}`, {
      params: reassignTo ? { reassignTo } : undefined
    });
    return response.data;
  },
  listLocationMembers: async (id: string, page = 1, limit = 20, includeInactive = false): Promise<OrgMemberPage> => {
    const response = await api.get<Envelope<OrgMember[]> & { pagination: OrgMemberPage['pagination'] }>(
      `/locations/${id}/members`,
      { params: { page, limit, ...(includeInactive ? { includeInactive: 'true' } : {}) } }
    );
    return { data: response.data.data ?? [], pagination: response.data.pagination };
  },

  // Org insight
  getHeadcount: async () => {
    const response = await api.get<Envelope<HeadcountSummary>>('/org/headcount');
    return response.data.data;
  },
  getExpiringDocuments: async (days = 60) => {
    const response = await api.get<Envelope<ExpiringDocument[]>>('/org/documents/expiring', {
      params: { days }
    });
    return response.data.data;
  },
  getAnalytics: async () => {
    const response = await api.get<Envelope<OrgAnalytics>>('/org/analytics');
    return response.data.data;
  },
  getChart: async () => {
    const response = await api.get<Envelope<OrgChart>>('/org/chart');
    return response.data.data;
  }
};

export default orgAPI;
