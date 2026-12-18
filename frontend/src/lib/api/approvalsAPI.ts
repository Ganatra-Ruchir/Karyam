import api from './client';

/** Queues the Approval Center can show; the server returns only the ones the caller holds. */
export type ApprovalSection =
  | 'leaves' | 'attendance' | 'overtime' | 'separations' | 'probations'
  | 'reimbursements' | 'encashments' | 'settlements' | 'releases' | 'payrollRuns' | 'expenses';

export const APPROVAL_SECTIONS: ApprovalSection[] = [
  'leaves', 'attendance', 'overtime', 'separations', 'probations',
  'reimbursements', 'encashments', 'settlements', 'releases', 'payrollRuns', 'expenses',
];

export interface MemberSummary {
  _id: string;
  firstName?: string;
  lastName?: string;
  teamMemberId?: string;
  department?: string;
  position?: string;
}

/** Records are passed through as the server shapes them; each tab reads its own fields. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ApprovalRecord = Record<string, any> & { _id: string; teamMember?: MemberSummary; status?: string };

export type ApprovalsSummary = Partial<Record<ApprovalSection, number>> & { total: number };

export type AllApprovalsResponse = Partial<Record<ApprovalSection, ApprovalRecord[]>> & {
  sections: ApprovalSection[];
  summary: ApprovalsSummary;
};

export type ApprovalStats = ApprovalsSummary & { sections: ApprovalSection[] };

export type PaymentMode = 'bank_transfer' | 'cheque' | 'cash' | 'other';

/**
 * Time & Attendance requests waiting on the caller, per queue. Each count is
 * scoped like its queue (a manager counts their reports) and never includes the
 * caller's own requests.
 */
export interface TimeQueueCounts {
  leave: number;
  attendanceReview: number;
  exceptions: number;
  regularizations: number;
  overtime: number;
  compOff: number;
  wfh: number;
  leaveDonations: number;
  total: number;
}

export const approvalsAPI = {
  /** Every queue the caller may act on, with counts of what awaits action. */
  getAllPending: async (): Promise<AllApprovalsResponse> => {
    const response = await api.get('/approvals/all');
    return response.data;
  },

  /** Counts only. */
  getStats: async (): Promise<ApprovalStats> => {
    const response = await api.get('/approvals/stats');
    return response.data;
  },

  /** Pending regularization, WFH, comp-off, overtime and donation counts. */
  getTimeQueueCounts: async (): Promise<TimeQueueCounts> => {
    const response = await api.get('/time-approvals/pending-counts');
    return response.data?.data;
  },

  overtime: {
    approve: async (id: string) => (await api.patch(`/overtimes/${id}/approve`)).data,
    reject: async (id: string, reason: string) =>
      (await api.patch(`/overtimes/${id}/reject`, { rejectionReason: reason })).data,
  },

  // The approver is never sent: the server takes it from the session.
  separations: {
    approve: async (id: string) => (await api.put(`/separations/${id}/status`, { status: 'approved' })).data,
    reject: async (id: string, reason: string) =>
      (await api.put(`/separations/${id}/status`, { status: 'rejected', rejectionReason: reason })).data,
  },

  // Probation uses its own vocabulary: confirmed / extended / terminated.
  probations: {
    confirm: async (id: string, data: { reviewComments?: string; performanceRating: number }) =>
      (await api.put(`/probations/${id}/status`, { status: 'confirmed', ...data })).data,
    extend: async (id: string, data: { extensionReason: string; newEndDate?: string }) =>
      (await api.put(`/probations/${id}/status`, { status: 'extended', ...data })).data,
    terminate: async (id: string, reason: string) =>
      (await api.put(`/probations/${id}/status`, { status: 'terminated', reviewComments: reason })).data,
  },

  // The chain is sequential: the server acts on the stage that is due.
  reimbursements: {
    approve: async (id: string) => (await api.put(`/self-service/reimbursements/${id}`, { status: 'approved' })).data,
    reject: async (id: string, rejectionReason: string) =>
      (await api.put(`/self-service/reimbursements/${id}`, { status: 'rejected', rejectionReason })).data,
    markPaid: async (id: string, paymentReference?: string) =>
      (await api.put(`/self-service/reimbursements/${id}`, {
        status: 'paid',
        ...(paymentReference ? { paymentReference } : {}),
      })).data,
  },

  encashments: {
    approve: async (id: string) => (await api.put(`/leave-encashments/${id}/status`, { status: 'approved' })).data,
    reject: async (id: string, rejectionReason: string) =>
      (await api.put(`/leave-encashments/${id}/status`, { status: 'rejected', rejectionReason })).data,
    markProcessed: async (id: string) => (await api.put(`/leave-encashments/${id}/status`, { status: 'processed' })).data,
  },

  settlements: {
    approve: async (id: string) => (await api.put(`/settlements/${id}/status`, { status: 'approved' })).data,
    reject: async (id: string, reason: string) =>
      (await api.put(`/settlements/${id}/status`, { status: 'rejected', reason })).data,
    markPaid: async (id: string, paymentMode: PaymentMode, paymentReference?: string) =>
      (await api.put(`/settlements/${id}/status`, {
        status: 'processed',
        paymentMode,
        ...(paymentReference ? { paymentReference } : {}),
      })).data,
  },

  expenses: {
    approve: async (id: string) => (await api.patch(`/expenses/${id}/approve`)).data,
    reject: async (id: string, reason: string) => (await api.patch(`/expenses/${id}/reject`, { reason })).data,
  },

  releases: {
    approve: async (id: string) =>
      (await api.patch(`/financial-document-releases/${id}/action`, { decision: 'approved' })).data,
    reject: async (id: string, reason: string) =>
      (await api.patch(`/financial-document-releases/${id}/action`, { decision: 'rejected', reason })).data,
  },

  /**
   * Attendance review: working-hours exceptions a member explained (early
   * check-in, late or early check-out), and days flagged for review that need a
   * day type decided.
   */
  attendanceReview: {
    exceptions: async (status: 'pending' | 'all' = 'pending'): Promise<AttendanceException[]> => {
      const response = await api.get('/attendance/exceptions', { params: { status } });
      return Array.isArray(response.data?.data) ? response.data.data : [];
    },
    decideException: async (attendanceId: string, index: number, decision: 'approved' | 'rejected', note?: string) =>
      (await api.patch(`/attendance/${attendanceId}/exceptions/${index}`, {
        decision,
        ...(note ? { note } : {}),
      })).data,
    resolve: async (attendanceId: string, resolution: AttendanceResolution, notes: string) =>
      (await api.patch(`/attendance/${attendanceId}/resolve-review`, { resolution, notes })).data,
  },
};

export type AttendanceResolution = 'full_day' | 'half_day' | 'absent';

export interface AttendanceException {
  attendanceId: string;
  index: number;
  date: string;
  teamMember?: MemberSummary;
  type: 'early_check_in' | 'late_check_out' | 'early_check_out';
  reason: string;
  at: string;
  status: 'pending' | 'approved' | 'rejected';
  decisionNote?: string;
  reviewedBy?: { name?: string; email?: string };
}

export default approvalsAPI;
