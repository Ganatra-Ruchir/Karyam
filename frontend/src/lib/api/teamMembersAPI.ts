// path: frontend/src/lib/api/teamMembersAPI.ts
import api from './client';
import { listDepartmentOptions, listLocationOptions, type OrgOption } from './orgAPI';

/**
 * The original fixed list of fields of work. Departments are now records of
 * their own (sent as `departmentId`); this list is what the forms offer when
 * an organisation has not set any up yet, sent as the `department` name.
 */
export const TEAM_MEMBER_FIELDS = [
  'Project',
  'Programme',
  'Creative',
  'Finance',
  'HR',
  'Marketing',
  'Data',
] as const;

export type TeamMemberField = (typeof TEAM_MEMBER_FIELDS)[number];

export const isTeamMemberField = (value?: string): value is TeamMemberField =>
  !!value && (TEAM_MEMBER_FIELDS as readonly string[]).includes(value);

export const TEAM_MEMBER_DOCUMENT_TYPES = [
  { value: 'aadhaar_card', label: 'Aadhaar Card', accept: 'application/pdf' },
  { value: 'pan_card', label: 'PAN Card', accept: 'application/pdf' },
  {
    value: 'cancelled_cheque',
    label: 'Cancelled Cheque',
    accept: 'application/pdf,image/png,image/jpeg,image/webp',
  },
  {
    value: 'cv',
    label: 'CV / Resume',
    accept: 'application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
] as const;

/**
 * Display label for a stored `documentType`. Falls back to a de-slugged string so
 * legacy values the picker no longer offers (e.g. `id_proof`) still read cleanly.
 */
export const teamMemberDocumentTypeLabel = (value: string): string =>
  TEAM_MEMBER_DOCUMENT_TYPES.find(t => t.value === value)?.label ?? value.replace(/_/g, ' ');

export type TeamMemberStatus = 'active' | 'inactive' | 'terminated';

/**
 * A team member as the API returns it. Several fields are present only when
 * the viewer may see them: salary needs `view_salaries`; date of birth, address
 * and emergency contact need the member's own record or HR rights.
 */
export interface TeamMember {
  _id: string;
  teamMemberId?: string;
  userId?: string | null;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  position?: string;
  /** Department name (kept alongside the link for display and filters). */
  department?: string;
  departmentId?: string | null;
  locationId?: string | null;
  manager?: string | { _id: string; firstName?: string; lastName?: string } | null;
  salary?: number;
  salaryType?: string;
  // Labelled "Joining date" in the UI.
  hireDate?: string;
  status: TeamMemberStatus;
  avatarUrl?: string;
  createdAt?: string;
  updatedAt?: string;
}

/** A stored document, as listed. `documentNumber` arrives masked (last four only). */
export interface TeamMemberDocumentRecord {
  _id: string;
  teamMemberId: string;
  documentType: string;
  documentName: string;
  documentNumber?: string;
  filePath: string;
  fileSize?: number;
  mimeType?: string;
  createdAt: string;
  isVerified: boolean;
  verifiedAt?: string;
  verifiedBy?: { _id: string; name?: string } | null;
  uploadedBy?: { _id: string; name?: string } | null;
}

export type { OrgOption };

/** A login that can be linked to a team member record. */
export interface LinkableUser {
  _id: string;
  name: string;
  email: string;
  role?: string;
  status?: string;
}

/** Accept only absolute http(s) URLs — the same rule the server applies. */
export const isHttpUrl = (value: string): boolean => {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
};

/** A row of the colleague directory: names and role, nothing sensitive. */
export interface DirectoryMember {
  _id: string;
  firstName: string;
  lastName: string;
  teamMemberId?: string;
  position?: string;
  department?: string;
  status?: 'active' | 'inactive' | 'terminated';
}

/** A colleague as the open picker endpoint returns them: names and role only. */
export type Colleague = Pick<DirectoryMember, '_id' | 'firstName' | 'lastName' | 'position' | 'department'>;

export interface Paginated<T> {
  data: T[];
  pagination: { page: number; limit: number; total: number; pages: number; hasNext: boolean; hasPrev: boolean };
}

const toPaginated = <T,>(body: unknown): Paginated<T> => {
  const b = body as Partial<Paginated<T>> | T[] | undefined;
  if (Array.isArray(b)) {
    return { data: b, pagination: { page: 1, limit: b.length, total: b.length, pages: 1, hasNext: false, hasPrev: false } };
  }
  return {
    data: b?.data ?? [],
    pagination: b?.pagination ?? { page: 1, limit: 0, total: 0, pages: 0, hasNext: false, hasPrev: false },
  };
};

export interface TeamMemberListParams {
  page?: number;
  limit?: number;
  search?: string;
  status?: TeamMemberStatus | '';
  department?: string;
  departmentId?: string;
  locationId?: string;
  manager?: string;
  includeTerminated?: boolean;
}

export const teamsAPI = {
  getAll: async (params = {}) => {
    const response = await api.get("/team-members", { params: { limit: 100, ...params } });
    return Array.isArray(response.data) ? response.data : (response.data?.data ?? []);
  },

  /** One page of the full listing (needs view_team_members), with the server's total. */
  list: async (params: TeamMemberListParams = {}): Promise<Paginated<TeamMember>> => {
    const query: Record<string, string | number> = { page: params.page ?? 1, limit: params.limit ?? 20 };
    if (params.search?.trim()) query.search = params.search.trim();
    if (params.status) query.status = params.status;
    if (params.departmentId) query.departmentId = params.departmentId;
    else if (params.department) query.department = params.department;
    if (params.locationId) query.locationId = params.locationId;
    if (params.manager) query.manager = params.manager;
    // A status filter of "terminated" must not be hidden by the default exclusion.
    if (params.includeTerminated || params.status === 'terminated') query.includeTerminated = 'true';
    const response = await api.get('/team-members', { params: query });
    return toPaginated<TeamMember>(response.data);
  },

  /**
   * Every member matching the filters, page by page (100 per request, the
   * server's cap). Bounded so a runaway loop cannot hammer the API; callers
   * that only need to choose one member should use TeamMemberPicker instead.
   */
  listAll: async (
    params: Omit<TeamMemberListParams, 'page' | 'limit'> = {},
    maxPages = 50,
  ): Promise<TeamMember[]> => {
    const rows: TeamMember[] = [];
    for (let page = 1; page <= maxPages; page += 1) {
      const result = await teamsAPI.list({ ...params, page, limit: 100 });
      rows.push(...result.data);
      if (!result.pagination.hasNext) break;
    }
    return rows;
  },

  /** How many members match, without loading them. */
  count: async (params: { status?: TeamMemberStatus; includeTerminated?: boolean } = {}): Promise<number> => {
    const page = await teamsAPI.list({ ...params, page: 1, limit: 1 });
    return page.pagination.total;
  },

  /** Active departments for selects; empty when the organisation has none yet. */
  listDepartmentOptions: (): Promise<OrgOption[]> => listDepartmentOptions(),

  /** Active locations for selects. */
  listLocationOptions: (): Promise<OrgOption[]> => listLocationOptions(),

  /**
   * Link a login to a record that has none. Needs update_team_member and
   * update_user; the account and the record must carry the same email.
   */
  linkAccount: async (teamMemberId: string, userId: string) => {
    const response = await api.put(`/team-members/${teamMemberId}/link-account`, { userId });
    return response.data as TeamMember;
  },

  /** Logins that could be linked: active, non-root accounts (filtered on the client). */
  listLinkableUsers: async (): Promise<LinkableUser[]> => {
    const response = await api.get('/users');
    return Array.isArray(response.data?.users) ? response.data.users : [];
  },

  /** Colleague directory search for pickers — open to every signed-in user. */
  searchDirectory: async (params: {
    search?: string;
    page?: number;
    limit?: number;
    includeInactive?: boolean;
  } = {}): Promise<Paginated<DirectoryMember>> => {
    const response = await api.get('/team-members/directory', {
      params: {
        page: params.page ?? 1,
        limit: params.limit ?? 20,
        ...(params.search ? { search: params.search } : {}),
        ...(params.includeInactive ? { includeInactive: 'true' } : {}),
      },
    });
    return toPaginated<DirectoryMember>(response.data);
  },

  /**
   * Active colleagues matching `search` (name, position, department), at most
   * `limit` (server cap 50). Open to every signed-in user; the caller is never
   * in the list.
   */
  searchColleagues: async (
    params: { search?: string; limit?: number } = {},
    signal?: AbortSignal,
  ): Promise<Colleague[]> => {
    const response = await api.get('/team-members/colleagues', {
      params: { limit: params.limit ?? 20, ...(params.search ? { search: params.search } : {}) },
      signal,
    });
    return Array.isArray(response.data?.data) ? response.data.data : [];
  },

  getDirectoryByIds: async (ids: string[]): Promise<DirectoryMember[]> => {
    if (ids.length === 0) return [];
    const response = await api.get('/team-members/directory', { params: { ids: ids.join(',') } });
    return Array.isArray(response.data) ? response.data : [];
  },

  getById: async (id: string) => {
    const response = await api.get(`/team-members/${id}`);
    return response.data;
  },

  // Logged-in user's own team member record (with manager + shift populated).
  getMe: async () => {
    const response = await api.get('/team-members/me');
    return response.data;
  },

  // Self-service update. Server-side whitelist restricts fields to:
  // phone, address, emergencyContact, skills, socialProfiles.
  updateMe: async (data: object) => {
    const response = await api.put('/team-members/me', data);
    return response.data;
  },

  create: async (memberData: object) => {
    const response = await api.post("/team-members", memberData);
    return response.data;
  },

  update: async (id: string, memberData: object) => {
    const response = await api.put(`/team-members/${id}`, memberData);
    return response.data;
  },

  delete: async (id: string) => {
    const response = await api.delete(`/team-members/${id}`);
    return response.data;
  },


  // Documents (Aadhaar, PAN, cancelled cheque, CV) live in their own collection
  // and are stored in GridFS by the backend.
  getDocuments: async (teamMemberId: string): Promise<TeamMemberDocumentRecord[]> => {
    const response = await api.get(`/team-member-documents/team-member/${teamMemberId}`);
    return Array.isArray(response.data) ? response.data : [];
  },

  /** Mark a document verified. Refused (403) on one's own documents. */
  verifyDocument: async (documentId: string): Promise<TeamMemberDocumentRecord> => {
    const response = await api.patch(`/team-member-documents/${documentId}/verify`);
    return response.data;
  },

  uploadDocument: async (
    teamMemberId: string,
    file: File,
    meta: { documentType: string; documentName: string; documentNumber?: string },
  ) => {
    const formData = new FormData();
    formData.append("document", file);
    formData.append("teamMemberId", teamMemberId);
    formData.append("documentType", meta.documentType);
    formData.append("documentName", meta.documentName);
    if (meta.documentNumber) formData.append("documentNumber", meta.documentNumber);
    const response = await api.post("/team-member-documents/upload", formData, {
      headers: { "Content-Type": "multipart/form-data" },
    });
    return response.data;
  },

  deleteDocument: async (documentId: string) => {
    const response = await api.delete(`/team-member-documents/${documentId}`);
    return response.data;
  },

  // The team member record must already exist — the upload is keyed by its id, so
  // on the create form this runs after the record comes back.
  uploadAvatar: async (teamMemberId: string, file: File) => {
    const formData = new FormData();
    formData.append("avatar", file);
    const response = await api.post(`/avatars/team-member/${teamMemberId}`, formData, {
      headers: { "Content-Type": "multipart/form-data" },
    });
    return response.data;
  },
};

export const teamMembersAPI = teamsAPI;

// Export individual functions for flexibility
export const getAllTeamMembers = teamsAPI.getAll;
export const getTeamMemberById = teamsAPI.getById;
export const createTeamMember = teamsAPI.create;
export const updateTeamMember = teamsAPI.update;
export const deleteTeamMember = teamsAPI.delete;
export const getMyTeamMember = teamsAPI.getMe;
export const updateMyTeamMember = teamsAPI.updateMe;

export default teamsAPI;