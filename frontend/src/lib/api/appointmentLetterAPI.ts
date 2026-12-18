import api from './client';
import { downloadAuthed } from '../downloadAuth';

export type AppointmentLetterStatus = 'draft' | 'issued' | 'accepted' | 'revoked';
export type EmploymentType = 'full_time' | 'part_time' | 'contract' | 'intern';

export const EMPLOYMENT_TYPE_LABELS: Record<EmploymentType, string> = {
  full_time: 'Full-time',
  part_time: 'Part-time',
  contract: 'Contract',
  intern: 'Internship',
};

export const LETTER_STATUS_LABELS: Record<AppointmentLetterStatus, string> = {
  draft: 'Draft',
  issued: 'Issued',
  accepted: 'Accepted',
  revoked: 'Revoked',
};

export interface CtcComponent {
  label: string;
  annualPaise: number;
}

interface PersonRef {
  _id: string;
  firstName?: string;
  lastName?: string;
  teamMemberId?: string;
  position?: string;
  department?: string;
  status?: string;
  userId?: string;
}

interface UserRef {
  _id: string;
  name?: string;
}

export interface AppointmentLetter {
  _id: string;
  letterNumber?: string;
  teamMember?: PersonRef | null;
  candidateName?: string;
  fatherName?: string;
  candidateAddress?: string;
  designation: string;
  department: string;
  employmentType?: EmploymentType;
  joiningDate: string;
  workLocation?: string;
  reportingManager?: PersonRef | null;
  reportingManagerName?: string;
  /** Present only for letters staff and for the member themself. */
  ctcAnnualPaise?: number;
  ctcBreakup?: CtcComponent[];
  probationMonths?: number;
  noticePeriodDays?: number;
  workingHours?: string;
  identifiers?: { pan?: string; aadhaarLast4?: string; uan?: string };
  terms?: string;
  signatoryName?: string;
  signatoryDesignation?: string;
  letterDate: string;
  status: AppointmentLetterStatus;
  issuedAt?: string;
  issuedBy?: UserRef | null;
  acceptedAt?: string;
  revokedAt?: string;
  revokedBy?: UserRef | null;
  revocationReason?: string;
  generatedBy?: UserRef | null;
  createdAt: string;
  updatedAt: string;
  /** Written by the previous generator; read-only. */
  isLegacy?: boolean;
  legacySalaryRupees?: number;
  legacyProbationPeriod?: string;
}

/** What the create and edit forms send. Amounts are integer paise. */
export interface AppointmentLetterInput {
  teamMember?: string;
  candidateName?: string;
  fatherName?: string;
  candidateAddress?: string;
  designation?: string;
  department?: string;
  employmentType?: EmploymentType;
  joiningDate?: string;
  workLocation?: string;
  reportingManager?: string | null;
  ctcAnnualPaise?: number | null;
  ctcBreakup?: CtcComponent[];
  probationMonths?: number | null;
  noticePeriodDays?: number | null;
  workingHours?: string;
  identifiers?: { pan?: string; aadhaarLast4?: string; uan?: string };
  terms?: string;
  signatoryName?: string;
  signatoryDesignation?: string;
}

export interface LetterPage {
  data: AppointmentLetter[];
  pagination: { page: number; limit: number; total: number; pages: number; hasNext: boolean; hasPrev: boolean };
}

const unwrap = (body: { data?: AppointmentLetter } | AppointmentLetter): AppointmentLetter =>
  ('data' in body && body.data ? body.data : body) as AppointmentLetter;

export const appointmentLetterAPI = {
  list: async (params: { page?: number; limit?: number; status?: string; search?: string } = {}): Promise<LetterPage> => {
    const query: Record<string, string | number> = { page: params.page ?? 1, limit: params.limit ?? 20 };
    if (params.status) query.status = params.status;
    if (params.search) query.search = params.search;
    const { data } = await api.get('/appointment-letters', { params: query });
    return {
      data: data?.data ?? [],
      pagination: data?.pagination ?? { page: 1, limit: 20, total: 0, pages: 0, hasNext: false, hasPrev: false },
    };
  },

  mine: async (): Promise<AppointmentLetter[]> => {
    const { data } = await api.get('/appointment-letters/mine');
    return data?.data ?? [];
  },

  get: async (id: string): Promise<AppointmentLetter> => unwrap((await api.get(`/appointment-letters/${id}`)).data),

  create: async (input: AppointmentLetterInput): Promise<AppointmentLetter> =>
    unwrap((await api.post('/appointment-letters', input)).data),

  update: async (id: string, input: AppointmentLetterInput): Promise<AppointmentLetter> =>
    unwrap((await api.put(`/appointment-letters/${id}`, input)).data),

  issue: async (id: string): Promise<AppointmentLetter> =>
    unwrap((await api.post(`/appointment-letters/${id}/issue`)).data),

  accept: async (id: string): Promise<AppointmentLetter> =>
    unwrap((await api.post(`/appointment-letters/${id}/accept`)).data),

  revoke: async (id: string, reason: string): Promise<AppointmentLetter> =>
    unwrap((await api.post(`/appointment-letters/${id}/revoke`, { reason })).data),

  remove: async (id: string): Promise<void> => {
    await api.delete(`/appointment-letters/${id}`);
  },

  downloadPdf: (letter: Pick<AppointmentLetter, '_id' | 'letterNumber'>): Promise<void> =>
    downloadAuthed(
      `${process.env.NEXT_PUBLIC_API_URL}/api/appointment-letters/${letter._id}/pdf`,
      `appointment-letter-${letter.letterNumber ?? letter._id}.pdf`,
    ),
};

/** ₹ with Indian digit grouping, from paise. */
export const formatPaise = (paise?: number | null): string =>
  typeof paise === 'number'
    ? `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : '—';

/** Rupees typed in a form (may include commas) as integer paise; null when blank, NaN when invalid. */
export const rupeesToPaise = (value: string): number | null => {
  const clean = value.replace(/[,\s₹]/g, '');
  if (!clean) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return Number.NaN;
  return Math.round(Number(clean) * 100);
};

export const paiseToRupeesInput = (paise?: number | null): string =>
  typeof paise === 'number' ? String(paise / 100) : '';

export const letterSubjectName = (letter: Pick<AppointmentLetter, 'candidateName' | 'teamMember'>): string =>
  letter.candidateName
  || `${letter.teamMember?.firstName ?? ''} ${letter.teamMember?.lastName ?? ''}`.trim()
  || 'Team Member';

export const formatDay = (value?: string | null): string =>
  value ? new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

export default appointmentLetterAPI;
