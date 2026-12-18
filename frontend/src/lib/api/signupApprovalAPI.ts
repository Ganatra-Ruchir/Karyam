import api from './client';

/**
 * Self-service signup approval queue.
 *
 * A signup creates a `pending` account that can authenticate and reach nothing.
 * Approving it means assigning a role — that assignment is what grants access,
 * so `approve` requires one.
 */

export interface SignupRequest {
  _id: string;
  name: string;
  email: string;
  status: 'pending' | 'rejected' | 'active';
  role: string;
  signupRequestedAt: string;
  reviewedAt?: string;
  rejectionReason?: string;
  reviewedBy?: { _id: string; name: string; email: string };
}

/** Unwraps the backend's `{ data, pagination }` envelope; tolerates a bare array. */
const asRows = (payload: any): SignupRequest[] =>
  Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : [];

export const signupApprovalAPI = {
  list: async (status: 'pending' | 'rejected' | 'all' = 'pending') => {
    const response = await api.get('/signup-requests', { params: { status, limit: 100 } });
    return asRows(response.data);
  },

  count: async (): Promise<number> => {
    const response = await api.get('/signup-requests/count');
    return typeof response.data?.count === 'number' ? response.data.count : 0;
  },

  /**
   * `roleId` is an active Role the approver may grant. `createTeamMember`
   * defaults to true server-side, which files the HR record HR then completes.
   */
  approve: async (id: string, roleId: string, createTeamMember = true) => {
    const response = await api.post(`/signup-requests/${id}/approve`, { roleId, createTeamMember });
    return response.data;
  },

  /** A reason is required; the applicant is told it. */
  reject: async (id: string, reason: string) => {
    const response = await api.post(`/signup-requests/${id}/reject`, { reason });
    return response.data;
  },

  /** Active roles the caller may hand out (every permission in them is one the caller holds). */
  assignableRoles: async (): Promise<AssignableRole[]> => {
    const response = await api.get('/rbac/roles/assignable');
    return Array.isArray(response.data?.data) ? response.data.data : [];
  },
};

export interface AssignableRole {
  _id: string;
  name: string;
  description?: string;
  permissionCount: number;
}

export default signupApprovalAPI;
