export interface Leave {
  _id: string;
  type: string;
  startDate: string;
  endDate: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  halfDay: boolean;
  emergencyContact?: string;
  attachment?: string;
  handoverTo?: string;
  workStatus?: string;
  teamMember: string;
  createdAt: string;
}

export interface Attendance {
  _id: string;
  teamMember: string;
  date: string;
  checkIn?: string;
  checkOut?: string;
  status: 'present' | 'absent' | 'late';
  duration?: number;
}

export interface LeaveBalance {
  total: number;
  used: number;
  remaining: number;
}

export interface LeaveForm {
  type: string;
  startDate: string;
  endDate: string;
  reason: string;
  halfDay: boolean;
  emergencyContact: string;
  attachment: File | null;
  handoverTo: string;
  workStatus: string;
}
