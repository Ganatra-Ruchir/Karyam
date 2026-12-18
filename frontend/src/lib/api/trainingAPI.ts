import api from './client';

/**
 * Training & Development.
 *
 * Programmes are scheduled forward: the server rejects a start date in the past,
 * an end before the start, and enrolment onto a programme that has ended, is
 * cancelled, or is full. The client mirrors those rules where it can (a `min` on
 * the date inputs) but the server is the boundary that actually holds.
 *
 * The outcome of an enrolment (score, attendance, pass or fail) and its
 * certificate are recorded by the trainer or HR through `recordOutcome` and
 * `issueCertificate`; nobody records their own.
 */

export type ProgramStatus = 'scheduled' | 'ongoing' | 'completed' | 'cancelled';
export type EnrollmentStatus = 'enrolled' | 'in-progress' | 'completed' | 'dropped' | 'failed';

export interface TrainingProgram {
  _id: string;
  title: string;
  description: string;
  category: string;
  duration: number;
  level: 'beginner' | 'intermediate' | 'advanced';
  instructor: string;
  maxParticipants?: number;
  skills: string[];
  startDate: string;
  endDate: string;
  status: ProgramStatus;
  location: string;
  mode: 'online' | 'offline' | 'hybrid';
  cost: number;
  /** Minimum score (0-100) to pass. Absent: the programme has no assessment. */
  passMark?: number;
  /** Minimum attendance (0-100 %) to pass, when attendance is tracked. */
  minAttendancePercent?: number;
  cancellationReason?: string;
  cancelledAt?: string;
  /** Present on the detail endpoint only. */
  enrolledCount?: number;
}

export interface EnrollmentMember {
  _id: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  department?: string;
}

export interface EnrollmentProgram {
  _id: string;
  title?: string;
  category?: string;
  startDate?: string;
  endDate?: string;
  passMark?: number;
  minAttendancePercent?: number;
  status?: ProgramStatus;
}

export interface Enrollment {
  _id: string;
  teamMember: EnrollmentMember | string | null;
  program: EnrollmentProgram | string | null;
  enrollmentDate: string;
  completionDate?: string;
  status: EnrollmentStatus;
  progress: number;
  score?: number;
  attendancePercent?: number;
  feedback?: string;
  certificateIssued: boolean;
  certificateIssuedAt?: string;
  dropReason?: string;
  participantType?: ParticipantType;
  /** True when the member signed themselves up rather than being assigned. */
  selfEnrolled?: boolean;
}

export interface Certification {
  _id: string;
  teamMember: EnrollmentMember | null;
  name: string;
  issuingOrganization: string;
  issueDate: string;
  expiryDate?: string;
  credentialId?: string;
  verificationUrl?: string;
  skills: string[];
  status: 'active' | 'expired' | 'revoked';
}

export interface SkillRow {
  skill: string;
  level: number;
}

export interface RequiredSkillRow extends SkillRow {
  priority: 'high' | 'medium' | 'low';
}

export interface SkillGap {
  _id: string;
  teamMember: (EnrollmentMember & { position?: string }) | null;
  department?: string;
  position?: string;
  status: 'identified' | 'in-progress' | 'closed';
  requiredSkills: RequiredSkillRow[];
  currentSkills: SkillRow[];
  gaps: Array<{ skill: string; requiredLevel?: number; currentLevel?: number; gap: number; priority?: string }>;
  assessmentDate?: string;
}

export interface TrainingStats {
  totalPrograms: number;
  activePrograms: number;
  totalEnrollments: number;
  completedEnrollments?: number;
  completionRate: number;
  activeCertifications: number;
  openSkillGaps: number;
}

export const EMPTY_TRAINING_STATS: TrainingStats = {
  totalPrograms: 0,
  activePrograms: 0,
  totalEnrollments: 0,
  completionRate: 0,
  activeCertifications: 0,
  openSkillGaps: 0,
};

export interface ProgramInput {
  title: string;
  description: string;
  category: string;
  duration: number;
  level: TrainingProgram['level'];
  instructor: string;
  /** Omit for no cap. */
  maxParticipants?: number;
  skills: string[];
  startDate: string;
  endDate: string;
  location: string;
  mode: TrainingProgram['mode'];
  cost: number;
  /** `null` clears it (no assessment / attendance not tracked). */
  passMark?: number | null;
  minAttendancePercent?: number | null;
}

export interface OutcomeInput {
  score?: number;
  attendancePercent?: number;
  feedback?: string;
  /** Defaults to true on the server: a passing result is certified at once. */
  issueCertificate?: boolean;
}

export type ParticipantType = 'employee' | 'trainee' | 'intern' | 'beneficiary';

export const PARTICIPANT_TYPES: { value: ParticipantType; label: string }[] = [
  { value: 'employee', label: 'Team member' },
  { value: 'trainee', label: 'Trainee' },
  { value: 'intern', label: 'Intern' },
  { value: 'beneficiary', label: 'Beneficiary' },
];

/** Enrolments that are still running and can take an outcome. */
export const OPEN_ENROLLMENT_STATUSES: EnrollmentStatus[] = ['enrolled', 'in-progress'];

const asList = <T,>(data: unknown): T[] =>
  (Array.isArray(data) ? data : (data as { data?: T[] } | undefined)?.data ?? []) as T[];

export const trainingAPI = {
  getPrograms: async (params: Record<string, string> = {}) => {
    const response = await api.get('/training/programs', { params });
    return asList<TrainingProgram>(response.data);
  },

  getProgram: async (id: string) => {
    const response = await api.get(`/training/programs/${id}`);
    return response.data as TrainingProgram;
  },

  createProgram: async (data: ProgramInput) => {
    const response = await api.post('/training/programs', data);
    return response.data as TrainingProgram;
  },

  updateProgram: async (id: string, data: Partial<ProgramInput>) => {
    const response = await api.put(`/training/programs/${id}`, data);
    return response.data as TrainingProgram;
  },

  /** Cancels the programme; open enrolments are ended with the reason and told. */
  cancelProgram: async (id: string, reason: string) => {
    const response = await api.post(`/training/programs/${id}/cancel`, { reason });
    return response.data as TrainingProgram;
  },

  /**
   * Only a programme nobody was ever enrolled on can be deleted. Otherwise the
   * server answers 409 with `code: 'HAS_ENROLLMENTS'` and it should be cancelled.
   */
  deleteProgram: async (id: string) => {
    const response = await api.delete(`/training/programs/${id}`);
    return response.data;
  },

  getEnrollments: async (params: Record<string, string> = {}) => {
    const response = await api.get('/training/enrollments', { params });
    return asList<Enrollment>(response.data);
  },

  /** Assign someone else. Requires `enroll_training` unless it is your own record. */
  enroll: async (teamMember: string, program: string) => {
    const response = await api.post('/training/enrollments', { teamMember, program });
    return response.data as Enrollment;
  },

  /**
   * Put several people on one programme at once. Requires `enroll_training`.
   * Reports partial success: `skipped` names anyone who could not be added. A
   * 409 with nobody added still carries `skipped`, so it is returned, not thrown.
   */
  addParticipants: async (program: string, teamMembers: string[], participantType?: ParticipantType) => {
    const response = await api.post(
      '/training/enrollments/bulk',
      { program, teamMembers, participantType },
      { validateStatus: (status) => (status >= 200 && status < 300) || status === 409 },
    );
    const data = response.data ?? {};
    if (response.status === 409 && !Array.isArray(data.skipped)) {
      throw Object.assign(new Error(data.message || 'Nobody was added'), { response });
    }
    return {
      added: (data.added ?? []) as Enrollment[],
      skipped: (data.skipped ?? []) as { teamMember: string; message: string }[],
    };
  },

  /** Sign yourself up. Needs no permission beyond being signed in. */
  enrollSelf: async (program: string) => {
    const response = await api.post('/training/enrollments/me', { program });
    return response.data as Enrollment;
  },

  /** Progress on an open enrolment. The outcome goes through `recordOutcome`. */
  updateProgress: async (id: string, data: { progress?: number; status?: 'enrolled' | 'in-progress'; feedback?: string }) => {
    const response = await api.put(`/training/enrollments/${id}`, data);
    return response.data as Enrollment;
  },

  /** Score and attendance against the pass criteria: completes or fails the enrolment. */
  recordOutcome: async (id: string, data: OutcomeInput) => {
    const response = await api.post(`/training/enrollments/${id}/complete`, data);
    return response.data as Enrollment;
  },

  issueCertificate: async (id: string) => {
    const response = await api.post(`/training/enrollments/${id}/issue-certificate`);
    return response.data as Enrollment;
  },

  /** Withdraw. Your own is always yours to drop; someone else's needs the assign right. */
  withdraw: async (id: string) => {
    const response = await api.delete(`/training/enrollments/${id}`);
    return response.data;
  },

  getCertifications: async () => {
    const response = await api.get('/training/certifications');
    return asList<Certification>(response.data);
  },

  createCertification: async (data: Record<string, unknown>) => {
    const response = await api.post('/training/certifications', data);
    return response.data as Certification;
  },

  updateCertification: async (id: string, data: Record<string, unknown>) => {
    const response = await api.put(`/training/certifications/${id}`, data);
    return response.data as Certification;
  },

  deleteCertification: async (id: string) => {
    const response = await api.delete(`/training/certifications/${id}`);
    return response.data;
  },

  getSkillGaps: async () => {
    const response = await api.get('/training/skill-gaps');
    return asList<SkillGap>(response.data);
  },

  createSkillGap: async (data: {
    teamMember: string;
    department?: string;
    position?: string;
    requiredSkills: RequiredSkillRow[];
    currentSkills: SkillRow[];
  }) => {
    const response = await api.post('/training/skill-gaps', data);
    return response.data as SkillGap;
  },

  deleteSkillGap: async (id: string) => {
    const response = await api.delete(`/training/skill-gaps/${id}`);
    return response.data;
  },

  getStats: async (): Promise<TrainingStats> => {
    const response = await api.get('/training/stats');
    return { ...EMPTY_TRAINING_STATS, ...(response.data?.data ?? response.data ?? {}) };
  },

  /**
   * The completion certificate as a PDF.
   *
   * Fetched as a blob rather than linked: the endpoint is authenticated, and a
   * plain link sends no bearer token. The server names the file after the person
   * and the programme; that name is read back so the download is not called
   * after an enrolment id.
   */
  downloadCertificate: async (enrollmentId: string): Promise<{ blob: Blob; filename: string }> => {
    const response = await api.get(`/training/enrollments/${enrollmentId}/certificate`, {
      responseType: 'blob',
    });
    const disposition = String(response.headers?.['content-disposition'] ?? '');
    const match = disposition.match(/filename="?([^"]+)"?/);
    return { blob: response.data as Blob, filename: match?.[1] || 'certificate.pdf' };
  },

  /** The category menu a programme can be filed under, as the server files them. */
  getCategories: async (): Promise<Array<{ key: string; label: string }>> => {
    const response = await api.get('/training/categories');
    return response.data?.data ?? [];
  },
};

/** Today as YYYY-MM-DD, for the `min` on a date input. */
export const todayInputValue = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

/** A stored calendar day (UTC midnight) as people in India read it. */
export const formatTrainingDay = (value?: string | null): string =>
  value
    ? new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    : '';

/** "Pass mark 60% · attendance 75%", or a note that there is no bar. */
export const passCriteriaText = (p?: { passMark?: number; minAttendancePercent?: number } | null): string => {
  const parts: string[] = [];
  if (typeof p?.passMark === 'number') parts.push(`pass mark ${p.passMark}%`);
  if (typeof p?.minAttendancePercent === 'number' && p.minAttendancePercent > 0) {
    parts.push(`attendance ${p.minAttendancePercent}%`);
  }
  return parts.length ? `Needs ${parts.join(' and ')}` : 'No assessment: completing it is enough';
};

export default trainingAPI;
