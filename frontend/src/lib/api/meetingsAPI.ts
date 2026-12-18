import api from './client';

/**
 * Meeting scheduler. Reads are scoped server-side to meetings the caller organises
 * or is a participant in, unless they hold `view_all_meetings`.
 */

export type MeetingStatus = 'scheduled' | 'cancelled' | 'completed';

export interface MeetingParticipant {
  user: { _id: string; name?: string; email?: string } | string;
  response: 'pending' | 'accepted' | 'declined';
  respondedAt?: string;
}

export interface Meeting {
  _id: string;
  title: string;
  description?: string;
  agenda?: string;
  organizer: { _id: string; name?: string; email?: string } | string;
  participants: MeetingParticipant[];
  startsAt: string;
  endsAt: string;
  location?: string;
  meetingLink?: string;
  status: MeetingStatus;
  cancellationReason?: string;
  reminderMinutesBefore: number;
}

export interface CreateMeetingData {
  title: string;
  /** ISO instants, not date + time strings. */
  startsAt: string;
  endsAt: string;
  description?: string;
  agenda?: string;
  participants?: string[];
  location?: string;
  /** http(s) only; an empty string clears it on update. */
  meetingLink?: string;
  /** Minutes before the start; 0 disables the reminder. Defaults to 15. */
  reminderMinutesBefore?: number;
  /** Schedule even though it clashes with other meetings (after the 409 warning). */
  allowOverlap?: boolean;
}

export interface MeetingPerson {
  _id: string;
  name: string;
  email: string;
}

/** Body of the 409 the server returns when a time clashes with other meetings. */
export interface MeetingOverlap {
  code: 'MEETING_OVERLAP';
  message: string;
  conflicts: Array<{
    meetingId: string;
    title: string;
    startsAt: string;
    endsAt: string;
    people: string[];
  }>;
}

/** The overlap details from a failed create/update, or null for any other error. */
export const meetingOverlapFrom = (error: unknown): MeetingOverlap | null => {
  const response = (error as { response?: { status?: number; data?: unknown } })?.response;
  const data = response?.data as Partial<MeetingOverlap> | undefined;
  return response?.status === 409 && data?.code === 'MEETING_OVERLAP' && Array.isArray(data.conflicts)
    ? (data as MeetingOverlap)
    : null;
};

export const meetingsAPI = {
  /** Pass `date` for the daily view, or `month`+`year` for the monthly view.
   *  Defaults to the current month. */
  getAll: async (
    params: { date?: string; month?: number; year?: number; status?: MeetingStatus } = {},
  ) => {
    const response = await api.get('/meetings', { params });
    return (response.data?.data ?? []) as Meeting[];
  },

  getById: async (id: string) => {
    const response = await api.get(`/meetings/${id}`);
    return response.data?.data as Meeting;
  },

  /** Colleagues the caller can invite (active accounts; id, name, email). */
  searchPeople: async (search = '', limit = 20) => {
    const response = await api.get('/meetings/people', { params: { search, limit } });
    return (response.data?.data ?? []) as MeetingPerson[];
  },

  create: async (data: CreateMeetingData) => {
    const response = await api.post('/meetings', data);
    return response.data?.data as Meeting;
  },

  /** Edit details, reschedule or change the invite list. */
  update: async (id: string, data: Partial<CreateMeetingData>) => {
    const response = await api.put(`/meetings/${id}`, data);
    return response.data?.data as Meeting;
  },

  /** Mark a meeting that has started as held. */
  complete: async (id: string) => {
    const response = await api.patch(`/meetings/${id}/complete`);
    return response.data?.data as Meeting;
  },

  /** `reason` is mandatory — the server rejects a cancellation without one. */
  cancel: async (id: string, reason: string) => {
    const response = await api.patch(`/meetings/${id}/cancel`, { reason });
    return response.data?.data as Meeting;
  },

  respond: async (id: string, response: 'accepted' | 'declined') => {
    const result = await api.patch(`/meetings/${id}/respond`, { response });
    return result.data?.data as Meeting;
  },
};

export default meetingsAPI;
