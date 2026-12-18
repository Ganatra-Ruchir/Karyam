import api from './client';

export interface LeaveType {
  type: string;
  displayName?: string;
  totalDays: number;
  /** No annual ceiling — SOS leave and the like. Balance limits do not apply. */
  unlimited?: boolean;
  carryForwardLimit: number;
  encashmentAllowed: boolean;
  maxEncashmentDays: number;
  requiresApproval?: boolean;
  maxConsecutiveDays?: number;
  documentRequired?: boolean;
  priorityLevel?: 'normal' | 'urgent' | 'critical' | 'sos';
  /**
   * The dating rule for this type, as the server enforces it. Sent with the type
   * so the date picker and the validation cannot disagree.
   */
  earliestStartDate?: string;
  noticeDays?: number;
  backdateDays?: number;
  sandwichRuleApplies?: boolean;
  extendedSandwichRuleApplies?: boolean;
}

export interface PersonRef {
  _id: string;
  firstName: string;
  lastName: string;
}

export interface LeaveApprovalStep {
  level: number;
  /** The named approver (the member's manager); absent for an organisation-wide step. */
  approver?: PersonRef | string | null;
  roleName?: string;
  status: 'pending' | 'approved' | 'rejected';
  comments?: string;
  actionDate?: string;
}

export interface LeaveDocument {
  _id?: string;
  name: string;
  /** API path of the stored file — download it through `leaveAPI.downloadDocument`, never render it as a link. */
  url: string;
  fileId?: string;
  contentType?: string;
  size?: number;
  uploadedAt: string;
}

export interface LeaveComment {
  _id: string;
  user: PersonRef;
  text: string;
  mentions: PersonRef[];
  createdAt: string;
}

export interface HandoverTask {
  _id?: string;
  task: string;
  assignedTo: PersonRef;
  status: 'pending' | 'completed';
  createdAt?: string;
}

export interface Leave {
  _id: string;
  teamMember: {
    _id: string;
    firstName: string;
    lastName: string;
    teamMemberId: string;
    department?: string;
  };
  leaveType: string;
  priority: 'normal' | 'urgent' | 'critical' | 'sos';
  isSOS: boolean;
  sosCategory?: 'death' | 'medical_emergency' | 'family_crisis' | 'natural_disaster' | 'other';
  sosDetails?: string;
  startDate: string;
  endDate: string;
  /** Days charged: working days plus any sandwiched weekly offs / holidays, or 0.5 for a half day. */
  totalDays: number;
  workingDays?: number;
  sandwichDays?: number;
  sandwichDates?: string[];
  /** Days beyond the allowance, and what they count as. Set when the leave is approved. */
  overflowDays?: number;
  overflowLeaveType?: 'paid' | 'unpaid';
  halfDay?: boolean;
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  appliedDate: string;
  approvalWorkflow?: LeaveApprovalStep[];
  currentApprovalLevel?: number;
  finalApprovedBy?: PersonRef;
  finalApprovedDate?: string;
  rejectionReason?: string;
  cancellationReason?: string;
  documentsRequired?: boolean;
  postApprovalDocDeadline?: string;
  documents?: LeaveDocument[];
  comments?: LeaveComment[];
  handoverTasks?: HandoverTask[];
  outOfOffice?: { enabled: boolean; message: string; autoReply: boolean };
  createdAt: string;
  updatedAt: string;
}

export interface LeaveBalanceEntry {
  leaveType: string;
  total: number;
  used: number;
  carriedForward: number;
  encashed: number;
  available: number;
  donated?: number;
  received?: number;
  expired?: number;
  /** The category has no annual ceiling; usage is recorded, nothing is deducted. */
  unlimited?: boolean;
  /** A paid/unpaid row that only records days taken beyond an allowance — it has no allowance of its own. */
  isOverflow?: boolean;
}

export interface LeaveBalance {
  balances: LeaveBalanceEntry[];
  compOffBalance: number;
}

export interface LeaveStats {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
  cancelled: number;
  onLeaveToday: number;
}

export interface TeamLeaveBalanceRow {
  teamMember: {
    _id: string;
    firstName?: string;
    lastName?: string;
    teamMemberId?: string;
    department?: string;
  };
  /** Yearly entitlement including anything carried forward. */
  total: number;
  used: number;
  remaining: number;
  /** False when the member has no balance row yet and the policy total is shown. */
  seeded: boolean;
}

/** What a request would cost, as the server counts it — the apply form shows this rather than counting itself. */
export interface LeavePreview {
  leaveType: string;
  startDate: string;
  endDate: string;
  halfDay: boolean;
  totalDays: number;
  workingDays: number;
  sandwichDays: number;
  sandwichDates: string[];
  calendarDays: number;
  nonWorkingDays: Array<{ date: string; kind: 'weekly_off' | 'holiday'; name?: string }>;
  ruleApplied: string | null;
  balance: {
    unlimited: boolean;
    available: number | null;
    pendingDays: number;
    coveredDays: number;
    overflowDays: number;
    overflowLeaveType: 'paid' | 'unpaid';
  };
  overlap: { leaveId: string; startDate: string; endDate: string; status: string } | null;
  blackout: { name: string; allowExceptions: boolean; approvalLevel: string } | null;
  documentRequired: boolean;
}

export interface TeamCalendarEntry {
  _id: string;
  teamMember: { _id: string; name: string };
  startDate: string;
  endDate: string;
  halfDay: boolean;
  status: string;
  /** The leave type, or "leave" for colleagues whose leave details you may not see. */
  type: string;
}

export const LEAVE_DOCUMENT_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];
export const LEAVE_DOCUMENT_MAX_BYTES = 5 * 1024 * 1024;

/** A client-side check that mirrors the server's upload rule; null when the file is acceptable. */
export const leaveDocumentProblem = (file: File): string | null => {
  if (!LEAVE_DOCUMENT_TYPES.includes(file.type) || !/\.(pdf|jpe?g|png)$/i.test(file.name)) {
    return 'Only PDF, JPG or PNG files can be attached';
  }
  if (file.size > LEAVE_DOCUMENT_MAX_BYTES) return 'The file must be 5 MB or smaller';
  return null;
};

export const leaveAPI = {
  getAll: async (params?: { status?: string; teamMember?: string; startDate?: string; endDate?: string }) => {
    const response = await api.get('/leaves', { params });
    return response.data;
  },

  /** The caller's own leave history. */
  getMine: async (): Promise<Leave[]> => {
    const response = await api.get('/leaves/my-leaves');
    return Array.isArray(response.data) ? response.data : [];
  },

  /** Leave requests whose current step is waiting on the caller. */
  getPendingApprovals: async (): Promise<Leave[]> => {
    const response = await api.get('/leaves/pending-approvals');
    return Array.isArray(response.data) ? response.data : [];
  },

  /** Counts for the Leave Management tiles, computed server-side over the caller's scope. */
  getStats: async (params?: { teamMember?: string; startDate?: string; endDate?: string }): Promise<LeaveStats> => {
    const response = await api.get<LeaveStats>('/leaves/stats', { params });
    return response.data;
  },

  preview: async (params: { leaveType: string; startDate: string; endDate: string; halfDay?: boolean; teamMember?: string }): Promise<LeavePreview> => {
    const response = await api.get('/leaves/preview', { params: { ...params, halfDay: params.halfDay ? 'true' : undefined } });
    return response.data?.data as LeavePreview;
  },

  create: async (leaveData: {
    teamMember?: string;
    leaveType: string;
    startDate: string;
    endDate: string;
    reason: string;
    priority?: string;
    halfDay?: boolean;
    handoverTo?: string;
    workStatus?: string;
    emergencyContact?: string;
  }) => {
    const response = await api.post('/leaves', leaveData);
    // `overflowNotice` rides along only when the request runs past the allowance.
    return response.data as {
      _id?: string;
      status?: string;
      overflowNotice?: {
        pooledDays: number;
        overflowDays: number;
        overflowLeaveType: 'paid' | 'unpaid';
        remaining: number;
        totalDays: number;
      };
      [key: string]: unknown;
    };
  },

  createSOSLeave: async (sosData: {
    teamMember?: string;
    startDate: string;
    endDate: string;
    reason: string;
    sosCategory: string;
    sosDetails?: string;
    emergencyContact?: string;
  }) => {
    const response = await api.post('/leaves/sos', sosData);
    return response.data;
  },

  /** Approve or reject the current step. A rejection needs a reason (`comments`). */
  updateStatus: async (id: string, statusData: { status: string; comments?: string }) => {
    if (!statusData.status) throw new Error('Status is required');
    const response = await api.put(`/leaves/${id}/status`, { status: statusData.status, comments: statusData.comments || '' });
    return response.data;
  },

  /** A reason is required to cancel approved leave. */
  cancel: async (id: string, cancellationReason?: string) => {
    const response = await api.patch(`/leaves/${id}/cancel`, { cancellationReason: cancellationReason ?? '' });
    return response.data;
  },

  uploadDocument: async (id: string, file: File, name?: string): Promise<Leave> => {
    const form = new FormData();
    form.append('file', file);
    if (name) form.append('name', name);
    const response = await api.post(`/leaves/${id}/documents`, form);
    return response.data;
  },

  /**
   * Kept for older callers. Documents are uploaded files now; a bare URL is
   * refused rather than stored and later rendered as a link.
   */
  addDocument: async (id: string, document: File | { name: string; url: string }): Promise<Leave> => {
    if (typeof File !== 'undefined' && document instanceof File) return leaveAPI.uploadDocument(id, document);
    throw new Error('Attach the document as a PDF, JPG or PNG file');
  },

  /** Fetches the stored file with the caller's credentials and saves it. */
  downloadDocument: async (id: string, fileId: string, fallbackName = 'document'): Promise<void> => {
    const response = await api.get(`/leaves/${id}/documents/${fileId}`, { responseType: 'blob' });
    const disposition: string = response.headers?.['content-disposition'] ?? '';
    const match = disposition.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
    const filename = match ? decodeURIComponent(match[1]) : fallbackName;
    const objectUrl = URL.createObjectURL(response.data as Blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  },

  removeDocument: async (id: string, docIndex: number) => {
    const response = await api.delete(`/leaves/${id}/documents/${docIndex}`);
    return response.data;
  },

  getBalance: async (teamMemberId: string, year?: number): Promise<LeaveBalance> => {
    const response = await api.get(`/leaves/balance/${teamMemberId}`, { params: year ? { year } : undefined });
    return response.data;
  },

  /** Every visible member's yearly entitlement at once, for the balance table. */
  getAllBalances: async (year?: number): Promise<TeamLeaveBalanceRow[]> => {
    const response = await api.get('/leaves/balances', { params: year ? { year } : undefined });
    return (response.data?.data ?? []) as TeamLeaveBalanceRow[];
  },

  /** The caller's own balance (`me` lets the server resolve the team member record). */
  getMyBalance: async (): Promise<LeaveBalance> => {
    const response = await api.get('/leaves/balance/me');
    return response.data;
  },

  getLeaveTypes: async (department?: string): Promise<LeaveType[]> => {
    const response = await api.get('/leave-policies/leave-types', { params: department ? { department } : {} });
    return response.data;
  },

  /** How many are away today, counted on the organisation's calendar by the server. */
  getTodayLeaves: async () => {
    const stats = await leaveAPI.getStats();
    return { onLeave: stats.onLeaveToday };
  },

  detectSandwich: async (teamMemberId: string, startDate: string, endDate: string, leaveType?: string) => {
    const response = await api.get('/leaves/detect-sandwich', { params: { teamMemberId, startDate, endDate, leaveType } });
    return response.data;
  },

  getTeamCalendar: async (month: number, year: number): Promise<TeamCalendarEntry[]> => {
    const response = await api.get('/leaves/team-calendar', { params: { month, year } });
    return Array.isArray(response.data) ? response.data : [];
  },

  /** Credits the current month's accrual. Safe to repeat: the server's ledger records each month once. */
  runMonthlyAccrual: async (): Promise<{ message: string; members?: number; credited?: number; failed?: number }> => {
    const response = await api.post('/leaves/monthly-accrual');
    return response.data;
  },

  /** Carries a finished year's unused allowance into the next one. */
  carryForward: async (year: number): Promise<{ message: string; count: number }> => {
    const response = await api.post('/leaves/carry-forward', { year });
    return response.data;
  },

  addComment: async (id: string, text: string, mentions: string[] = []): Promise<LeaveComment> => {
    const response = await api.post(`/leaves/${id}/comments`, { text, mentions });
    return response.data;
  },

  addHandoverTask: async (id: string, task: string, assignedTo: string): Promise<HandoverTask> => {
    const response = await api.post(`/leaves/${id}/handover-tasks`, { task, assignedTo });
    return response.data;
  },

  updateHandoverTask: async (id: string, taskIndex: number, status: 'pending' | 'completed'): Promise<HandoverTask> => {
    const response = await api.patch(`/leaves/${id}/tasks/${taskIndex}`, { status });
    return response.data;
  },

  setOutOfOffice: async (id: string, data: { enabled: boolean; message: string; autoReply: boolean }) => {
    const response = await api.patch(`/leaves/${id}/out-of-office`, data);
    return response.data;
  },
};

/**
 * Where a leave stands, in words. A multi-step request that has cleared one
 * step is not "approved" — it is waiting on the next approver.
 */
export const leaveStatusLabel = (leave: Pick<Leave, 'status' | 'approvalWorkflow' | 'currentApprovalLevel'>): string => {
  const steps = leave.approvalWorkflow ?? [];
  if (leave.status !== 'pending' || steps.length === 0) {
    return leave.status.charAt(0).toUpperCase() + leave.status.slice(1);
  }
  const level = Math.min(leave.currentApprovalLevel ?? 0, steps.length - 1);
  const role = steps[level]?.roleName;
  const roleLabel = role ? ` (${role === 'hr' ? 'HR' : role === 'mp' ? 'MP' : role.charAt(0).toUpperCase() + role.slice(1)})` : '';
  return steps.length > 1 ? `Awaiting step ${level + 1} of ${steps.length}${roleLabel}` : `Awaiting approval${roleLabel}`;
};

export default leaveAPI;
