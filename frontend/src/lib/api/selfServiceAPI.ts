import api from '@/lib/api/client';

/** A released payslip as the self-service list returns it. Amounts are paise. */
export interface PayslipSummary {
  _id: string;
  year: number;
  month: number;
  runType: 'regular' | 'adjustment';
  grossPaise: number;
  totalDeductionsPaise: number;
  netPaise: number;
  /** Rupee mirror of netPaise. */
  netSalary?: number;
  releaseStatus: 'approved' | 'sent';
  attendance?: { payableDays: number; calendarDays: number };
}

const selfServiceAPI = {
  // Dashboard
  getDashboardStats: async () => {
    const res = await api.get('/self-service/dashboard');
    return res.data;
  },

  // Personal Info Updates
  getPersonalInfoUpdates: async (params?: { teamMember?: string; status?: string; limit?: number }) => {
    const res = await api.get('/self-service/personal-info-updates', { params });
    return res.data;
  },

  createPersonalInfoUpdate: async (data: {
    updateType: string;
    currentData: string;
    proposedData: string;
    reason: string;
  }) => {
    const res = await api.post('/self-service/personal-info-updates', data);
    return res.data;
  },

  updatePersonalInfoStatus: async (id: string, data: { status: string; rejectionReason?: string }) => {
    const res = await api.put(`/self-service/personal-info-updates/${id}`, data);
    return res.data;
  },

  // Reimbursements
  getReimbursements: async (params?: { teamMember?: string; status?: string; limit?: number }) => {
    const res = await api.get('/self-service/reimbursements', { params });
    return res.data;
  },

  createReimbursement: async (formData: FormData) => {
    const res = await api.post('/self-service/reimbursements', formData);
    return res.data;
  },

  // `stage` targets one leg of the two-stage approval chain (management or
  // finance). Omit it and the server actions whichever stage is still
  // outstanding, which is the right default for a single approve/reject button.
  updateReimbursementStatus: async (
    id: string,
    data: { status: string; rejectionReason?: string; stage?: 'management' | 'finance' },
  ) => {
    const res = await api.put(`/self-service/reimbursements/${id}`, data);
    return res.data;
  },

  // Certificate Requests
  getCertificateRequests: async (params?: { teamMember?: string; status?: string; limit?: number }) => {
    const res = await api.get('/self-service/certificates', { params });
    return res.data;
  },

  createCertificateRequest: async (data: { type: string; purpose: string; addressedTo?: string }) => {
    const res = await api.post('/self-service/certificates', data);
    return res.data;
  },

  updateCertificateStatus: async (id: string, data: { status: string; rejectionReason?: string; certificateUrl?: string }) => {
    const res = await api.put(`/self-service/certificates/${id}`, data);
    return res.data;
  },

  // Assets
  getAssets: async (params?: { teamMember?: string; status?: string; limit?: number }) => {
    const res = await api.get('/self-service/assets', { params });
    return res.data;
  },

  /** Asset Management only: the server requires `create_asset`. */
  createAsset: async (data: Record<string, unknown>) => {
    const res = await api.post('/self-service/assets', data);
    return res.data;
  },

  /** Asset Management only: the server requires `update_asset`. */
  updateAsset: async (id: string, data: Record<string, unknown>) => {
    const res = await api.put(`/self-service/assets/${id}`, data);
    return res.data;
  },

  /** Asset Management only: the server requires `delete_asset`. */
  deleteAsset: async (id: string) => {
    const res = await api.delete(`/self-service/assets/${id}`);
    return res.data;
  },

  // Payslips: released payslips from approved payroll runs. The PDF itself is
  // downloaded with downloadAuthed from /api/self-service/payslips/:id.
  getPayslips: async (params?: { teamMember?: string; limit?: number }): Promise<PayslipSummary[]> => {
    const res = await api.get('/self-service/payslips', { params });
    return Array.isArray(res.data) ? res.data : [];
  },

  // Leave Encashments
  getEncashments: async (params?: { teamMember?: string; status?: string; limit?: number }) => {
    const res = await api.get('/leave-encashments', { params });
    return res.data;
  },

  createEncashment: async (data: { leaveType: string; days: number; year: number }) => {
    const res = await api.post('/leave-encashments', data);
    return res.data;
  },

  updateEncashmentStatus: async (id: string, data: { status: string; rejectionReason?: string }) => {
    const res = await api.put(`/leave-encashments/${id}/status`, data);
    return res.data;
  },
};

export default selfServiceAPI;
