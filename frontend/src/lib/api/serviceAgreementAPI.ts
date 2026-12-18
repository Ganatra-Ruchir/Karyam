import api from '@/lib/api';
import { downloadBlob } from '@/lib/csvExport';

export type AgreementStatus = 'draft' | 'active' | 'expired' | 'terminated';
export type RenewalStatus = 'not_due' | 'due' | 'renewed' | 'not_renewing';

export const AGREEMENT_STATUSES: { value: AgreementStatus; label: string }[] = [
  { value: 'draft', label: 'Draft' },
  { value: 'active', label: 'Active' },
  { value: 'expired', label: 'Expired' },
  { value: 'terminated', label: 'Terminated' },
];

export const RENEWAL_STATUSES: { value: RenewalStatus; label: string }[] = [
  { value: 'not_due', label: 'Not due' },
  { value: 'due', label: 'Due' },
  { value: 'renewed', label: 'Renewed' },
  { value: 'not_renewing', label: 'Not renewing' },
];

export interface ServiceAgreementData {
  agreementDay: string;
  agreementMonth: string;
  agreementYear: string;
  teamMember?: string;
  teamMemberName: string;
  parentName: string;
  teamMemberAge: string;
  teamMemberAddress: string;
  designation: string;
  salary: number;
  agreementDate: string;
  startDate?: string;
  endDate?: string;
  status?: AgreementStatus;
  renewalStatus?: RenewalStatus;
}

export interface ServiceAgreement extends ServiceAgreementData {
  _id: string;
  status: AgreementStatus;
  renewalStatus: RenewalStatus;
  /** A signed copy uploaded against the record, if one has been. */
  file?: { name: string; path: string; uploadedAt: string };
  generatedBy: { _id: string; name: string; email: string };
  createdAt: string;
  updatedAt: string;
}

export interface ServiceAgreementFilters {
  status?: AgreementStatus;
  renewalStatus?: RenewalStatus;
  teamMember?: string;
  expiringWithinDays?: number;
}

/** An active team member with what an agreement is drafted from. */
export interface AgreementTeamMemberOption {
  _id: string;
  name: string;
  teamMemberId?: string;
  position?: string;
  address?: string;
  dateOfBirth?: string;
}

/** A failed blob request carries its JSON error inside the Blob; surface its message. */
const rethrowBlobError = async (error: unknown): Promise<never> => {
  const data = (error as { response?: { data?: unknown } })?.response?.data;
  if (data instanceof Blob && data.type.includes('json')) {
    let message: string | undefined;
    try {
      message = JSON.parse(await data.text())?.message;
    } catch {
      message = undefined;
    }
    if (message) throw new Error(message);
  }
  throw error;
};

export const serviceAgreementAPI = {
  getAll: async (filters: ServiceAgreementFilters = {}): Promise<ServiceAgreement[]> => {
    const res = await api.get('/service-agreements', { params: filters });
    return res.data.data;
  },
  getById: async (id: string): Promise<ServiceAgreement> => {
    const res = await api.get(`/service-agreements/${id}`);
    return res.data.data;
  },
  teamMemberOptions: async (): Promise<AgreementTeamMemberOption[]> => {
    const res = await api.get('/service-agreements/team-member-options');
    return res.data.data;
  },
  create: async (data: ServiceAgreementData): Promise<ServiceAgreement> => {
    const res = await api.post('/service-agreements', data);
    return res.data.data;
  },
  update: async (id: string, data: Partial<ServiceAgreementData>): Promise<ServiceAgreement> => {
    const res = await api.put(`/service-agreements/${id}`, data);
    return res.data.data;
  },
  delete: async (id: string): Promise<void> => {
    await api.delete(`/service-agreements/${id}`);
  },

  /** Attach the signed copy. Distinct from the DOCX generated from the fields. */
  uploadFile: async (id: string, file: File): Promise<ServiceAgreement> => {
    const body = new FormData();
    // The field name the upload middleware routes into public/uploads/documents.
    body.append('documents', file);
    const res = await api.post(`/service-agreements/${id}/file`, body);
    return res.data.data;
  },

  downloadFile: async (id: string, fileName: string): Promise<void> => {
    try {
      const res = await api.get(`/service-agreements/${id}/file`, { responseType: 'blob' });
      downloadBlob(res.data as Blob, fileName);
    } catch (error) {
      await rethrowBlobError(error);
    }
  },

  downloadDOCX: async (id: string, teamMemberName: string): Promise<void> => {
    try {
      const res = await api.get(`/service-agreements/${id}/download`, { responseType: 'blob' });
      const blob = new Blob([res.data], {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });
      downloadBlob(blob, `Service_Agreement_${teamMemberName.trim().replace(/\s+/g, '_') || 'Team_Member'}.docx`);
    } catch (error) {
      await rethrowBlobError(error);
    }
  },
};
