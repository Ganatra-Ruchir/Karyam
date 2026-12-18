import api from './client';
import type { GpsFix } from '@/lib/utils/geolocation';

export interface Attendance {
  _id: string;
  teamMember: {
    _id: string;
    firstName: string;
    lastName: string;
    teamMemberId: string;
  };
  date: string;
  checkIn: string;
  checkOut?: string;
  breakTime: number;
  totalHours: number;
  status: 'present' | 'absent' | 'late' | 'half-day' | 'early_departure';
  approvalStatus?: 'pending' | 'approved' | 'rejected';
  reviewReason?: 'early_check_in' | 'late_check_in' | 'outside_geofence' | 'manual';
  punctuality?: 'early' | 'on_time' | 'late' | 'unscheduled';
  dayType?: 'full_day' | 'half_day' | 'needs_review';
  entrySource?: string;
  workLocation?: string;
  checkInLocationName?: string;
  rejectionReason?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AttendanceStats {
  totalDays: number;
  presentDays: number;
  lateDays: number;
  halfDays: number;
  totalHours: number;
  averageHours: number;
}

export interface TodayStats {
  totalTeamMembers: number;
  presentToday: number;
  lateArrivals: number;
  totalHours: number;
  avgHours: number;
  attendanceRecords: Attendance[];
}

export interface WorkHoursAlert {
  _id: string;
  type: 'WORK_HOURS_ALERT';
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

/** The organisation's working day, as the server applies it. Times are 'HH:mm'. */
export interface AttendanceSettings {
  timeZone: string;
  checkInOpensAt: string;
  checkInClosesAt: string;
  halfDayOpensAt: string;
  halfDayClosesAt: string;
  lateAfter: string;
  dayEndsAt: string;
  minWorkHours: number;
  maxWorkHours: number;
  fullDayHours: number;
  halfDayHours: number;
  reviewDayTypeOptions: string[];
  /** The caller's own assigned shift, when they have one; times as above. */
  mySchedule?: {
    shiftId: string;
    shiftName?: string;
    overnight?: boolean;
    checkInOpensAt: string;
    checkInClosesAt: string;
    lateAfter: string;
    dayEndsAt: string;
    fullDayHours: number;
    halfDayHours: number;
  } | null;
}

/** Used only until the server's settings arrive, or if they cannot be read. */
export const DEFAULT_ATTENDANCE_SETTINGS: AttendanceSettings = {
  timeZone: 'Asia/Kolkata',
  checkInOpensAt: '10:00',
  checkInClosesAt: '10:30',
  halfDayOpensAt: '14:00',
  halfDayClosesAt: '14:30',
  lateAfter: '10:20',
  dayEndsAt: '18:30',
  minWorkHours: 8,
  maxWorkHours: 12,
  fullDayHours: 8,
  halfDayHours: 4,
  reviewDayTypeOptions: ['full_day', 'half_day', 'absent'],
};

export type RegularizationType = 'missed_check_in' | 'missed_check_out' | 'wrong_time' | 'on_duty';
export type RequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export const REGULARIZATION_TYPE_LABEL: Record<RegularizationType, string> = {
  missed_check_in: 'Missed check-in',
  missed_check_out: 'Missed check-out',
  wrong_time: 'Wrong time recorded',
  on_duty: 'On duty away from office',
};

export interface Regularization {
  _id: string;
  teamMember: { _id: string; firstName: string; lastName: string; teamMemberId: string } | string;
  date: string;
  type: RegularizationType;
  requestedCheckIn?: string;
  requestedCheckOut?: string;
  reason: string;
  status: RequestStatus;
  decidedBy?: { _id: string; name?: string } | string;
  decidedAt?: string;
  decisionNote?: string;
  createdAt: string;
}

export interface AttendanceException {
  attendanceId: string;
  index: number;
  date: string;
  teamMember: { _id: string; firstName: string; lastName: string; teamMemberId: string; department?: string };
  type: 'early_check_in' | 'late_check_out' | 'early_check_out';
  reason: string;
  at: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewedBy?: { name?: string; email?: string };
  reviewedAt?: string;
  decisionNote?: string;
}

export interface PaginatedAttendance {
  data: Attendance[];
  pagination: { page: number; limit: number; total: number; pages?: number; totalPages?: number };
}

export interface AttendanceQuery {
  startDate?: string;
  endDate?: string;
  teamMember?: string;
  status?: string;
  checkInStart?: string;
  checkInEnd?: string;
  checkOutStart?: string;
  checkOutEnd?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

export const attendanceAPI = {
  getAll: async (params?: AttendanceQuery) => {
    const response = await api.get('/attendance', { params });
    return response.data;
  },

  /** One page of the attendance list. The server answers `{ data, pagination }` when a page is asked for. */
  getPage: async (params: AttendanceQuery & { page: number; limit: number }): Promise<PaginatedAttendance> => {
    const response = await api.get('/attendance', { params });
    const body = response.data;
    if (Array.isArray(body)) {
      return { data: body, pagination: { page: 1, limit: body.length, total: body.length } };
    }
    return { data: body?.data ?? [], pagination: body?.pagination ?? { page: params.page, limit: params.limit, total: 0 } };
  },

  getById: async (id: string) => {
    const response = await api.get(`/attendance/${id}`);
    return response.data;
  },

  /** The signed-in person's own recent attendance (latest 90 days). */
  getMine: async (): Promise<Attendance[]> => {
    const response = await api.get('/attendance/my-attendance');
    return Array.isArray(response.data) ? response.data : [];
  },

  /** Today's own record, or null. Bounded to the organisation's calendar day. */
  getMyToday: async (): Promise<Attendance | null> => {
    const response = await api.get('/attendance/today');
    return response.data ?? null;
  },

  getSettings: async (): Promise<AttendanceSettings> => {
    const response = await api.get('/attendance/settings');
    const body = response.data?.data ?? response.data ?? {};
    return { ...DEFAULT_ATTENDANCE_SETTINGS, ...body };
  },

  /**
   * `extra` carries the reason the server demands when a day is started or
   * closed outside the agreed hours, so a refused call can be replayed with it.
   */
  checkIn: async (
    teamMember: string | undefined,
    workLocation?: 'office' | 'remote' | 'wfh',
    shift?: string,
    gpsLocation?: GpsFix,
    extra: Record<string, string> = {}
  ) => {
    const response = await api.post('/attendance/checkin', { teamMember, workLocation, shift, gpsLocation, ...extra });
    return response.data;
  },

  checkOut: async (teamMember: string | undefined, gpsLocation?: GpsFix, extra: Record<string, string> = {}) => {
    const response = await api.post('/attendance/checkout', { teamMember, gpsLocation, ...extra });
    return response.data;
  },

  getStats: async (params: { teamMemberId?: string; month: string; year: string }): Promise<AttendanceStats> => {
    const response = await api.get('/attendance/stats', { params });
    return response.data;
  },

  getTodayStats: async () => {
    const response = await api.get('/attendance/today-stats');
    return response.data;
  },

  /** Times are 'HH:mm' on `date` ('YYYY-MM-DD') in the organisation's zone; a reason is required. */
  markAttendance: async (data: {
    teamMember: string;
    date: string;
    status: string;
    checkIn?: string;
    checkOut?: string;
    notes?: string;
    reason: string;
  }) => {
    const response = await api.post('/attendance/mark', data);
    return response.data;
  },

  updateAttendance: async (id: string, data: {
    status?: string;
    checkIn?: string;
    checkOut?: string;
    notes?: string;
    reason: string;
  }) => {
    const response = await api.put(`/attendance/${id}`, data);
    return response.data;
  },

  deleteAttendance: async (id: string) => {
    const response = await api.delete(`/attendance/${id}`);
    return response.data;
  },

  getPendingApprovals: async (): Promise<Attendance[]> => {
    const response = await api.get('/attendance/pending-approvals');
    return Array.isArray(response.data) ? response.data : (response.data?.data ?? []);
  },

  approve: async (id: string) => {
    const response = await api.patch(`/attendance/${id}/approve`);
    return response.data;
  },

  reject: async (id: string, rejectionReason: string) => {
    const response = await api.patch(`/attendance/${id}/reject`, { rejectionReason });
    return response.data;
  },

  resolveReview: async (id: string, resolution: string, notes?: string) => {
    const response = await api.patch(`/attendance/${id}/resolve-review`, { resolution, notes });
    return response.data;
  },

  getExceptions: async (status: 'pending' | 'approved' | 'rejected' | 'all' = 'pending'): Promise<AttendanceException[]> => {
    const response = await api.get('/attendance/exceptions', { params: { status } });
    return response.data?.data ?? [];
  },

  decideException: async (attendanceId: string, index: number, decision: 'approved' | 'rejected', note?: string) => {
    const response = await api.patch(`/attendance/${attendanceId}/exceptions/${index}`, { decision, note });
    return response.data;
  },

  regularizations: {
    create: async (data: { date: string; type: RegularizationType; checkIn?: string; checkOut?: string; reason: string }): Promise<Regularization> => {
      const response = await api.post('/attendance/regularizations', data);
      return response.data?.data ?? response.data;
    },
    list: async (params: { scope: 'mine' | 'team'; status?: RequestStatus }): Promise<Regularization[]> => {
      const response = await api.get('/attendance/regularizations', { params });
      const body = response.data;
      return Array.isArray(body) ? body : (body?.data ?? []);
    },
    decide: async (id: string, decision: 'approved' | 'rejected', note?: string) => {
      const response = await api.patch(`/attendance/regularizations/${id}/decision`, { decision, note });
      return response.data;
    },
    cancel: async (id: string) => {
      const response = await api.patch(`/attendance/regularizations/${id}/cancel`);
      return response.data;
    },
  },

  getWorkHoursAlerts: async (): Promise<WorkHoursAlert[]> => {
    const response = await api.get('/notifications', { params: { limit: 50 } });
    const all = response.data?.data || [];
    return all.filter((n: WorkHoursAlert) => n.type === 'WORK_HOURS_ALERT');
  }
};

export default attendanceAPI;
