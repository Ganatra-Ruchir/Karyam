/**
 * The rules a day of attendance is judged by, shared by check-in/out, manual
 * entry, regularization and the nightly auto-close so they cannot drift apart.
 */
import mongoose from 'mongoose';
import Attendance from '../models/Attendance';
import TeamMember from '../models/TeamMember';
import Shift from '../models/Shift';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import {
  MAX_WORK_HOURS,
  MIN_WORK_HOURS,
  DEFAULT_SCHEDULE,
  formatMinutes,
  orgSchedule,
  scheduleClock,
  scheduleDayType,
  scheduleEndInstant,
  schedulePunctuality,
  scheduleStartWindow,
  shiftSchedule,
  zonedDayStartInstant,
  type ArrivalPunctuality,
  type DayType,
  type StartWindow,
  type WorkSchedule,
} from '../constants/workingHours';
import { logger } from '../utils/logger';
import { signal, tellMember } from './timeNotifications';

/** A record still open this long after check-in is treated as a forgotten check-out. */
export const OPEN_RECORD_HOURS = 20;

export interface AttendanceSettings {
  checkInOpensAt: string;
  checkInClosesAt: string;
  minWorkHours: number;
  maxWorkHours: number;
  earlyCheckInRequiresReview: boolean;
  lateCheckInRequiresReview: boolean;
  reviewDayTypeOptions: string[];
}

const DEFAULT_SETTINGS: AttendanceSettings = {
  checkInOpensAt: formatMinutes(DEFAULT_SCHEDULE.fullDayOpens),
  checkInClosesAt: formatMinutes(DEFAULT_SCHEDULE.fullDayCloses),
  minWorkHours: MIN_WORK_HOURS,
  maxWorkHours: MAX_WORK_HOURS,
  earlyCheckInRequiresReview: false,
  lateCheckInRequiresReview: true,
  reviewDayTypeOptions: ['full_day', 'half_day', 'absent'],
};

/** The admin attendance block, falling back per field to the defaults. */
export async function loadAttendanceSettings(): Promise<AttendanceSettings> {
  const { default: AdminSettings } = await import('../models/AdminSettings');
  const doc = await AdminSettings.findOne().select('attendance').lean<{ attendance?: Partial<AttendanceSettings> }>();
  const block = doc?.attendance ?? {};
  const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback);
  const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);
  return {
    checkInOpensAt: block.checkInOpensAt || DEFAULT_SETTINGS.checkInOpensAt,
    checkInClosesAt: block.checkInClosesAt || DEFAULT_SETTINGS.checkInClosesAt,
    minWorkHours: num(block.minWorkHours, DEFAULT_SETTINGS.minWorkHours),
    maxWorkHours: num(block.maxWorkHours, DEFAULT_SETTINGS.maxWorkHours),
    earlyCheckInRequiresReview: bool(block.earlyCheckInRequiresReview, DEFAULT_SETTINGS.earlyCheckInRequiresReview),
    lateCheckInRequiresReview: bool(block.lateCheckInRequiresReview, DEFAULT_SETTINGS.lateCheckInRequiresReview),
    reviewDayTypeOptions: Array.isArray(block.reviewDayTypeOptions) && block.reviewDayTypeOptions.length
      ? block.reviewDayTypeOptions
      : [...DEFAULT_SETTINGS.reviewDayTypeOptions],
  };
}

export interface MemberSchedule {
  schedule: WorkSchedule;
  shiftId?: string;
  shiftName?: string;
}

/** The member's assigned active shift, else the organisation's configured day. */
export async function scheduleForMember(memberId: unknown, settings?: AttendanceSettings): Promise<MemberSchedule> {
  const config = settings ?? await loadAttendanceSettings();
  const fallback: MemberSchedule = { schedule: orgSchedule(config) };
  if (!memberId || !mongoose.Types.ObjectId.isValid(String(memberId))) return fallback;
  const member = await TeamMember.findById(memberId).select('shift').lean<{ shift?: unknown }>();
  if (!member?.shift) return fallback;
  const shift = await Shift.findById(member.shift)
    .select('name startTime endTime gracePeriodMinutes breakDuration isActive')
    .lean<{ _id: unknown; name: string; startTime: string; endTime: string; gracePeriodMinutes?: number; breakDuration?: number; isActive?: boolean }>();
  if (!shift || shift.isActive === false) return fallback;
  const schedule = shiftSchedule(shift);
  return schedule ? { schedule, shiftId: String(shift._id), shiftName: shift.name } : fallback;
}

export interface DayEvaluation {
  /** The calendar day the working day began on (the attendance key). */
  day: Date;
  arrivalMinutes: number;
  punctuality: ArrivalPunctuality;
  startWindow: StartWindow;
  totalHours: number;
  spanHours: number;
  dayType?: DayType;
  earlyExit: boolean;
  lateDeparture: boolean;
  status: 'present' | 'late' | 'half-day' | 'early_departure';
}

/** How a day with these times reads against the schedule. Check-out is optional (an open day). */
export function evaluateDay(params: {
  checkIn: Date;
  checkOut?: Date | null;
  breakMinutes?: number;
  schedule: WorkSchedule;
  timeZone: string;
}): DayEvaluation {
  const { checkIn, checkOut, schedule, timeZone } = params;
  const { day, minutes } = scheduleClock(checkIn, timeZone, schedule);
  const punctuality = schedulePunctuality(schedule, minutes);
  const startWindow = scheduleStartWindow(schedule, minutes);
  const late = punctuality === 'late' || punctuality === 'unscheduled';

  if (!checkOut) {
    return { day, arrivalMinutes: minutes, punctuality, startWindow, totalHours: 0, spanHours: 0, earlyExit: false, lateDeparture: false, status: late ? 'late' : 'present' };
  }

  const spanHours = Math.max(0, (checkOut.getTime() - checkIn.getTime()) / 3_600_000);
  const totalHours = Math.max(0, spanHours - (params.breakMinutes ?? 0) / 60);
  const exitMinutes = (checkOut.getTime() - zonedDayStartInstant(day, timeZone).getTime()) / 60_000;
  const earlyExit = exitMinutes < schedule.dayEnds;
  const lateDeparture = exitMinutes > schedule.dayEnds;
  const dayType = scheduleDayType(schedule, { startWindow, hoursWorked: totalHours, spanHours });
  const status = dayType === 'half_day' ? 'half-day' : late ? 'late' : earlyExit ? 'early_departure' : 'present';
  return { day, arrivalMinutes: minutes, punctuality, startWindow, totalHours, spanHours, dayType, earlyExit, lateDeparture, status };
}

/**
 * Close every record still open OPEN_RECORD_HOURS after check-in. The day is
 * closed at the end of its working day (never before the check-in), held for
 * review, and the member is told to regularize it. The filter re-checks that
 * the record is still open, so a check-out arriving at the same moment wins.
 */
export async function autoCloseOpenAttendance(now: Date = new Date()): Promise<{ closed: number }> {
  const timeZone = await resolveOrgTimeZone();
  const settings = await loadAttendanceSettings();
  const cutoff = new Date(now.getTime() - OPEN_RECORD_HOURS * 3_600_000);
  const open = await Attendance.find({ checkOut: null, checkIn: { $lt: cutoff } })
    .select('teamMember date checkIn breakTime scheduledEnd notes')
    .limit(2000)
    .lean<any[]>();

  let closed = 0;
  for (const record of open) {
    try {
      const { schedule } = await scheduleForMember(record.teamMember, settings);
      const checkIn = new Date(record.checkIn);
      const plannedEnd = record.scheduledEnd ? new Date(record.scheduledEnd) : scheduleEndInstant(scheduleClock(checkIn, timeZone, schedule).day, timeZone, schedule);
      const checkOut = new Date(Math.min(Math.max(plannedEnd.getTime(), checkIn.getTime()), checkIn.getTime() + OPEN_RECORD_HOURS * 3_600_000));
      const evaluation = evaluateDay({ checkIn, checkOut, breakMinutes: record.breakTime, schedule, timeZone });
      const note = 'Auto-closed: no check-out';
      const updated = await Attendance.findOneAndUpdate(
        { _id: record._id, checkOut: null },
        {
          $set: {
            checkOut,
            totalHours: evaluation.totalHours,
            dayType: 'needs_review',
            status: evaluation.status,
            approvalStatus: 'pending',
            reviewReason: 'manual',
            autoClosed: true,
            notes: record.notes ? `${record.notes} — ${note}` : note,
          },
          $push: { changeLog: { action: 'auto_close', at: now, reason: note } },
        },
        { new: true },
      );
      if (!updated) continue;
      closed += 1;
      await tellMember(record.teamMember, {
        type: 'ATTENDANCE_REVIEW_REQUIRED',
        title: 'Check-out missing',
        message: `You did not check out on ${new Date(record.date).toISOString().slice(0, 10)}. The day was closed at the end of your working day and is awaiting review — submit a regularization if the times are wrong.`,
        category: 'attendance',
      });
      await signal('attendance:updated', { attendanceId: String(record._id), approvalStatus: 'pending' }, { category: 'attendance', memberId: record.teamMember });
    } catch (error) {
      logger.error(`Auto-close failed for attendance ${record._id}: ${(error as Error).message}`);
    }
  }
  return { closed };
}
