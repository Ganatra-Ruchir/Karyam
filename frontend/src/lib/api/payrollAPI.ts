import api from './client';
import { downloadAuthed } from '@/lib/downloadAuth';
import { formatINR } from '@/lib/format';
import { getErrorMessage } from '@/lib/errorHandler';

/**
 * Monthly payroll: runs, payslips and payroll settings. Every amount on the
 * wire is integer paise; convert at the UI edge with `paiseToRupees` /
 * `rupeesToPaise`.
 */

export type PayrollRunStatus = 'draft' | 'computed' | 'approved' | 'paid' | 'locked' | 'cancelled';
export type PayrollRunType = 'regular' | 'adjustment';

export interface UserRef { _id: string; name?: string; email?: string }

export interface PayrollTotals {
  grossPaise: number;
  deductionsPaise: number;
  netPaise: number;
  employerContributionsPaise: number;
}

export interface PayrollRunHistory {
  from?: PayrollRunStatus;
  to: PayrollRunStatus;
  by?: UserRef | string;
  at: string;
  reason?: string;
}

export interface PayrollRun {
  _id: string;
  year: number;
  month: number;
  type: PayrollRunType;
  parentRun?: string;
  reason?: string;
  status: PayrollRunStatus;
  memberCount: number;
  totals: PayrollTotals;
  warnings: string[];
  computing?: boolean;
  revision: number;
  createdBy?: UserRef | string;
  computedBy?: UserRef | string;
  computedAt?: string;
  approvedBy?: UserRef | string;
  approvedAt?: string;
  paidBy?: UserRef | string;
  paidAt?: string;
  paymentReference?: string;
  lockedBy?: UserRef | string;
  lockedAt?: string;
  history?: PayrollRunHistory[];
  createdAt: string;
}

export interface PayslipLine { code: string; label: string; amountPaise: number; ratePaise?: number }

export interface PayslipOverride {
  _id?: string;
  code: string;
  kind: 'earning' | 'deduction' | 'employer';
  label?: string;
  amountPaise: number;
  previousPaise?: number;
  reason: string;
  by?: UserRef | string;
  at: string;
}

export interface PayslipAdjustment {
  _id: string;
  kind: 'earning' | 'deduction';
  label: string;
  amountPaise: number;
  reason: string;
  by?: UserRef | string;
  at: string;
}

export interface Payslip {
  _id: string;
  run: string;
  runType: PayrollRunType;
  teamMember: string;
  year: number;
  month: number;
  member: {
    name: string;
    teamMemberId?: string;
    department?: string;
    position?: string;
    panMasked?: string;
    uanMasked?: string;
    bankAccountMasked?: string;
  };
  attendance: {
    calendarDays: number;
    workingDays: number;
    presentDays: number;
    paidLeaveDays: number;
    lopDays: number;
    payableDays: number;
    overtimeHours: number;
    isFinal: boolean;
    pendingDates: string[];
    source: 'attendance' | 'fallback' | 'manual';
  };
  payableDaysOverride?: { value: number; reason: string; by?: UserRef | string; at: string };
  earnings: PayslipLine[];
  deductions: PayslipLine[];
  employerContributions: PayslipLine[];
  overrides: PayslipOverride[];
  adjustments: PayslipAdjustment[];
  grossPaise: number;
  totalDeductionsPaise: number;
  netPaise: number;
  employerCostPaise: number;
  taxRegime?: 'old' | 'new';
  ptState?: string;
  tdsPaise: number;
  warnings: string[];
  releaseStatus: 'unreleased' | 'pending' | 'approved' | 'rejected' | 'sent';
}

export interface PtSlab {
  minPaise: number;
  maxPaise: number | null;
  monthlyPaise: number;
  februaryPaise?: number;
  gender?: 'male' | 'female';
}

export interface PtState { state: string; slabs: PtSlab[]; verified: boolean; note?: string }

export interface TaxSlab { uptoPaise: number | null; rate: number }

export interface TaxRegimeConfig {
  regime: 'old' | 'new';
  standardDeductionPaise: number;
  rebateLimitPaise: number;
  rebateMaxPaise: number;
  cessRate: number;
  slabs: TaxSlab[];
}

export interface PayrollSettings {
  pf: { enabled: boolean; employeeRate: number; employerRate: number; wageCeilingPaise: number; capAtCeiling: boolean };
  esi: { enabled: boolean; employeeRate: number; employerRate: number; wageCeilingPaise: number };
  overtime: { multiplier: number; basis: 'basic' | 'gross'; daysPerMonth: number; hoursPerDay: number };
  pt: { defaultState?: string; states: PtState[] };
  tds: { defaultRegime: 'old' | 'new'; verified: boolean; regimes: TaxRegimeConfig[] };
  settlement: { dayDivisor: number; gratuityMinYears: number; gratuityCeilingPaise: number };
  updatedAt?: string;
}

export interface Paginated<T> {
  data: T[];
  pagination: { page: number; limit: number; total: number; pages?: number };
}

export const OVERRIDE_CODES: Array<{ code: string; label: string }> = [
  { code: 'OVERTIME', label: 'Overtime' },
  { code: 'LOP', label: 'Loss of pay' },
  { code: 'PF_EE', label: 'Provident fund (team member)' },
  { code: 'ESI_EE', label: 'ESI (team member)' },
  { code: 'PT', label: 'Professional tax' },
  { code: 'TDS', label: 'Income tax (TDS)' },
  { code: 'INSURANCE', label: 'Insurance' },
  { code: 'OTHER_DEDUCTION', label: 'Other deductions' },
  { code: 'PF_ER', label: 'Provident fund (employer)' },
  { code: 'ESI_ER', label: 'ESI (employer)' },
];

export type ExportKind = 'register' | 'bank' | 'statutory';

const unwrap = <T>(response: { data: { data: T } }): T => response.data.data;

export const paiseToRupees = (paise: number | null | undefined): number => Math.round(paise ?? 0) / 100;
export const rupeesToPaise = (rupees: number | string): number => Math.round(Number(rupees) * 100);

/** "₹1,23,456.00" from integer paise. */
export const inr = (paise: number | null | undefined): string => formatINR(paise ?? 0, { fromPaise: true, decimals: 2 });

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthLabel = (month: number, year?: number): string =>
  `${MONTHS[month - 1] ?? month}${year ? ` ${year}` : ''}`;

export const payrollAPI = {
  getSettings: async (): Promise<PayrollSettings> => unwrap(await api.get('/payroll/settings')),
  updateSettings: async (settings: Partial<PayrollSettings>): Promise<PayrollSettings> =>
    unwrap(await api.put('/payroll/settings', settings)),

  listRuns: async (params: { year?: number; status?: string; page?: number; limit?: number } = {}): Promise<Paginated<PayrollRun>> =>
    (await api.get('/payroll/runs', { params })).data,
  createRun: async (data: { year: number; month: number; type?: PayrollRunType; parentRun?: string; reason?: string }): Promise<PayrollRun> =>
    unwrap(await api.post('/payroll/runs', data)),
  getRun: async (id: string): Promise<{ run: PayrollRun; payslips: Payslip[] }> => unwrap(await api.get(`/payroll/runs/${id}`)),
  compute: async (id: string): Promise<PayrollRun> => unwrap(await api.post(`/payroll/runs/${id}/compute`)),
  approve: async (id: string, revision: number): Promise<PayrollRun> =>
    unwrap(await api.post(`/payroll/runs/${id}/approve`, { revision })),
  pay: async (id: string, paymentReference: string): Promise<PayrollRun> =>
    unwrap(await api.post(`/payroll/runs/${id}/pay`, { paymentReference })),
  lock: async (id: string): Promise<PayrollRun> => unwrap(await api.post(`/payroll/runs/${id}/lock`)),
  cancel: async (id: string, reason: string): Promise<PayrollRun> =>
    unwrap(await api.post(`/payroll/runs/${id}/cancel`, { reason })),
  addMember: async (id: string, teamMemberId: string): Promise<Payslip> =>
    unwrap(await api.post(`/payroll/runs/${id}/members`, { teamMemberId })),

  getPayslip: async (id: string): Promise<Payslip> => unwrap(await api.get(`/payroll/payslips/${id}`)),
  setOverride: async (id: string, data: { code: string; amountPaise: number; reason: string }) =>
    unwrap<{ payslip: Payslip; run: PayrollRun }>(await api.put(`/payroll/payslips/${id}/overrides`, data)),
  removeOverride: async (id: string, code: string) =>
    unwrap<{ payslip: Payslip; run: PayrollRun }>(await api.delete(`/payroll/payslips/${id}/overrides/${encodeURIComponent(code)}`)),
  addAdjustment: async (id: string, data: { kind: 'earning' | 'deduction'; label: string; amountPaise: number; reason: string }) =>
    unwrap<{ payslip: Payslip; run: PayrollRun }>(await api.post(`/payroll/payslips/${id}/adjustments`, data)),
  removeAdjustment: async (id: string, adjustmentId: string) =>
    unwrap<{ payslip: Payslip; run: PayrollRun }>(await api.delete(`/payroll/payslips/${id}/adjustments/${adjustmentId}`)),
  setPayableDays: async (id: string, value: number | null, reason: string) =>
    unwrap<{ payslip: Payslip; run: PayrollRun }>(await api.put(`/payroll/payslips/${id}/payable-days`, { value, reason })),

  downloadPayslipPdf: (payslip: Pick<Payslip, '_id' | 'year' | 'month'>) =>
    downloadAuthed(
      `${process.env.NEXT_PUBLIC_API_URL}/api/payroll/payslips/${payslip._id}/pdf`,
      `payslip-${payslip.year}-${String(payslip.month).padStart(2, '0')}.pdf`,
    ),
  downloadExport: (run: Pick<PayrollRun, '_id' | 'year' | 'month'>, kind: ExportKind) =>
    downloadAuthed(
      `${process.env.NEXT_PUBLIC_API_URL}/api/payroll/runs/${run._id}/export/${kind}`,
      `payroll-${run.year}-${String(run.month).padStart(2, '0')}-${kind}.csv`,
    ),
};

/** The server's message for a failed request, else `fallback`. */
export const apiErrorMessage = (error: unknown, fallback: string): string => getErrorMessage(error, fallback);

export const apiErrorStatus = (error: unknown): number | undefined =>
  (error as { response?: { status?: number } } | undefined)?.response?.status;

export default payrollAPI;
