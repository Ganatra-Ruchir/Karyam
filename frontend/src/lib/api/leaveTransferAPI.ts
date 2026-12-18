import api from './client';

export type LeaveTransferStatus = 'pending' | 'approved' | 'rejected';

export interface TransferParty {
  _id: string;
  firstName?: string;
  lastName?: string;
}

export interface LeaveTransfer {
  _id: string;
  donor: TransferParty | string;
  recipient: TransferParty | string;
  leaveType: string;
  days: number;
  reason: string;
  status: LeaveTransferStatus;
  approvedBy?: { _id: string; name?: string } | string;
  approvedDate?: string;
  rejectionReason?: string;
  expiryDate?: string;
  isEmergency?: boolean;
  createdAt?: string;
}

export const leaveTransferAPI = {
  /** Your donations and what you received; every transfer for an org-wide leave viewer. */
  list: async (params?: { status?: LeaveTransferStatus }): Promise<LeaveTransfer[]> => {
    const response = await api.get('/leave-transfers', { params });
    return Array.isArray(response.data) ? response.data : [];
  },

  donate: async (data: { recipient: string; leaveType: string; days: number; reason: string; isEmergency?: boolean }): Promise<LeaveTransfer> => {
    const response = await api.post('/leave-transfers', data);
    return response.data;
  },

  decide: async (id: string, status: 'approved' | 'rejected', rejectionReason?: string): Promise<LeaveTransfer> => {
    const response = await api.put(`/leave-transfers/${id}/approve`, { status, rejectionReason });
    return response.data;
  },

  /** The caller's own team member id. */
  myMemberId: async (): Promise<string | null> => {
    const response = await api.get('/team-members/me');
    return response.data?._id ?? null;
  },
};

export default leaveTransferAPI;
