import api from './client';
import { downloadAuthed } from '../downloadAuth';

/**
 * HR compliance: the audit trail, data retention (policies and the
 * export / anonymisation request queue) and the policy compliance reports.
 */

export const HR_AUDIT_ENTITY_TYPES = [
  'teamMember', 'document', 'policy', 'policy_category', 'policy_template', 'policy_version',
  'target_audience_group', 'statutory', 'retention', 'report',
  'probation', 'promotion', 'transfer', 'separation', 'exit_interview',
  'appointment_letter', 'training', 'performance', 'champion', 'onboarding',
  'department', 'location',
] as const;
export type HRAuditEntityType = (typeof HR_AUDIT_ENTITY_TYPES)[number];

export interface HRAuditLogEntry {
  _id: string;
  action: string;
  entityType: HRAuditEntityType;
  entityId?: string;
  performedBy?: { _id: string; name?: string; email?: string } | null;
  /** Field names, from/to states and counts — never the sensitive values. */
  changes?: Record<string, unknown>;
  ipAddress?: string;
  timestamp: string;
}

export interface AuditLogFilters {
  entityType?: string;
  entityId?: string;
  action?: string;
  /** YYYY-MM-DD, organisation calendar day. */
  startDate?: string;
  endDate?: string;
}

export type RetentionDataType = 'personal' | 'documents' | 'financial' | 'attendance' | 'performance';
export type RetentionAction = 'anonymise' | 'delete' | 'review';

export interface RetentionPolicy {
  dataType: RetentionDataType;
  retentionPeriodDays: number;
  action: RetentionAction;
  legalBasis: string;
  description: string;
  allowedActions: RetentionAction[];
  /** True when the organisation has not saved its own value and the default applies. */
  isDefault: boolean;
  updatedAt?: string;
}

export type RetentionRequestType = 'export' | 'anonymise';
export type RetentionRequestStatus = 'requested' | 'approved' | 'rejected' | 'processing' | 'processed' | 'failed';

export interface RetentionRequest {
  _id: string;
  teamMember?: { _id: string; firstName?: string; lastName?: string; teamMemberId?: string; status?: string } | null;
  type: RetentionRequestType;
  reason: string;
  status: RetentionRequestStatus;
  isOpen: boolean;
  requestedBy?: { _id: string; name?: string } | null;
  decidedBy?: { _id: string; name?: string } | null;
  decidedAt?: string;
  rejectionReason?: string;
  processedAt?: string;
  result?: { fieldsCleared: string[]; documentsDeleted: number; lettersRedacted: number };
  failureReason?: string;
  downloadCount: number;
  createdAt: string;
}

export interface DueForAnonymisation {
  _id: string;
  name: string;
  teamMemberId?: string;
  separatedOn: string;
  eligibleFrom: string;
}

export type ReportKind = 'compliance' | 'audit' | 'acknowledgments';
export type ReportFormat = 'json' | 'csv' | 'pdf';

export interface ReportFilters {
  policyId?: string;
  department?: string;
  /** YYYY-MM-DD */
  startDate?: string;
  endDate?: string;
}

export interface ReportResult {
  generatedAt: string;
  data: Array<Record<string, unknown>>;
}

export interface ReportStatistics {
  statistics: { totalPolicies: number; totalAcknowledgments: number; totalAccessLogs: number; totalTeamMembers: number };
}

const clean = <T extends object>(params: T): Partial<T> =>
  Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  ) as Partial<T>;

const apiBase = () => `${process.env.NEXT_PUBLIC_API_URL ?? ''}/api`;

const queryString = (params: Record<string, unknown>) => {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') qs.set(key, String(value));
  }
  const s = qs.toString();
  return s ? `?${s}` : '';
};

export const hrComplianceAPI = {
  // ── Audit trail ──────────────────────────────────────────────────────────
  /** One page of the HR audit trail; the raw response is normalised by usePaginatedList. */
  getAuditLogs: async (params: AuditLogFilters & { page: number; limit: number }, signal?: AbortSignal) => {
    const response = await api.get('/hr-compliance/audit-logs', { params: clean(params), signal });
    return response.data;
  },

  // ── Retention policies ──────────────────────────────────────────────────
  getPolicies: async (): Promise<RetentionPolicy[]> => {
    const response = await api.get('/hr-compliance/retention/policies');
    return response.data?.data ?? [];
  },

  updatePolicy: async (
    dataType: RetentionDataType,
    body: { retentionPeriodDays: number; action: RetentionAction; legalBasis?: string; description?: string },
  ): Promise<RetentionPolicy[]> => {
    const response = await api.put(`/hr-compliance/retention/policies/${dataType}`, body);
    return response.data?.data ?? [];
  },

  // ── Requests ──────────────────────────────────────────────────────────────
  /** Every request (manage_data_retention); the raw response is normalised by usePaginatedList. */
  listRequests: async (
    params: { status?: string; type?: string; page: number; limit: number },
    signal?: AbortSignal,
  ) => {
    const response = await api.get('/hr-compliance/retention/requests', { params: clean(params), signal });
    return response.data;
  },

  listMyRequests: async (): Promise<RetentionRequest[]> => {
    const response = await api.get('/hr-compliance/retention/requests/mine');
    return response.data?.data ?? [];
  },

  /** Without `teamMemberId` the request is about the caller themself. */
  createRequest: async (body: { type: RetentionRequestType; reason: string; teamMemberId?: string }): Promise<RetentionRequest> => {
    const response = await api.post('/hr-compliance/retention/requests', body);
    return response.data?.data;
  },

  approveRequest: async (id: string): Promise<RetentionRequest> => {
    const response = await api.post(`/hr-compliance/retention/requests/${id}/approve`);
    return response.data?.data;
  },

  rejectRequest: async (id: string, reason: string): Promise<RetentionRequest> => {
    const response = await api.post(`/hr-compliance/retention/requests/${id}/reject`, { reason });
    return response.data?.data;
  },

  downloadExport: (id: string) =>
    downloadAuthed(`${apiBase()}/hr-compliance/retention/requests/${id}/download`, 'team-member-data.json'),

  downloadMyData: () => downloadAuthed(`${apiBase()}/hr-compliance/my-data`, 'my-data.json'),

  getDueForAnonymisation: async (): Promise<DueForAnonymisation[]> => {
    const response = await api.get('/hr-compliance/retention/due');
    return response.data?.data ?? [];
  },

  processNow: async (): Promise<{ processed: number }> => {
    const response = await api.post('/hr-compliance/retention/process');
    return response.data?.data ?? { processed: 0 };
  },

  // ── Compliance reports ──────────────────────────────────────────────────
  getReport: async (kind: ReportKind, filters: ReportFilters = {}): Promise<ReportResult> => {
    const response = await api.get(`/compliance-reports/${kind}`, { params: clean({ ...filters, format: 'json' }) });
    return { generatedAt: response.data?.generatedAt, data: response.data?.data ?? [] };
  },

  downloadReport: (kind: ReportKind, format: Exclude<ReportFormat, 'json'>, filters: ReportFilters = {}) =>
    downloadAuthed(
      `${apiBase()}/compliance-reports/${kind}${queryString({ ...filters, format })}`,
      `${kind}-report.${format}`,
    ),

  getStatistics: async (): Promise<ReportStatistics['statistics']> => {
    const response = await api.get('/compliance-reports/statistics');
    return response.data?.statistics ?? { totalPolicies: 0, totalAcknowledgments: 0, totalAccessLogs: 0, totalTeamMembers: 0 };
  },
};

export default hrComplianceAPI;
