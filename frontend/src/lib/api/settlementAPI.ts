import api from './client';

/** Full and final settlement. Amounts are integer paise. */
export interface SettlementAmounts {
  outstandingSalaryPaise: number;
  leaveEncashmentPaise: number;
  gratuityPaise: number;
  bonusPaise: number;
  otherPaymentsPaise: number;
  noticeRecoveryPaise: number;
  deductionsPaise: number;
  totalPaise: number;
}

export interface SettlementBreakdown {
  monthlyBasicPaise?: number;
  monthlyGrossPaise?: number;
  daysWorkedInLastMonth?: number;
  daysInLastMonth?: number;
  salaryPaidByPayroll?: boolean;
  leave?: Array<{ leaveType: string; days: number; amountPaise: number }>;
  serviceYears?: number;
  serviceMonths?: number;
  gratuityYears?: number;
  noticeRequiredDays?: number;
  noticeServedDays?: number;
  noticeShortfallDays?: number;
  noticeRecoveryWaived?: boolean;
  dayDivisor?: number;
  warnings?: string[];
}

export interface MemberSummary {
  _id: string;
  firstName?: string;
  lastName?: string;
  teamMemberId?: string;
  department?: string;
  position?: string;
}

export type SettlementStatus = 'calculated' | 'approved' | 'rejected' | 'processed' | 'pending';
export type PaymentMode = 'bank_transfer' | 'cheque' | 'cash' | 'other';

export interface Settlement {
  _id: string;
  teamMember?: MemberSummary;
  separation: string;
  lastWorkingDate: string;
  amounts?: SettlementAmounts;
  breakdown?: SettlementBreakdown;
  totalAmount: number;
  notes?: string;
  status: SettlementStatus;
  createdBy?: { _id: string; name?: string };
  approvedBy?: { _id: string; name?: string };
  processedBy?: { _id: string; name?: string };
  rejectionReason?: string;
  paymentMode?: string;
  paymentReference?: string;
  processedDate?: string;
  createdAt: string;
}

export interface SettlementPreview {
  teamMember: string;
  separation: string;
  lastWorkingDate: string;
  amounts: SettlementAmounts;
  breakdown: SettlementBreakdown;
  warnings: string[];
}

export interface SettlementInput {
  separation: string;
  /** Rupees. */
  bonus?: number;
  otherPayments?: number;
  deductions?: number;
  waiveNoticeRecovery?: boolean;
  notes?: string;
}

export interface SeparationOption {
  _id: string;
  teamMember?: MemberSummary;
  lastWorkingDate: string;
  status: string;
  noticePeriod?: number;
}

export const settlementAPI = {
  list: async (params: { status?: string } = {}): Promise<Settlement[]> => {
    const res = await api.get('/settlements', { params });
    return Array.isArray(res.data) ? res.data : [];
  },
  preview: async (data: SettlementInput): Promise<SettlementPreview> => (await api.post('/settlements/preview', data)).data,
  create: async (data: SettlementInput): Promise<Settlement> => (await api.post('/settlements', data)).data,
  approve: async (id: string): Promise<Settlement> => (await api.put(`/settlements/${id}/status`, { status: 'approved' })).data,
  reject: async (id: string, reason: string): Promise<Settlement> =>
    (await api.put(`/settlements/${id}/status`, { status: 'rejected', reason })).data,
  markPaid: async (id: string, paymentMode: PaymentMode, paymentReference: string): Promise<Settlement> =>
    (await api.put(`/settlements/${id}/status`, { status: 'processed', paymentMode, paymentReference })).data,
  /** Separations a settlement can be made for. */
  settleableSeparations: async (): Promise<SeparationOption[]> => {
    const [approved, completed] = await Promise.all([
      api.get('/separations', { params: { status: 'approved' } }),
      api.get('/separations', { params: { status: 'completed' } }),
    ]);
    const all = [...(Array.isArray(approved.data) ? approved.data : []), ...(Array.isArray(completed.data) ? completed.data : [])];
    return all as SeparationOption[];
  },
};

export default settlementAPI;
