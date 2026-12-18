// path: frontend/src/lib/api/lifecycleAPI.ts
import api from './client';

/**
 * The employment lifecycle: probation, promotion, transfer, separation and exit
 * interview. Lists come back as `{ success, data: [] }`, single records as
 * `{ success, data }`. Salary figures are absent for viewers without
 * view_salaries; decider fields (requestedBy, approvedBy, …) are the acting
 * login, populated as `{ name, email }`.
 */

export interface PersonRef {
  _id: string;
  name?: string;
  email?: string;
}

export interface MemberRef {
  _id: string;
  firstName: string;
  lastName: string;
  teamMemberId?: string;
  position?: string;
  department?: string;
  status?: string;
}

/** A ref the server may or may not have populated. */
export type Ref<T> = T | string | null | undefined;

export type ProbationStatus = 'ongoing' | 'extended' | 'confirmed' | 'terminated';
export interface Probation {
  _id: string;
  teamMember: Ref<MemberRef>;
  startDate: string;
  endDate: string;
  duration: number;
  status: ProbationStatus;
  reviewDate?: string;
  reviewedBy?: Ref<PersonRef>;
  reviewComments?: string;
  extensionReason?: string;
  extensions?: Array<{ previousEndDate: string; newEndDate: string; reason: string; extendedBy?: string; extendedAt: string }>;
  performanceRating?: number;
  separation?: string;
  createdAt?: string;
}

export type PromotionStatus = 'pending' | 'approved' | 'applied' | 'rejected' | 'cancelled';
export interface Promotion {
  _id: string;
  teamMember: Ref<MemberRef>;
  fromPosition: string;
  toPosition: string;
  fromDepartment?: string;
  toDepartment?: string;
  toDepartmentId?: string;
  previousSalary?: number;
  newSalary?: number;
  effectiveDate: string;
  reason?: string;
  performanceRating?: number;
  status: PromotionStatus;
  requestedBy?: Ref<PersonRef>;
  approvedBy?: Ref<PersonRef>;
  decidedAt?: string;
  rejectionReason?: string;
  appliedAt?: string;
  createdAt?: string;
}

export type TransferStatus = 'pending' | 'approved' | 'completed' | 'rejected' | 'cancelled';
export interface Transfer {
  _id: string;
  teamMember: Ref<MemberRef>;
  fromDepartment?: string;
  toDepartment?: string;
  fromLocation?: string;
  toLocation?: string;
  effectiveDate: string;
  reason: string;
  status: TransferStatus;
  requestedBy?: Ref<PersonRef>;
  approvedBy?: Ref<PersonRef>;
  decidedAt?: string;
  rejectionReason?: string;
  salaryChange?: number;
  completedAt?: string;
  createdAt?: string;
}

export const SEPARATION_TYPES = [
  { value: 'resignation', label: 'Resignation' },
  { value: 'termination', label: 'Termination' },
  { value: 'probation_termination', label: 'Probation not confirmed' },
  { value: 'contract_end', label: 'End of contract' },
  { value: 'retirement', label: 'Retirement' },
  { value: 'absconding', label: 'Absconding' },
] as const;
export type SeparationType = (typeof SEPARATION_TYPES)[number]['value'];

export const CLEARANCE_ITEMS = [
  { key: 'it', label: 'IT (laptop, accounts, access cards)' },
  { key: 'hr', label: 'HR (documents, exit formalities)' },
  { key: 'finance', label: 'Finance (advances, dues)' },
  { key: 'admin', label: 'Admin (assets, ID card, keys)' },
] as const;
export type ClearanceKey = (typeof CLEARANCE_ITEMS)[number]['key'];

export type SeparationStatus = 'submitted' | 'approved' | 'rejected' | 'withdrawn' | 'completed';
export interface Separation {
  _id: string;
  teamMember: Ref<MemberRef>;
  type: SeparationType;
  submittedDate: string;
  lastWorkingDate: string;
  noticePeriod: number;
  reason: string;
  status: SeparationStatus;
  requestedBy?: Ref<PersonRef>;
  approvedBy?: Ref<PersonRef>;
  approvedAt?: string;
  rejectionReason?: string;
  withdrawnBy?: Ref<PersonRef>;
  withdrawalReason?: string;
  exitInterviewScheduled?: string;
  exitInterviewCompleted?: boolean;
  clearanceStatus: Record<ClearanceKey, boolean>;
  clearanceLog?: Array<{ key: ClearanceKey; cleared: boolean; by?: Ref<PersonRef>; at: string; note?: string }>;
  accessEndedAt?: string;
  completedAt?: string;
}

export interface ExitInterview {
  _id: string;
  teamMember: Ref<MemberRef>;
  separation: string;
  interviewDate: string;
  conductedBy?: Ref<PersonRef>;
  reasonForLeaving: string;
  workEnvironmentRating: number;
  managementRating: number;
  careerGrowthRating: number;
  workLifeBalanceRating: number;
  wouldRecommend: boolean;
  feedback?: string;
  suggestions?: string;
}

/** Null for a record type the caller may not see. */
export interface MemberLifecycle {
  probations: Probation[] | null;
  promotions: Promotion[] | null;
  transfers: Transfer[] | null;
  separations: Separation[] | null;
  exitInterviews: ExitInterview[] | null;
}

export interface ListFilter {
  teamMember?: string;
  status?: string;
}

const list = async <T,>(url: string, params?: Record<string, unknown>): Promise<T[]> => {
  const response = await api.get(url, { params });
  return Array.isArray(response.data?.data) ? response.data.data : [];
};
const one = <T,>(promise: Promise<{ data: { data: T } }>): Promise<T> => promise.then((r) => r.data.data);

const clean = (params?: object): Record<string, unknown> | undefined => {
  if (!params) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') out[k] = v;
  return out;
};

export const lifecycleAPI = {
  getMemberLifecycle: (teamMemberId: string) =>
    one<MemberLifecycle>(api.get(`/lifecycle/team-member/${teamMemberId}`)),

  probations: {
    list: (filter?: ListFilter) => list<Probation>('/probations', clean(filter)),
    create: (body: { teamMember: string; durationMonths: number; startDate?: string }) =>
      one<Probation>(api.post('/probations', clean(body))),
    confirm: (id: string, body: { reviewComments: string; performanceRating?: number }) =>
      one<Probation>(api.post(`/probations/${id}/confirm`, clean(body))),
    extend: (id: string, body: { newEndDate: string; extensionReason: string }) =>
      one<Probation>(api.post(`/probations/${id}/extend`, body)),
    terminate: (id: string, body: { reason: string; lastWorkingDate?: string }) =>
      one<Probation>(api.post(`/probations/${id}/terminate`, clean(body))),
  },

  promotions: {
    list: (filter?: ListFilter) => list<Promotion>('/promotions', clean(filter)),
    create: (body: {
      teamMember: string;
      toPosition: string;
      toDepartmentId?: string;
      newSalary?: number;
      effectiveDate: string;
      reason: string;
      performanceRating?: number;
    }) => one<Promotion>(api.post('/promotions', clean(body))),
    approve: (id: string) => one<Promotion>(api.post(`/promotions/${id}/approve`)),
    reject: (id: string, reason: string) => one<Promotion>(api.post(`/promotions/${id}/reject`, { reason })),
    cancel: (id: string) => one<Promotion>(api.post(`/promotions/${id}/cancel`)),
  },

  transfers: {
    list: (filter?: ListFilter) => list<Transfer>('/transfers', clean(filter)),
    create: (body: {
      teamMember: string;
      toDepartmentId?: string;
      toLocationId?: string;
      effectiveDate: string;
      reason: string;
      salaryChange?: number;
    }) => one<Transfer>(api.post('/transfers', clean(body))),
    approve: (id: string) => one<Transfer>(api.post(`/transfers/${id}/approve`)),
    reject: (id: string, reason: string) => one<Transfer>(api.post(`/transfers/${id}/reject`, { reason })),
    complete: (id: string) => one<Transfer>(api.post(`/transfers/${id}/complete`)),
    cancel: (id: string) => one<Transfer>(api.post(`/transfers/${id}/cancel`)),
  },

  separations: {
    list: (filter?: ListFilter) => list<Separation>('/separations', clean(filter)),
    mine: () => list<Separation>('/separations/mine'),
    create: (body: {
      teamMember: string;
      type: SeparationType;
      reason: string;
      lastWorkingDate?: string;
      noticePeriod?: number;
    }) => one<Separation>(api.post('/separations', clean(body))),
    resign: (body: { reason: string; lastWorkingDate?: string }) =>
      one<Separation>(api.post('/separations/me', clean(body))),
    approve: (id: string, body: { lastWorkingDate?: string } = {}) =>
      one<Separation>(api.post(`/separations/${id}/approve`, clean(body) ?? {})),
    reject: (id: string, reason: string) => one<Separation>(api.post(`/separations/${id}/reject`, { reason })),
    withdraw: (id: string, reason: string) => one<Separation>(api.post(`/separations/${id}/withdraw`, { reason })),
    setClearance: (id: string, body: { key: ClearanceKey; cleared: boolean; note?: string }) =>
      one<Separation>(api.put(`/separations/${id}/clearance`, clean(body))),
    complete: (id: string) => one<Separation>(api.post(`/separations/${id}/complete`)),
  },

  exitInterviews: {
    list: (filter?: { separation?: string; teamMember?: string }) =>
      list<ExitInterview>('/exit-interviews', clean(filter)),
    create: (body: {
      separation: string;
      interviewDate: string;
      reasonForLeaving: string;
      workEnvironmentRating: number;
      managementRating: number;
      careerGrowthRating: number;
      workLifeBalanceRating: number;
      wouldRecommend: boolean;
      feedback?: string;
      suggestions?: string;
    }) => one<ExitInterview>(api.post('/exit-interviews', clean(body))),
  },
};

export default lifecycleAPI;
