import api from './client';
import { normalizePage, type Page } from './pagination';

/**
 * Release of payslips and other financial documents to team members.
 *
 * Approval is sequential — manager, then admin, then finance/HR — each stage
 * by a different person, and a rejection ends the request. A payslip becomes
 * visible to its member once its release is approved; sending notifies them.
 */

export type FinancialDocumentType = 'payslip' | 'payslip_batch' | 'salary_receipt' | 'financial_document';

export type FinancialReleaseStage = 'manager' | 'admin' | 'finance_hr';

export interface FinancialReleaseApproval {
  stage: FinancialReleaseStage;
  status: 'pending' | 'approved' | 'rejected';
  approver?: { _id: string; name?: string } | string;
  actedAt?: string;
  reason?: string;
}

export interface FinancialDocumentRelease {
  _id: string;
  documentType: FinancialDocumentType;
  documentLabel?: string;
  teamMember?: { _id: string; firstName?: string; lastName?: string; teamMemberId?: string };
  payrollRun?: { _id: string; year: number; month: number; type?: string; memberCount?: number };
  payslip?: { _id: string; year: number; month: number; runType?: string };
  requestedBy?: { _id: string; name?: string; email?: string };
  reason: string;
  approvalChain: FinancialReleaseApproval[];
  status: 'pending' | 'approved' | 'rejected' | 'sent';
  rejectionReason?: string;
  sentAt?: string;
  createdAt: string;
  /** The stage due next, for the caller. */
  dueStage: FinancialReleaseStage | null;
  canAct: boolean;
  canSend: boolean;
}

export interface CreateFinancialReleaseData {
  documentType: FinancialDocumentType;
  teamMember?: string;
  payslip?: string;
  payrollRun?: string;
  documentLabel?: string;
  /** Mandatory, at least 10 characters. */
  reason: string;
}

export interface ReleasableRun {
  _id: string;
  year: number;
  month: number;
  type: 'regular' | 'adjustment';
  status: string;
  memberCount: number;
  payslips: Array<{ _id: string; teamMember: string; name?: string; teamMemberId?: string; releaseStatus: string }>;
}

export const financialDocumentReleaseAPI = {
  getAll: async (params: {
    status?: string;
    teamMember?: string;
    documentType?: string;
    page?: number;
    limit?: number;
  } = {}): Promise<Page<FinancialDocumentRelease>> => {
    const response = await api.get('/financial-document-releases', { params });
    return normalizePage<FinancialDocumentRelease>(response.data, { page: params.page, limit: params.limit });
  },

  releasableRuns: async (): Promise<ReleasableRun[]> => {
    const response = await api.get('/financial-document-releases/releasable-runs');
    return Array.isArray(response.data?.data) ? response.data.data : [];
  },

  create: async (data: CreateFinancialReleaseData) => {
    const response = await api.post('/financial-document-releases', data);
    return response.data?.data;
  },

  /** The server acts on the stage that is due; `reason` is mandatory when rejecting. */
  action: async (id: string, data: { decision: 'approved' | 'rejected'; reason?: string }) => {
    const response = await api.patch(`/financial-document-releases/${id}/action`, data);
    return response.data?.data;
  },

  markSent: async (id: string) => {
    const response = await api.patch(`/financial-document-releases/${id}/send`);
    return response.data?.data;
  },
};

export default financialDocumentReleaseAPI;
