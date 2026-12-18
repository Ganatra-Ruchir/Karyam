import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Attendance from '../models/Attendance';
import TeamMember from '../models/TeamMember';
import WFHRequest from '../models/WFHRequest';
import Setting, { SettingScope } from '../models/Settings';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import { parseDate } from '../utils/parseDate';
import { pickFields } from '../utils/pickFields';
import {
  countDaysPresent,
  formatMinutes,
  orgSchedule,
  parseHHmm,
  scheduleEndInstant,
  scheduleStartInstant,
  zonedDayStart,
  zonedDayStartInstant,
  zonedInstantAt,
  type WorkSchedule,
} from '../constants/workingHours';
import { logger } from '../utils/logger';
import { MAX_PAGE_SIZE } from '../utils/pagination';
import { resolveOrLinkTeamMember, TeamMemberLinkError } from '../utils/teamMemberResolver';
import { holdsAllPermissions, isRoot, refuseSelfDecision } from '../utils/authorization';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import {
  approverUserIds,
  callerMemberId,
  canDecideFor,
  canViewMember,
  decidableMemberIds,
  visibleMemberIds,
} from '../services/timeAccessService';
import {
  evaluateDay,
  loadAttendanceSettings,
  OPEN_RECORD_HOURS,
  scheduleForMember,
  type AttendanceSettings,
} from '../services/attendanceLifecycleService';
import { fixIsPreciseEnough, GeoFenceService, MAX_FIX_ACCURACY_M } from '../services/geoFenceService';
import { memberName, signal, tellMember, tellUsers, userIdOfMember } from '../services/timeNotifications';

const isId = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);
const idOf = (v: unknown): string => String((v as any)?._id ?? v);
const HOUR_MS = 3_600_000;
const PRESENCE_STATUSES = ['present', 'late', 'half-day', 'early_departure'] as const;
const ATTENDANCE_STATUSES = [...PRESENCE_STATUSES, 'absent'] as const;
const SORTABLE = ['date', 'checkIn', 'checkOut', 'totalHours', 'status', 'createdAt'];

class AttendanceRequestError extends Error {
  constructor(message: string, readonly statusCode = 400, readonly code?: string) { super(message); }
}

const fail = (res: Response, error: any, fallback: string) => {
  if (error instanceof AttendanceRequestError) return res.status(error.statusCode).json({ message: error.message, ...(error.code ? { code: error.code } : {}) });
  if (error instanceof TeamMemberLinkError) return res.status(error.statusCode).json({ message: error.message });
  logger.error(fallback, { error: error?.message });
  return res.status(500).json({ message: fallback });
};

/** A calendar day from the client: `YYYY-MM-DD` as written, otherwise an instant read on the org calendar. */
function parseDay(input: unknown, timeZone: string): Date | null {
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    const [y, m, d] = input.trim().split('-').map(Number);
    const day = new Date(Date.UTC(y, m - 1, d));
    return day.toISOString().slice(0, 10) === input.trim() ? day : null;
  }
  const instant = parseDate(input);
  return instant ? zonedDayStart(instant, timeZone) : null;
}

/** A time on `day`: `HH:mm` is read on the organisation's clock; anything else must be a full instant. */
function timeOn(day: Date, input: unknown, timeZone: string): Date | null {
  if (typeof input === 'string' && parseHHmm(input) !== null) return zonedInstantAt(day, input, timeZone);
  return parseDate(input);
}

/** Check-in/out from the client for `day`; a check-out clock earlier than the check-in is the next morning. */
function readTimes(day: Date, checkInRaw: unknown, checkOutRaw: unknown, timeZone: string) {
  const checkIn = checkInRaw === undefined || checkInRaw === null || checkInRaw === '' ? null : timeOn(day, checkInRaw, timeZone);
  let checkOut = checkOutRaw === undefined || checkOutRaw === null || checkOutRaw === '' ? null : timeOn(day, checkOutRaw, timeZone);
  if (checkInRaw && !checkIn) throw new AttendanceRequestError('checkIn must be HH:mm or a full date-time');
  if (checkOutRaw && !checkOut) throw new AttendanceRequestError('checkOut must be HH:mm or a full date-time');
  if (checkIn && checkOut && checkOut <= checkIn && typeof checkOutRaw === 'string' && parseHHmm(checkOutRaw) !== null) {
    checkOut = new Date(checkOut.getTime() + 24 * HOUR_MS);
  }
  return { checkIn, checkOut };
}

/** A GPS fix is only stored when it is a fix; an absent accuracy stays absent rather than becoming a perfect 0. */
function normalizeGpsLocation(raw: any): { latitude: number; longitude: number; accuracy?: number; timestamp: Date } | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const latitude = Number(raw.latitude);
  const longitude = Number(raw.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return undefined;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return undefined;
  const accuracyRaw = Number(raw.accuracy);
  const accuracy = raw.accuracy !== undefined && Number.isFinite(accuracyRaw) && accuracyRaw >= 0 ? accuracyRaw : undefined;
  const reported = raw.timestamp ? new Date(raw.timestamp) : null;
  const timestamp = reported && !Number.isNaN(reported.getTime()) && Math.abs(reported.getTime() - Date.now()) < 10 * 60_000 ? reported : new Date();
  return { latitude, longitude, accuracy, timestamp };
}

function haversineDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

interface LocationCheck {
  verified: boolean;
  name?: string;
  /** An allowed location or fence flagged for direct attendance: waives only the location review. */
  direct: boolean;
  note: string;
}

/** Where a check-in happened, judged against allowed locations, fences and approved WFH. */
async function checkLocation(memberId: string, day: Date, workLocation: string, gps: ReturnType<typeof normalizeGpsLocation>): Promise<LocationCheck> {
  if (workLocation === 'wfh' || workLocation === 'remote') {
    const nextDay = new Date(day.getTime() + 24 * HOUR_MS);
    const wfh = await WFHRequest.exists({ teamMember: memberId, status: 'approved', startDate: { $lt: nextDay }, endDate: { $gte: day } });
    if (wfh) return { verified: true, direct: false, name: 'Work from home (approved)', note: 'Working from home under an approved request' };
  }
  if (!gps) return { verified: false, direct: false, note: 'No location shared' };
  if (!fixIsPreciseEnough(gps.accuracy)) {
    return { verified: false, direct: false, note: `Location too imprecise to verify (accuracy ${gps.accuracy === undefined ? 'unknown' : `${Math.round(gps.accuracy)} m`}, needs ${MAX_FIX_ACCURACY_M} m or better)` };
  }

  const setting = await Setting.findOne({ key: 'attendance_allowed_locations', scope: SettingScope.GLOBAL }).lean<{ value?: Array<{ name: string; latitude: number; longitude: number; radius: number }> }>();
  for (const loc of setting?.value ?? []) {
    if (!fixIsPreciseEnough(gps.accuracy, loc.radius)) continue;
    if (haversineDistance(gps.latitude, gps.longitude, loc.latitude, loc.longitude) <= loc.radius) {
      return { verified: true, direct: false, name: loc.name, note: `Checked in from: ${loc.name}` };
    }
  }
  const { matches } = await GeoFenceService.checkPointAgainstFences({ latitude: gps.latitude, longitude: gps.longitude, accuracy: gps.accuracy });
  const direct = matches.find(m => m.allowDirectAttendance);
  if (direct) return { verified: true, direct: true, name: direct.name, note: `Checked in from: ${direct.name}` };
  if (matches[0]) return { verified: true, direct: false, name: matches[0].name, note: `Checked in from: ${matches[0].name}` };
  return { verified: false, direct: false, note: 'Location outside allowed zones' };
}

/**
 * Whose attendance a check-in/out acts on: always the caller's own, unless
 * they name someone else they may see AND hold create_attendance.
 */
async function resolveAttendanceSubject(req: Request): Promise<{ teamMemberId: mongoose.Types.ObjectId; onBehalfOfSomeoneElse: boolean }> {
  const own = await resolveOrLinkTeamMember(req.user as any);
  const requested = req.body?.teamMember;
  if (isId(requested) && requested !== own.toString()) {
    const mayActForOthers = isRoot(req.user as any) || holdsAllPermissions(req.user, ['create_attendance']);
    if (!mayActForOthers || !(await canViewMember(req.user, 'attendance', requested))) {
      throw new AttendanceRequestError('You may only mark your own attendance', 403);
    }
    if (!(await TeamMember.exists({ _id: requested }))) throw new AttendanceRequestError('Team member not found', 404);
    return { teamMemberId: new mongoose.Types.ObjectId(requested), onBehalfOfSomeoneElse: true };
  }
  return { teamMemberId: own, onBehalfOfSomeoneElse: false };
}

/** Editors correct other people's days; their own goes through a regularization like everyone else's. */
async function refuseOwnRecord(user: any, memberId: unknown): Promise<string | null> {
  const refusal = await refuseSelfDecision(user, { teamMemberId: memberId });
  return refusal ? 'You cannot enter or change your own attendance — submit a regularization for someone else to approve' : null;
}

async function notifyWorkHours(memberId: unknown, totalHours: number, date: Date, settings: AttendanceSettings) {
  if (totalHours >= settings.minWorkHours && totalHours <= settings.maxWorkHours) return;
  const member = await TeamMember.findById(memberId).select('firstName lastName teamMemberId manager').lean<any>();
  if (!member?.manager) return;
  const under = totalHours < settings.minWorkHours;
  const name = `${member.firstName} ${member.lastName} (${member.teamMemberId})`;
  await tellUsers([await userIdOfMember(member.manager)], {
    type: 'WORK_HOURS_ALERT',
    title: under ? 'Team Member Under-Hours Alert' : 'Team Member Over-Hours Alert',
    message: under
      ? `${name} worked ${totalHours.toFixed(2)} hrs on ${date.toISOString().slice(0, 10)} (minimum: ${settings.minWorkHours} hrs).`
      : `${name} worked ${totalHours.toFixed(2)} hrs on ${date.toISOString().slice(0, 10)} (maximum: ${settings.maxWorkHours} hrs). Avoid assigning additional work.`,
    category: 'attendance',
  });
}

/* ------------------------------------------------------------------ *
 * Settings and locations
 * ------------------------------------------------------------------ */

/** GET /attendance/settings — the working day the check-in screens should describe. */
export const getAttendanceSettings = async (req: Request, res: Response) => {
  try {
    const [timeZone, settings] = await Promise.all([resolveOrgTimeZone(), loadAttendanceSettings()]);
    const schedule = orgSchedule(settings);
    const own = await callerMemberId(req.user);
    const mine = own ? await scheduleForMember(own, settings) : null;
    const describe = (s: WorkSchedule) => ({
      checkInOpensAt: formatMinutes(s.fullDayOpens % 1440),
      checkInClosesAt: formatMinutes(s.fullDayCloses % 1440),
      halfDayOpensAt: formatMinutes(s.halfDayOpens % 1440),
      halfDayClosesAt: formatMinutes(s.halfDayCloses % 1440),
      lateAfter: formatMinutes(s.lateAfter % 1440),
      dayEndsAt: formatMinutes(s.dayEnds % 1440),
      fullDayHours: s.fullDayHours,
      halfDayHours: s.halfDayHours,
    });
    res.json({
      timeZone,
      ...describe(schedule),
      minWorkHours: settings.minWorkHours,
      maxWorkHours: settings.maxWorkHours,
      reviewDayTypeOptions: settings.reviewDayTypeOptions,
      mySchedule: mine?.shiftId ? { shiftId: mine.shiftId, shiftName: mine.shiftName, overnight: mine.schedule.overnight, ...describe(mine.schedule) } : null,
    });
  } catch (error: any) {
    fail(res, error, 'Error fetching attendance settings');
  }
};

/** GET /attendance/locations — names for everyone; the coordinates only for those who maintain them. */
export const getAttendanceLocations = async (req: Request, res: Response) => {
  try {
    const setting = await Setting.findOne({ key: 'attendance_allowed_locations', scope: SettingScope.GLOBAL }).lean<{ value?: any[] }>();
    const locations = Array.isArray(setting?.value) ? setting!.value : [];
    const full = isRoot(req.user) || ['update_attendance', 'view_geofences', 'manage_geofences'].some(p => holdsAllPermissions(req.user, [p as any]));
    res.json(full ? locations : locations.map(l => ({ name: l?.name })));
  } catch (error: any) {
    fail(res, error, 'Error fetching locations');
  }
};

export const updateAttendanceLocations = async (req: Request, res: Response) => {
  try {
    const input = req.body?.locations;
    if (!Array.isArray(input) || input.length > 200) return res.status(400).json({ message: 'locations must be a list of at most 200 entries' });
    const locations = [];
    for (const raw of input) {
      const entry = pickFields(raw, ['name', 'latitude', 'longitude', 'radius']);
      const name = typeof entry.name === 'string' ? entry.name.trim().slice(0, 120) : '';
      const latitude = Number(entry.latitude);
      const longitude = Number(entry.longitude);
      const radius = Number(entry.radius);
      if (!name || !Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
        return res.status(400).json({ message: 'Each location needs a name and valid coordinates' });
      }
      if (!Number.isFinite(radius) || radius < 10 || radius > 25000) return res.status(400).json({ message: `The radius for ${name} must be between 10 and 25,000 metres` });
      locations.push({ name, latitude, longitude, radius });
    }
    await Setting.findOneAndUpdate(
      { key: 'attendance_allowed_locations', scope: SettingScope.GLOBAL },
      { $set: { key: 'attendance_allowed_locations', scope: SettingScope.GLOBAL, value: locations } },
      { upsert: true, new: true },
    );
    res.json({ message: 'Locations updated', count: locations.length });
  } catch (error: any) {
    fail(res, error, 'Error updating locations');
  }
};

/* ------------------------------------------------------------------ *
 * Reads
 * ------------------------------------------------------------------ */

/** The caller's last 90 days. */
export const getMyAttendance = async (req: Request, res: Response) => {
  try {
    const own = await callerMemberId(req.user);
    if (!own) return res.json([]);
    res.json(await Attendance.find({ teamMember: own }).sort({ date: -1 }).limit(90));
  } catch (error: any) {
    fail(res, error, 'Error fetching attendance');
  }
};

/**
 * The caller's working day now: the record still open (a night shift that
 * started yesterday counts), else today's.
 */
export const getMyToday = async (req: Request, res: Response) => {
  try {
    const own = await callerMemberId(req.user);
    if (!own) return res.json(null);
    const timeZone = await resolveOrgTimeZone();
    const open = await Attendance.findOne({ teamMember: own, checkOut: null, checkIn: { $gte: new Date(Date.now() - OPEN_RECORD_HOURS * HOUR_MS) } }).sort({ checkIn: -1 });
    if (open) return res.json(open);
    const today = zonedDayStart(new Date(), timeZone);
    res.json(await Attendance.findOne({ teamMember: own, date: today }));
  } catch (error: any) {
    fail(res, error, 'Error fetching today attendance');
  }
};

export const getTodayStats = async (req: Request, res: Response) => {
  try {
    const timeZone = await resolveOrgTimeZone();
    const today = zonedDayStart(new Date(), timeZone);
    const scope = await visibleMemberIds(req.user, 'attendance');
    const match: Record<string, any> = { date: today };
    const memberFilter: Record<string, any> = { status: 'active' };
    if (scope) {
      match.teamMember = { $in: scope.map(id => new mongoose.Types.ObjectId(id)) };
      memberFilter._id = { $in: scope };
    }
    const [aggResult, totalTeamMembers, attendanceRecords] = await Promise.all([
      Attendance.aggregate([
        { $match: match },
        { $group: {
          _id: null,
          presentToday: { $sum: { $cond: [{ $in: ['$status', ['present', 'late', 'half-day', 'early_departure']] }, 1, 0] } },
          lateArrivals: { $sum: { $cond: [{ $eq: ['$status', 'late'] }, 1, 0] } },
          totalHours: { $sum: '$totalHours' },
          count: { $sum: 1 },
        } },
      ]),
      TeamMember.countDocuments(memberFilter),
      Attendance.find(match).populate('teamMember', 'firstName lastName teamMemberId').lean(),
    ]);
    const agg = aggResult[0] || { presentToday: 0, lateArrivals: 0, totalHours: 0, count: 0 };
    res.json({
      totalTeamMembers,
      presentToday: agg.presentToday,
      lateArrivals: agg.lateArrivals,
      totalHours: agg.totalHours,
      avgHours: agg.count > 0 ? agg.totalHours / agg.count : 0,
      attendanceRecords,
    });
  } catch (error: any) {
    fail(res, error, 'Error fetching today stats');
  }
};

/**
 * Attendance records the caller may read. `view_attendance` is held by every
 * member (they read their own), so it widens nothing: reach comes from being
 * someone's manager or holding an org-wide attendance permission.
 */
export const getAllAttendance = async (req: Request, res: Response) => {
  try {
    const { startDate, endDate, teamMember, status, checkInStart, checkInEnd, checkOutStart, checkOutEnd } = req.query;
    const filter: Record<string, any> = {};
    const scope = await visibleMemberIds(req.user, 'attendance');
    const paginated = req.query.page !== undefined || req.query.limit !== undefined;

    if (teamMember) {
      const requested = String(teamMember) === 'me' ? await callerMemberId(req.user) : String(teamMember);
      if (!isId(requested)) return res.status(400).json({ message: 'Invalid teamMember id' });
      if (scope && !scope.includes(requested)) return res.status(403).json({ message: 'You may only view your own or your team\'s attendance' });
      filter.teamMember = new mongoose.Types.ObjectId(requested);
    } else if (scope) {
      if (scope.length === 0) {
        if (paginated) {
          const { getPaginationOptions, createPaginatedResponse } = await import('../utils/pagination');
          return res.json(createPaginatedResponse([], 0, getPaginationOptions(req)));
        }
        return res.json([]);
      }
      filter.teamMember = { $in: scope.map(id => new mongoose.Types.ObjectId(id)) };
    }

    const timeZone = await resolveOrgTimeZone();
    const start = startDate ? parseDay(startDate, timeZone) : null;
    const end = endDate ? parseDay(endDate, timeZone) : null;
    if (startDate && !start) return res.status(400).json({ message: 'Invalid startDate' });
    if (endDate && !end) return res.status(400).json({ message: 'Invalid endDate' });
    if (start || end) filter.date = { ...(start ? { $gte: start } : {}), ...(end ? { $lte: end } : {}) };

    if (status) {
      if (!(ATTENDANCE_STATUSES as readonly string[]).includes(String(status))) return res.status(400).json({ message: 'Invalid status' });
      filter.status = String(status);
    }

    // Time-of-day filters compare each stored instant's minutes-of-day on the organisation's clock.
    const minutesOfDayExpr = (field: string) => ({
      $add: [{ $multiply: [{ $hour: { date: field, timezone: timeZone } }, 60] }, { $minute: { date: field, timezone: timeZone } }],
    });
    const conditions: any[] = [];
    for (const [field, raw, operator] of [
      ['$checkIn', checkInStart, '$gte'], ['$checkIn', checkInEnd, '$lte'],
      ['$checkOut', checkOutStart, '$gte'], ['$checkOut', checkOutEnd, '$lte'],
    ] as const) {
      if (raw === undefined || raw === '') continue;
      const minutes = parseHHmm(String(raw));
      if (minutes === null) return res.status(400).json({ message: `${String(raw)} is not a time in HH:mm form` });
      conditions.push({ $expr: { [operator]: [minutesOfDayExpr(field), minutes] } });
    }
    if (conditions.length) filter.$and = conditions;

    const sortField = SORTABLE.includes(String(req.query.sortBy)) ? String(req.query.sortBy) : 'date';
    const sort: Record<string, 1 | -1> = { [sortField]: req.query.sortOrder === 'asc' ? 1 : -1 };

    if (paginated) {
      const { getPaginationOptions, createPaginatedResponse } = await import('../utils/pagination');
      const opts = getPaginationOptions(req);
      const [rows, total] = await Promise.all([
        Attendance.find(filter).populate('teamMember', 'firstName lastName teamMemberId').sort(sort).skip(opts.skip).limit(opts.limit),
        Attendance.countDocuments(filter),
      ]);
      return res.json(createPaginatedResponse(rows.filter(a => a.teamMember != null), total, opts));
    }
    const rows = await Attendance.find(filter).populate('teamMember', 'firstName lastName teamMemberId').sort(sort).limit(5000);
    res.json(rows.filter(a => a.teamMember != null));
  } catch (error: any) {
    fail(res, error, 'Error fetching attendance');
  }
};

export const getAttendanceById = async (req: Request, res: Response) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: 'Invalid attendance id' });
    const attendance = await Attendance.findById(req.params.id).populate('teamMember', 'firstName lastName teamMemberId');
    if (!attendance) return res.status(404).json({ message: 'Attendance record not found' });
    if (!(await canViewMember(req.user, 'attendance', idOf(attendance.teamMember)))) {
      return res.status(403).json({ message: 'You may only view your own or your team\'s attendance' });
    }
    res.json(attendance);
  } catch (error: any) {
    fail(res, error, 'Error fetching attendance record');
  }
};

export const getAttendanceStats = async (req: Request, res: Response) => {
  try {
    const scope = await visibleMemberIds(req.user, 'attendance');
    let members: string[] | null;
    if (req.query.teamMemberId) {
      const requested = String(req.query.teamMemberId) === 'me' ? await callerMemberId(req.user) : String(req.query.teamMemberId);
      if (!isId(requested)) return res.status(400).json({ message: 'Invalid team member' });
      if (scope && !scope.includes(requested)) return res.status(403).json({ message: 'You may only view your own or your team\'s attendance' });
      members = [requested];
    } else {
      members = scope;
    }

    const timeZone = await resolveOrgTimeZone();
    const now = zonedDayStart(new Date(), timeZone);
    const month = req.query.month !== undefined ? Number(req.query.month) : now.getUTCMonth() + 1;
    const year = req.query.year !== undefined ? Number(req.query.year) : now.getUTCFullYear();
    if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 1970 || year > 2200) {
      return res.status(400).json({ message: 'month (1-12) and year must be valid numbers' });
    }
    const memberFilter = members ? { teamMember: { $in: members } } : {};
    const [attendance, todayAttendance] = await Promise.all([
      Attendance.find({ ...memberFilter, date: { $gte: new Date(Date.UTC(year, month - 1, 1)), $lte: new Date(Date.UTC(year, month, 0)) } }).lean(),
      Attendance.find({ ...memberFilter, date: now }).lean(),
    ]);
    const sumHours = (rows: any[]) => rows.reduce((s, a) => s + (a.totalHours || 0), 0);
    const present = (a: any) => ['present', 'late', 'half-day', 'early_departure'].includes(a.status);
    res.json({
      totalDays: attendance.length,
      presentDays: countDaysPresent(attendance),
      lateDays: attendance.filter(a => a.status === 'late').length,
      halfDays: attendance.filter(a => a.status === 'half-day').length,
      totalHours: sumHours(attendance),
      averageHours: attendance.length ? sumHours(attendance) / attendance.length : 0,
      todayPresent: todayAttendance.filter(present).length,
      todayLate: todayAttendance.filter(a => a.status === 'late').length,
      todayTotalHours: sumHours(todayAttendance),
      todayAvgHours: todayAttendance.length ? sumHours(todayAttendance) / todayAttendance.length : 0,
    });
  } catch (error: any) {
    fail(res, error, 'Error fetching attendance stats');
  }
};

/* ------------------------------------------------------------------ *
 * Check-in and check-out
 * ------------------------------------------------------------------ */

export const checkIn = async (req: Request, res: Response) => {
  try {
    const { cardId, shift } = req.body ?? {};
    const workLocation = ['office', 'remote', 'wfh', 'field', 'client_site'].includes(req.body?.workLocation) ? req.body.workLocation : 'office';
    const { teamMemberId, onBehalfOfSomeoneElse } = await resolveAttendanceSubject(req);
    const memberId = String(teamMemberId);

    // Root's own arrival is approved on the spot: nobody above root would ever work the review.
    const rootDirectApproval = isRoot(req.user as any) && !onBehalfOfSomeoneElse;
    const gps = normalizeGpsLocation(req.body?.gpsLocation);
    const [timeZone, settings] = await Promise.all([resolveOrgTimeZone(), loadAttendanceSettings()]);
    const { schedule, shiftId } = await scheduleForMember(memberId, settings);

    // A client-supplied time is only honoured when an attendance editor records someone else's arrival.
    let cardEntryDate: Date | undefined;
    if (req.body?.cardEntryTime && onBehalfOfSomeoneElse && (isRoot(req.user) || holdsAllPermissions(req.user, ['create_attendance']))) {
      const parsed = parseDate(req.body.cardEntryTime);
      if (!parsed || parsed.getTime() > Date.now() + 5 * 60_000) return res.status(400).json({ message: 'Invalid cardEntryTime' });
      cardEntryDate = parsed;
    }
    const checkInTime = cardEntryDate ?? new Date();
    const evaluation = evaluateDay({ checkIn: checkInTime, schedule, timeZone });
    const day = evaluation.day;

    const existing = await Attendance.findOne({ teamMember: memberId, date: day }).select('checkIn').lean<{ checkIn?: Date }>();
    if (existing) {
      const at = existing.checkIn ? new Date(existing.checkIn).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone }) : 'earlier today';
      return res.status(409).json({ message: `This team member record was already checked in at ${at}.`, code: 'ALREADY_CHECKED_IN', teamMember: memberId, checkIn: existing.checkIn });
    }

    const location = await checkLocation(memberId, day, workLocation, gps);

    let approvalStatus: 'approved' | 'pending' = 'approved';
    let reviewReason: 'early_check_in' | 'late_check_in' | 'outside_geofence' | undefined;
    if (evaluation.punctuality === 'early' && settings.earlyCheckInRequiresReview) {
      approvalStatus = 'pending';
      reviewReason = 'early_check_in';
    } else if ((evaluation.punctuality === 'late' && settings.lateCheckInRequiresReview) || evaluation.punctuality === 'unscheduled') {
      approvalStatus = 'pending';
      reviewReason = 'late_check_in';
    }
    // An unverified location adds its own review; a verified one waives only that — never a timing review.
    if (!location.verified) {
      approvalStatus = 'pending';
      reviewReason = reviewReason ?? 'outside_geofence';
    }
    if (rootDirectApproval) {
      approvalStatus = 'approved';
      reviewReason = undefined;
    }

    const timingNote = {
      early: `Arrived early, before ${formatMinutes(schedule.fullDayOpens % 1440)}`,
      on_time: evaluation.startWindow === 'half_day' ? 'On time for a half day' : 'On time',
      late: `Arrived after ${formatMinutes(schedule.lateAfter % 1440)}`,
      unscheduled: 'Arrived outside both start windows',
    }[evaluation.punctuality];
    const noteParts = [location.note, `${timingNote} (${formatMinutes(evaluation.arrivalMinutes % 1440)} ${timeZone})`];
    if (rootDirectApproval) noteParts.push('Approved directly (root)');
    else if (approvalStatus === 'pending') noteParts.push('Pending review');

    const exceptions: any[] = [];
    if (!rootDirectApproval && evaluation.punctuality === 'early') {
      const reason = typeof req.body?.earlyCheckInReason === 'string' ? req.body.earlyCheckInReason.trim() : '';
      if (!reason) {
        return res.status(400).json({ message: 'You are checking in before the working day starts — a reason is required', code: 'EARLY_CHECK_IN_REASON_REQUIRED' });
      }
      exceptions.push({ type: 'early_check_in', reason: reason.slice(0, 1000), at: checkInTime, status: 'pending' });
    }

    let attendance;
    try {
      attendance = await Attendance.create({
        teamMember: memberId,
        date: day,
        checkIn: checkInTime,
        exceptions,
        cardEntryTime: cardEntryDate,
        cardId: typeof cardId === 'string' ? cardId.slice(0, 64) : undefined,
        entrySource: cardEntryDate ? 'card' : gps ? 'gps' : 'manual',
        approvalStatus,
        reviewReason,
        punctuality: evaluation.punctuality,
        startWindow: evaluation.startWindow,
        status: evaluation.status,
        totalHours: 0,
        breakTime: 0,
        shift: shiftId ?? (isId(shift) ? shift : undefined),
        workLocation,
        gpsLocation: gps,
        checkInLocationName: location.name,
        scheduledStart: scheduleStartInstant(day, timeZone, schedule),
        scheduledEnd: scheduleEndInstant(day, timeZone, schedule),
        notes: noteParts.join(' — '),
      });
    } catch (error: any) {
      // Two check-ins racing: the unique (teamMember, date) index lets exactly one through.
      if (error?.code === 11000) return res.status(409).json({ message: 'This team member record was already checked in today.', code: 'ALREADY_CHECKED_IN', teamMember: memberId });
      throw error;
    }
    await attendance.populate('teamMember', 'firstName lastName teamMemberId');

    if (reviewReason === 'late_check_in') {
      const name = await memberName(memberId);
      await tellUsers(await approverUserIds(memberId, 'attendance', 'approve_attendance'), {
        type: 'ATTENDANCE_REVIEW_REQUIRED',
        title: 'Late arrival awaiting review',
        message: `${name} checked in at ${formatMinutes(evaluation.arrivalMinutes % 1440)}, after ${formatMinutes(schedule.lateAfter % 1440)}. This day is awaiting your review.`,
        category: 'attendance',
      });
    }
    const payload = { attendanceId: String(attendance._id), teamMemberId: memberId, approvalStatus };
    await signal('attendance:checkin', payload, { category: 'attendance', memberId });
    await signal('attendance:updated', payload, { category: 'attendance', memberId });

    res.status(201).json({
      ...attendance.toObject(),
      locationVerified: location.verified,
      locationName: location.name,
      reviewReason,
      requiresReview: approvalStatus === 'pending',
    });
  } catch (error: any) {
    fail(res, error, 'Error checking in');
  }
};

export const checkOut = async (req: Request, res: Response) => {
  try {
    const { teamMemberId, onBehalfOfSomeoneElse } = await resolveAttendanceSubject(req);
    const memberId = String(teamMemberId);
    const rootClosingOwnDay = isRoot(req.user as any) && !onBehalfOfSomeoneElse;
    const gps = normalizeGpsLocation(req.body?.gpsLocation);
    const [timeZone, settings] = await Promise.all([resolveOrgTimeZone(), loadAttendanceSettings()]);

    let checkOutTime = new Date();
    let exitFromCard = false;
    if (req.body?.cardExitTime && onBehalfOfSomeoneElse && (isRoot(req.user) || holdsAllPermissions(req.user, ['create_attendance']))) {
      const parsed = parseDate(req.body.cardExitTime);
      if (!parsed || parsed.getTime() > Date.now() + 5 * 60_000) return res.status(400).json({ message: 'Invalid cardExitTime' });
      checkOutTime = parsed;
      exitFromCard = true;
    }

    // The latest day still open — a night shift checked in before midnight closes after it.
    const attendance = await Attendance.findOne({
      teamMember: memberId,
      checkOut: null,
      checkIn: { $gte: new Date(checkOutTime.getTime() - OPEN_RECORD_HOURS * HOUR_MS), $lt: checkOutTime },
    }).sort({ checkIn: -1 });
    if (!attendance) {
      const today = zonedDayStart(checkOutTime, timeZone);
      const closed = await Attendance.exists({ teamMember: memberId, date: today, checkOut: { $ne: null } });
      return closed
        ? res.status(400).json({ message: 'Already checked out today' })
        : res.status(404).json({ message: 'No open check-in found. If you forgot to check in, submit a regularization.' });
    }

    const { schedule } = await scheduleForMember(memberId, settings);
    const evaluation = evaluateDay({ checkIn: attendance.checkIn, checkOut: checkOutTime, breakMinutes: attendance.breakTime, schedule, timeZone });
    const plannedEnd = attendance.scheduledEnd ?? scheduleEndInstant(evaluation.day, timeZone, schedule);
    const lateDeparture = checkOutTime > plannedEnd;
    const earlyExit = checkOutTime < plannedEnd;

    if (!rootClosingOwnDay && lateDeparture) {
      const reason = typeof req.body?.lateCheckOutReason === 'string' ? req.body.lateCheckOutReason.trim() : '';
      if (!reason) return res.status(400).json({ message: 'You are checking out after the working day ends — a reason is required', code: 'LATE_CHECK_OUT_REASON_REQUIRED' });
      attendance.exceptions.push({ type: 'late_check_out', reason: reason.slice(0, 1000), at: checkOutTime, status: 'pending' } as any);
    }
    if (!rootClosingOwnDay && earlyExit) {
      const reason = typeof req.body?.earlyCheckOutReason === 'string' ? req.body.earlyCheckOutReason.trim() : '';
      if (!reason) return res.status(400).json({ message: 'You are checking out before the working day ends — a reason is required', code: 'EARLY_CHECK_OUT_REASON_REQUIRED' });
      attendance.exceptions.push({ type: 'early_check_out', reason: reason.slice(0, 1000), at: checkOutTime, status: 'pending' } as any);
    }

    attendance.checkOut = checkOutTime;
    if (gps) attendance.checkOutGpsLocation = gps as any;
    attendance.cardExitTime = exitFromCard ? checkOutTime : undefined;
    attendance.totalHours = evaluation.totalHours;
    attendance.startWindow = evaluation.startWindow;
    attendance.dayType = evaluation.dayType;
    if (evaluation.dayType === 'needs_review' && attendance.approvalStatus === 'approved' && !rootClosingOwnDay) {
      attendance.approvalStatus = 'pending';
      attendance.reviewReason = attendance.reviewReason ?? 'manual';
    }
    attendance.status = evaluation.dayType === 'half_day'
      ? 'half-day'
      : attendance.status === 'late' ? 'late' : earlyExit ? 'early_departure' : 'present';

    const saved = await Attendance.findOneAndUpdate(
      { _id: attendance._id, checkOut: null },
      { $set: {
        checkOut: attendance.checkOut,
        checkOutGpsLocation: attendance.checkOutGpsLocation,
        cardExitTime: attendance.cardExitTime,
        totalHours: attendance.totalHours,
        startWindow: attendance.startWindow,
        dayType: attendance.dayType,
        approvalStatus: attendance.approvalStatus,
        reviewReason: attendance.reviewReason,
        status: attendance.status,
        exceptions: attendance.exceptions,
      } },
      { new: true },
    ).populate('teamMember', 'firstName lastName teamMemberId');
    if (!saved) return res.status(400).json({ message: 'Already checked out today' });

    await notifyWorkHours(memberId, saved.totalHours, saved.date, settings);
    const payload = { attendanceId: String(saved._id), teamMemberId: memberId, approvalStatus: saved.approvalStatus };
    await signal('attendance:checkout', payload, { category: 'attendance', memberId });
    await signal('attendance:updated', payload, { category: 'attendance', memberId });
    res.json(saved);
  } catch (error: any) {
    fail(res, error, 'Error checking out');
  }
};

/* ------------------------------------------------------------------ *
 * Manual entry by attendance editors
 * ------------------------------------------------------------------ */

/**
 * Fill hours, day type and status from the times. An editor's explicit
 * half-day or absent is a judgement kept as given; present / late / early
 * departure follow from the times so the record cannot contradict itself.
 */
function applyTimes(record: any, params: { checkIn: Date | null; checkOut: Date | null; status?: string; schedule: WorkSchedule; timeZone: string; day: Date }) {
  const { status, schedule, timeZone, day } = params;
  if (status === 'absent') {
    record.checkIn = zonedDayStartInstant(day, timeZone);
    record.checkOut = undefined;
    record.totalHours = 0;
    record.dayType = undefined;
    record.punctuality = undefined;
    record.startWindow = undefined;
    record.status = 'absent';
    return;
  }
  const checkIn = params.checkIn;
  if (!checkIn) throw new AttendanceRequestError('A check-in time is required unless the day is marked absent');
  const checkOut = params.checkOut;
  if (checkOut && checkOut <= checkIn) throw new AttendanceRequestError('Check-out must be after check-in');
  if (checkOut && checkOut.getTime() - checkIn.getTime() > OPEN_RECORD_HOURS * HOUR_MS) throw new AttendanceRequestError(`A day cannot run longer than ${OPEN_RECORD_HOURS} hours`);
  const evaluation = evaluateDay({ checkIn, checkOut, breakMinutes: record.breakTime ?? 0, schedule, timeZone });
  record.checkIn = checkIn;
  record.checkOut = checkOut ?? undefined;
  record.totalHours = evaluation.totalHours;
  record.punctuality = evaluation.punctuality;
  record.startWindow = evaluation.startWindow;
  if (status === 'half-day') {
    record.status = 'half-day';
    record.dayType = 'half_day';
  } else {
    record.status = evaluation.status;
    record.dayType = checkOut ? (evaluation.dayType === 'needs_review' ? (evaluation.totalHours >= schedule.halfDayHours ? 'half_day' : 'needs_review') : evaluation.dayType) : undefined;
    if (record.dayType === 'half_day') record.status = 'half-day';
  }
}

function describeChange(record: any, timeZone: string): string {
  const t = (d?: Date) => (d ? new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone }) : '—');
  return `${record.status}; in ${t(record.checkIn)}, out ${t(record.checkOut)}; ${Number(record.totalHours || 0).toFixed(2)} h`;
}

export const markAttendance = async (req: Request, res: Response) => {
  try {
    const body = pickFields(req.body, ['teamMember', 'date', 'status', 'checkIn', 'checkOut', 'notes', 'reason']);
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 1000) : '';
    if (!reason) return res.status(400).json({ message: 'A reason is required for a manual entry' });
    if (!isId(body.teamMember)) return res.status(400).json({ message: 'Choose a team member' });
    if (!(ATTENDANCE_STATUSES as readonly string[]).includes(body.status)) return res.status(400).json({ message: `status must be one of: ${ATTENDANCE_STATUSES.join(', ')}` });
    if (!(await TeamMember.exists({ _id: body.teamMember }))) return res.status(404).json({ message: 'Team member not found' });
    if (!(await canViewMember(req.user, 'attendance', body.teamMember))) return res.status(403).json({ message: 'You may only enter attendance for your own team' });
    const own = await refuseOwnRecord(req.user, body.teamMember);
    if (own) return res.status(403).json({ message: own });

    const timeZone = await resolveOrgTimeZone();
    const day = parseDay(body.date, timeZone);
    if (!day) return res.status(400).json({ message: 'date must be YYYY-MM-DD' });
    if (day > zonedDayStart(new Date(), timeZone)) return res.status(400).json({ message: 'Attendance cannot be entered for a future day' });
    if (body.status === 'absent' && (body.checkIn || body.checkOut)) return res.status(400).json({ message: 'An absent day has no check-in or check-out times' });

    const { checkIn, checkOut } = readTimes(day, body.checkIn, body.checkOut, timeZone);
    if (checkOut && checkOut > new Date()) return res.status(400).json({ message: 'Check-out cannot be in the future' });
    const { schedule } = await scheduleForMember(body.teamMember);

    let record = await Attendance.findOne({ teamMember: body.teamMember, date: day });
    const created = !record;
    if (!record) record = new Attendance({ teamMember: body.teamMember, date: day, breakTime: 0, exceptions: [], changeLog: [] });
    applyTimes(record, { checkIn, checkOut, status: body.status, schedule, timeZone, day });
    record.entrySource = 'manual';
    record.approvalStatus = record.status === 'absent' ? 'rejected' : 'approved';
    record.approvedBy = req.user._id;
    record.approvedAt = new Date();
    record.scheduledStart = scheduleStartInstant(day, timeZone, schedule);
    record.scheduledEnd = scheduleEndInstant(day, timeZone, schedule);
    if (typeof body.notes === 'string') record.notes = body.notes.trim().slice(0, 2000);
    record.changeLog.push({ by: req.user._id, at: new Date(), action: 'mark', reason, summary: describeChange(record, timeZone) } as any);
    await record.save();
    await record.populate('teamMember', 'firstName lastName teamMemberId');

    if (!created) {
      await tellMember(body.teamMember, {
        type: 'ATTENDANCE_REVIEW_RESOLVED',
        title: 'Your attendance was updated',
        message: `Your attendance for ${day.toISOString().slice(0, 10)} was entered by an attendance editor: ${describeChange(record, timeZone)}. Reason: ${reason}`,
        category: 'attendance',
      });
    }
    const payload = { attendanceId: String(record._id), teamMemberId: String(body.teamMember) };
    await signal('attendance:marked', payload, { category: 'attendance', memberId: body.teamMember });
    await signal('attendance:updated', payload, { category: 'attendance', memberId: body.teamMember });
    res.json(record);
  } catch (error: any) {
    fail(res, error, 'Error marking attendance');
  }
};

export const updateAttendance = async (req: Request, res: Response) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: 'Invalid attendance id' });
    const body = pickFields(req.body, ['status', 'checkIn', 'checkOut', 'notes', 'reason']);
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 1000) : '';
    if (!reason) return res.status(400).json({ message: 'A reason is required to change attendance' });
    if (body.status !== undefined && !(ATTENDANCE_STATUSES as readonly string[]).includes(body.status)) {
      return res.status(400).json({ message: `status must be one of: ${ATTENDANCE_STATUSES.join(', ')}` });
    }

    const record = await Attendance.findById(req.params.id);
    if (!record) return res.status(404).json({ message: 'Attendance record not found' });
    if (!(await canViewMember(req.user, 'attendance', idOf(record.teamMember)))) return res.status(403).json({ message: 'You may only change attendance for your own team' });
    const own = await refuseOwnRecord(req.user, record.teamMember);
    if (own) return res.status(403).json({ message: own });

    const timeZone = await resolveOrgTimeZone();
    const status = body.status ?? record.status;
    if (status === 'absent' && (body.checkIn || body.checkOut)) return res.status(400).json({ message: 'An absent day has no check-in or check-out times' });
    const times = readTimes(record.date, body.checkIn, body.checkOut, timeZone);
    const checkIn = times.checkIn ?? (record.status === 'absent' ? null : record.checkIn);
    let checkOut = body.checkOut !== undefined ? times.checkOut : record.checkOut ?? null;
    if (checkIn && checkOut && checkOut <= checkIn && body.checkOut === undefined) checkOut = null;
    if (checkOut && checkOut > new Date()) return res.status(400).json({ message: 'Check-out cannot be in the future' });

    const { schedule } = await scheduleForMember(record.teamMember);
    applyTimes(record, { checkIn, checkOut, status, schedule, timeZone, day: record.date });
    if (typeof body.notes === 'string') record.notes = body.notes.trim().slice(0, 2000);
    record.entrySource = record.entrySource === 'system' ? 'manual' : record.entrySource;
    record.approvalStatus = record.status === 'absent' ? 'rejected' : 'approved';
    record.approvedBy = req.user._id;
    record.approvedAt = new Date();
    record.changeLog.push({ by: req.user._id, at: new Date(), action: 'update', reason, summary: describeChange(record, timeZone) } as any);
    await record.save();
    await record.populate('teamMember', 'firstName lastName teamMemberId');

    await tellMember(record.teamMember, {
      type: 'ATTENDANCE_REVIEW_RESOLVED',
      title: 'Your attendance was changed',
      message: `Your attendance for ${record.date.toISOString().slice(0, 10)} was changed: ${describeChange(record, timeZone)}. Reason: ${reason}`,
      category: 'attendance',
    });
    await signal('attendance:updated', { attendanceId: String(record._id), teamMemberId: idOf(record.teamMember) }, { category: 'attendance', memberId: record.teamMember });
    res.json(record);
  } catch (error: any) {
    fail(res, error, 'Error updating attendance');
  }
};

export const deleteAttendance = async (req: Request, res: Response) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: 'Invalid attendance id' });
    const record = await Attendance.findById(req.params.id).select('teamMember date').lean<any>();
    if (!record) return res.status(404).json({ message: 'Attendance record not found' });
    if (!(await canViewMember(req.user, 'attendance', record.teamMember))) return res.status(403).json({ message: 'You may only delete attendance for your own team' });
    const own = await refuseOwnRecord(req.user, record.teamMember);
    if (own) return res.status(403).json({ message: own });
    await Attendance.deleteOne({ _id: record._id });
    logger.info(`Attendance ${record._id} for ${record.teamMember} on ${new Date(record.date).toISOString().slice(0, 10)} deleted by user ${req.user._id}`);
    await signal('attendance:deleted', { attendanceId: String(record._id) }, { category: 'attendance', memberId: record.teamMember });
    await signal('attendance:updated', { deleted: String(record._id) }, { category: 'attendance', memberId: record.teamMember });
    res.json({ message: 'Attendance record deleted successfully' });
  } catch (error: any) {
    fail(res, error, 'Error deleting attendance');
  }
};

/* ------------------------------------------------------------------ *
 * Decisions
 * ------------------------------------------------------------------ */

/** The record, if the caller may decide it: the member's manager or an org-wide approver, never the member. */
async function loadDecidable(req: Request, res: Response) {
  if (!isId(req.params.id)) { res.status(400).json({ message: 'Invalid attendance id' }); return null; }
  const record = await Attendance.findById(req.params.id).select('teamMember date approvalStatus exceptions').lean<any>();
  if (!record) { res.status(404).json({ message: 'Attendance record not found' }); return null; }
  const check = await canDecideFor(req.user, { domain: 'attendance', approvePermission: 'approve_attendance', subjectMemberId: record.teamMember });
  if (!check.ok) { res.status(check.status ?? 403).json({ message: check.message }); return null; }
  return record;
}

export const approveAttendance = async (req: Request, res: Response) => {
  try {
    const record = await loadDecidable(req, res);
    if (!record) return;
    const updated: any = await transition(Attendance, req.params.id, 'pending', {
      $set: { approvalStatus: 'approved', approvedBy: req.user._id, approvedAt: new Date() },
      $unset: { rejectionReason: 1 },
    }, { field: 'approvalStatus' });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);
    await updated.populate('teamMember', 'firstName lastName teamMemberId');
    await tellMember(record.teamMember, { type: 'ATTENDANCE_REVIEW_RESOLVED', title: 'Attendance approved', message: `Your attendance for ${new Date(record.date).toISOString().slice(0, 10)} was approved.`, category: 'attendance' });
    const payload = { attendanceId: String(updated._id), approvalStatus: 'approved' };
    await signal('attendance:approved', payload, { category: 'attendance', memberId: record.teamMember });
    await signal('attendance:updated', payload, { category: 'attendance', memberId: record.teamMember });
    res.json(updated);
  } catch (error: any) {
    fail(res, error, 'Error approving attendance');
  }
};

export const rejectAttendance = async (req: Request, res: Response) => {
  try {
    const rejectionReason = typeof req.body?.rejectionReason === 'string' ? req.body.rejectionReason.trim().slice(0, 1000) : '';
    if (!rejectionReason) return res.status(400).json({ message: 'A reason is required to reject attendance' });
    const record = await loadDecidable(req, res);
    if (!record) return;
    const updated: any = await transition(Attendance, req.params.id, 'pending', {
      $set: { approvalStatus: 'rejected', approvedBy: req.user._id, approvedAt: new Date(), rejectionReason },
    }, { field: 'approvalStatus' });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);
    await updated.populate('teamMember', 'firstName lastName teamMemberId');
    await tellMember(record.teamMember, { type: 'ATTENDANCE_REVIEW_RESOLVED', title: 'Attendance rejected', message: `Your attendance for ${new Date(record.date).toISOString().slice(0, 10)} was rejected: ${rejectionReason}`, category: 'attendance' });
    const payload = { attendanceId: String(updated._id), approvalStatus: 'rejected' };
    await signal('attendance:rejected', payload, { category: 'attendance', memberId: record.teamMember });
    await signal('attendance:updated', payload, { category: 'attendance', memberId: record.teamMember });
    res.json(updated);
  } catch (error: any) {
    fail(res, error, 'Error rejecting attendance');
  }
};

export const resolveAttendanceReview = async (req: Request, res: Response) => {
  try {
    const { resolution } = req.body ?? {};
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 1000) : '';
    const settings = await loadAttendanceSettings();
    if (typeof resolution !== 'string' || !settings.reviewDayTypeOptions.includes(resolution)) {
      return res.status(400).json({ message: `Invalid resolution. Allowed values: ${settings.reviewDayTypeOptions.join(', ')}` });
    }
    if (resolution === 'absent' && !notes) return res.status(400).json({ message: 'A reason is required when marking the day absent' });
    const record = await loadDecidable(req, res);
    if (!record) return;

    const decidedAt = new Date();
    const set: Record<string, unknown> = { reviewResolution: resolution, reviewedBy: req.user._id, reviewedAt: decidedAt, approvedBy: req.user._id, approvedAt: decidedAt };
    if (notes) set.reviewNotes = notes;
    if (resolution === 'half_day') Object.assign(set, { approvalStatus: 'approved', status: 'half-day', dayType: 'half_day' });
    else if (resolution === 'absent') Object.assign(set, { approvalStatus: 'rejected', status: 'absent', rejectionReason: notes });
    else Object.assign(set, { approvalStatus: 'approved', dayType: 'full_day' });

    const updated: any = await transition(Attendance, req.params.id, 'pending', {
      $set: set,
      $push: { changeLog: { by: req.user._id, at: decidedAt, action: 'review', reason: notes || undefined, summary: `Reviewed as ${resolution.replace('_', ' ')}` } },
    }, { field: 'approvalStatus' });
    if (!updated) return res.status(409).json({ ...TRANSITION_CONFLICT, message: 'This attendance record is not awaiting review' });
    await updated.populate('teamMember', 'firstName lastName teamMemberId');
    await updated.populate('approvedBy', 'name');

    await tellMember(record.teamMember, {
      type: 'ATTENDANCE_REVIEW_RESOLVED',
      title: 'Attendance Review Completed',
      message: `Your attendance for ${new Date(record.date).toISOString().slice(0, 10)} was reviewed and marked as ${resolution.replace('_', ' ')}.${notes ? ` ${notes}` : ''}`,
      category: 'attendance',
    });
    await signal('attendance:review-resolved', { attendanceId: String(updated._id), approvalStatus: updated.approvalStatus, resolution }, { category: 'attendance', memberId: record.teamMember });
    res.json(updated);
  } catch (error: any) {
    fail(res, error, 'Error resolving attendance review');
  }
};

/** Pending days the caller may decide — never their own. */
export const getPendingApprovals = async (req: Request, res: Response) => {
  try {
    const scope = await decidableMemberIds(req.user, 'attendance', 'approve_attendance');
    const own = await callerMemberId(req.user);
    const filter: Record<string, any> = { approvalStatus: 'pending' };
    if (scope) {
      const ids = scope.filter(id => id !== own);
      if (ids.length === 0) return res.json([]);
      filter.teamMember = { $in: ids };
    } else if (own) {
      filter.teamMember = { $ne: own };
    }
    res.json(await Attendance.find(filter).populate('teamMember', 'firstName lastName teamMemberId').sort({ date: -1 }).limit(MAX_PAGE_SIZE));
  } catch (error: any) {
    fail(res, error, 'Error fetching pending approvals');
  }
};

/** Working-hours exceptions (early in, early/late out), one row per exception, for members the caller may decide. */
export const getAttendanceExceptions = async (req: Request, res: Response) => {
  try {
    const status = String(req.query.status ?? 'pending');
    if (!['pending', 'approved', 'rejected', 'all'].includes(status)) return res.status(400).json({ success: false, message: 'Invalid status' });
    const scope = await decidableMemberIds(req.user, 'attendance', 'approve_attendance');
    const own = await callerMemberId(req.user);
    const match: Record<string, any> = { 'exceptions.0': { $exists: true } };
    if (status !== 'all') match['exceptions.status'] = status;
    if (scope) {
      const ids = scope.filter(id => id !== own);
      if (ids.length === 0) return res.json({ success: true, data: [] });
      match.teamMember = { $in: ids };
    } else if (own) {
      match.teamMember = { $ne: own };
    }
    const records = await Attendance.find(match)
      .populate('teamMember', 'firstName lastName teamMemberId department')
      .populate('exceptions.reviewedBy', 'name email')
      .sort({ date: -1 })
      .limit(MAX_PAGE_SIZE)
      .lean();
    const rows = records.flatMap((record: any) =>
      (record.exceptions || [])
        .map((exception: any, index: number) => ({ ...exception, index }))
        .filter((exception: any) => status === 'all' || exception.status === status)
        .map((exception: any) => ({ attendanceId: record._id, date: record.date, teamMember: record.teamMember, ...exception })),
    );
    res.json({ success: true, data: rows });
  } catch (error: any) {
    logger.error('Error fetching attendance exceptions', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error fetching attendance exceptions' });
  }
};

/** Decide one exception; addressed by its position, which is stable because exceptions are only appended. */
export const decideAttendanceException = async (req: Request, res: Response) => {
  try {
    const { decision } = req.body ?? {};
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 1000) : '';
    const index = Number(req.params.index);
    if (decision !== 'approved' && decision !== 'rejected') return res.status(400).json({ success: false, message: "decision must be 'approved' or 'rejected'" });
    if (decision === 'rejected' && !note) return res.status(400).json({ success: false, message: 'A reason is required to reject' });
    const record = await loadDecidable(req, res);
    if (!record) return;
    if (!Number.isInteger(index) || index < 0 || !record.exceptions?.[index]) return res.status(404).json({ success: false, message: 'Exception not found' });

    const reviewedAt = new Date();
    const updated: any = await transition(Attendance, req.params.id, 'pending', {
      $set: {
        [`exceptions.${index}.status`]: decision,
        [`exceptions.${index}.reviewedBy`]: req.user._id,
        [`exceptions.${index}.reviewedAt`]: reviewedAt,
        ...(note ? { [`exceptions.${index}.decisionNote`]: note } : {}),
      },
    }, { field: `exceptions.${index}.status` });
    if (!updated) return res.status(409).json({ success: false, ...TRANSITION_CONFLICT });

    const ownerUserId = await userIdOfMember(record.teamMember);
    await tellUsers([ownerUserId], {
      type: 'ATTENDANCE_REVIEW_RESOLVED',
      title: `Working-hours request ${decision}`,
      message: `Your ${String(record.exceptions[index].type).replace(/_/g, ' ')} on ${new Date(record.date).toISOString().slice(0, 10)} was ${decision}${note ? `: ${note}` : '.'}`,
      category: 'attendance',
    });
    await signal('attendance:exceptionDecided', { attendanceId: String(record._id), index, status: decision }, { category: 'attendance', memberId: record.teamMember });
    res.json({ success: true, data: updated.exceptions[index] });
  } catch (error: any) {
    logger.error('Error deciding attendance exception', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error deciding attendance exception' });
  }
};
