/**
 * Regularization: a member asks for a past day's attendance to be corrected —
 * a forgotten check-in or check-out, a wrong time, or a day on duty away from
 * any fence. Nothing changes until the member's manager or an org-wide
 * approver (never the member) approves it; approval writes the day.
 */
import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Attendance from '../models/Attendance';
import AttendanceRegularization, { REGULARIZATION_TYPES } from '../models/AttendanceRegularization';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import { parseHHmm, scheduleEndInstant, scheduleStartInstant, zonedDayStart, zonedInstantAt } from '../constants/workingHours';
import { pickFields } from '../utils/pickFields';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import { logger } from '../utils/logger';
import { approverUserIds, callerMemberId, canDecideFor, decidableMemberIds } from '../services/timeAccessService';
import { evaluateDay, OPEN_RECORD_HOURS, scheduleForMember } from '../services/attendanceLifecycleService';
import { memberName, signal, tellMember, tellUsers } from '../services/timeNotifications';

const isId = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);
const DAY_MS = 86_400_000;
/** How far back a day can be regularized. */
const WINDOW_DAYS = 30;

const dayKey = (d: Date) => d.toISOString().slice(0, 10);

export const createRegularization = async (req: Request, res: Response) => {
  try {
    const own = await callerMemberId(req.user);
    if (!own) return res.status(403).json({ message: 'No team member record is linked to your account' });
    const body = pickFields(req.body, ['date', 'type', 'checkIn', 'checkOut', 'reason']);
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 1000) : '';
    if (!reason) return res.status(400).json({ message: 'A reason is required' });
    if (!REGULARIZATION_TYPES.includes(body.type)) return res.status(400).json({ message: `type must be one of: ${REGULARIZATION_TYPES.join(', ')}` });
    if (typeof body.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.date)) return res.status(400).json({ message: 'date must be YYYY-MM-DD' });
    const [y, m, d] = body.date.split('-').map(Number);
    const day = new Date(Date.UTC(y, m - 1, d));
    if (dayKey(day) !== body.date) return res.status(400).json({ message: 'date is not a real calendar day' });

    const timeZone = await resolveOrgTimeZone();
    const today = zonedDayStart(new Date(), timeZone);
    if (day > today) return res.status(400).json({ message: 'Only a day that has already started can be regularized' });
    if (day.getTime() < today.getTime() - WINDOW_DAYS * DAY_MS) return res.status(400).json({ message: `Only the last ${WINDOW_DAYS} days can be regularized; ask HR for anything older` });

    for (const field of ['checkIn', 'checkOut'] as const) {
      if (body[field] !== undefined && body[field] !== '' && parseHHmm(body[field]) === null) return res.status(400).json({ message: `${field} must be HH:mm` });
    }
    const needsIn = body.type === 'missed_check_in' || body.type === 'on_duty';
    const needsOut = body.type === 'missed_check_out' || body.type === 'on_duty';
    if (needsIn && !body.checkIn) return res.status(400).json({ message: 'Give the check-in time' });
    if (needsOut && !body.checkOut) return res.status(400).json({ message: 'Give the check-out time' });
    if (body.type === 'wrong_time' && !body.checkIn && !body.checkOut) return res.status(400).json({ message: 'Give the corrected check-in or check-out time' });

    const existing = await Attendance.findOne({ teamMember: own, date: day }).select('checkIn checkOut status').lean<any>();
    const requestedCheckIn = body.checkIn ? zonedInstantAt(day, body.checkIn, timeZone) : undefined;
    let requestedCheckOut = body.checkOut ? zonedInstantAt(day, body.checkOut, timeZone) : undefined;
    const effectiveIn = requestedCheckIn ?? (existing?.status !== 'absent' ? existing?.checkIn : undefined);
    if (!effectiveIn) return res.status(400).json({ message: 'There is no check-in on that day — give the check-in time too' });
    if (requestedCheckOut && requestedCheckOut <= new Date(effectiveIn)) requestedCheckOut = new Date(requestedCheckOut.getTime() + DAY_MS);
    if (requestedCheckOut) {
      const span = requestedCheckOut.getTime() - new Date(effectiveIn).getTime();
      if (span > OPEN_RECORD_HOURS * 3_600_000) return res.status(400).json({ message: `A day cannot run longer than ${OPEN_RECORD_HOURS} hours` });
      if (requestedCheckOut > new Date()) return res.status(400).json({ message: 'Check-out cannot be in the future' });
    }
    if (requestedCheckIn && requestedCheckIn > new Date()) return res.status(400).json({ message: 'Check-in cannot be in the future' });

    if (await AttendanceRegularization.exists({ teamMember: own, date: day, status: 'pending' })) {
      return res.status(409).json({ message: 'You already have a pending regularization for that day' });
    }

    const request = await AttendanceRegularization.create({
      teamMember: own,
      date: day,
      type: body.type,
      requestedCheckIn,
      requestedCheckOut,
      reason,
      status: 'pending',
      requestedBy: req.user._id,
    });

    const name = await memberName(own);
    await tellUsers(await approverUserIds(own, 'attendance', 'approve_attendance'), {
      type: 'ATTENDANCE_REVIEW_REQUIRED',
      title: 'Attendance regularization awaiting your approval',
      message: `${name} asked to regularize ${body.date} (${String(body.type).replace(/_/g, ' ')}): ${reason.slice(0, 200)}`,
      category: 'attendance',
    });
    await signal('attendance:regularization', { regularizationId: String(request._id), status: 'pending' }, { category: 'attendance', memberId: own });
    res.status(201).json(request);
  } catch (error: any) {
    logger.error('Error creating regularization', { error: error?.message });
    res.status(500).json({ message: 'Error creating regularization' });
  }
};

/** ?scope=mine (default) — your own requests; ?scope=team — requests you may decide. */
export const listRegularizations = async (req: Request, res: Response) => {
  try {
    const own = await callerMemberId(req.user);
    const filter: Record<string, any> = {};
    if (req.query.scope === 'team') {
      const scope = await decidableMemberIds(req.user, 'attendance', 'approve_attendance');
      if (scope) {
        const ids = scope.filter(id => id !== own);
        if (ids.length === 0) return res.json([]);
        filter.teamMember = { $in: ids };
      } else if (own) {
        filter.teamMember = { $ne: own };
      }
    } else {
      if (!own) return res.json([]);
      filter.teamMember = own;
    }
    if (['pending', 'approved', 'rejected', 'cancelled'].includes(String(req.query.status))) filter.status = String(req.query.status);
    const rows = await AttendanceRegularization.find(filter)
      .populate('teamMember', 'firstName lastName teamMemberId')
      .populate('decidedBy', 'name')
      .sort({ createdAt: -1 })
      .limit(500);
    res.json(rows);
  } catch (error: any) {
    logger.error('Error listing regularizations', { error: error?.message });
    res.status(500).json({ message: 'Error fetching regularizations' });
  }
};

export const decideRegularization = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const decision = req.body?.decision;
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 1000) : '';
    if (!isId(id)) return res.status(400).json({ message: 'Invalid id' });
    if (decision !== 'approved' && decision !== 'rejected') return res.status(400).json({ message: "decision must be 'approved' or 'rejected'" });
    if (decision === 'rejected' && !note) return res.status(400).json({ message: 'A reason is required to reject a regularization' });

    const request = await AttendanceRegularization.findById(id).lean<any>();
    if (!request) return res.status(404).json({ message: 'Regularization not found' });
    const check = await canDecideFor(req.user, { domain: 'attendance', approvePermission: 'approve_attendance', subjectMemberId: request.teamMember });
    if (!check.ok) return res.status(check.status ?? 403).json({ message: check.message });

    const timeZone = await resolveOrgTimeZone();
    const decidedAt = new Date();
    let updated: any = null;
    let attendanceId: string | null = null;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        updated = await transition(AttendanceRegularization, id, 'pending', {
          $set: { status: decision, decidedBy: req.user._id, decidedAt, ...(note ? { decisionNote: note } : {}) },
        }, { session });
        if (!updated || decision !== 'approved') return;

        const { schedule } = await scheduleForMember(updated.teamMember);
        let record = await Attendance.findOne({ teamMember: updated.teamMember, date: updated.date }).session(session);
        if (!record) {
          record = new Attendance({ teamMember: updated.teamMember, date: updated.date, breakTime: 0, exceptions: [], changeLog: [], workLocation: updated.type === 'on_duty' ? 'field' : 'office' });
        }
        const checkIn: Date = updated.requestedCheckIn ?? (record.status !== 'absent' ? record.checkIn : undefined);
        const checkOut: Date | undefined = updated.requestedCheckOut ?? record.checkOut ?? undefined;
        if (!checkIn) throw new Error('REGULARIZATION_NO_CHECK_IN');
        const evaluation = evaluateDay({ checkIn, checkOut, breakMinutes: record.breakTime ?? 0, schedule, timeZone });
        record.checkIn = checkIn;
        record.checkOut = checkOut;
        record.totalHours = evaluation.totalHours;
        record.punctuality = evaluation.punctuality;
        record.startWindow = evaluation.startWindow;
        record.status = evaluation.status;
        record.dayType = checkOut ? (evaluation.dayType === 'needs_review' && evaluation.totalHours >= schedule.halfDayHours ? 'half_day' : evaluation.dayType) : undefined;
        if (record.dayType === 'half_day') record.status = 'half-day';
        record.entrySource = 'manual';
        record.approvalStatus = 'approved';
        record.approvedBy = req.user._id;
        record.approvedAt = decidedAt;
        record.reviewReason = undefined;
        record.autoClosed = false;
        record.regularization = updated._id;
        record.scheduledStart = record.scheduledStart ?? scheduleStartInstant(updated.date, timeZone, schedule);
        record.scheduledEnd = record.scheduledEnd ?? scheduleEndInstant(updated.date, timeZone, schedule);
        const regularized = `Regularized: ${String(updated.type).replace(/_/g, ' ')}`;
        record.notes = record.notes ? `${record.notes} — ${regularized}` : regularized;
        record.changeLog.push({ by: req.user._id, at: decidedAt, action: 'regularize', reason: updated.reason, summary: regularized } as any);
        await record.save({ session });
        attendanceId = String(record._id);
        await AttendanceRegularization.updateOne({ _id: updated._id }, { $set: { attendance: record._id } }, { session });
      });
    } catch (error: any) {
      if (error?.message === 'REGULARIZATION_NO_CHECK_IN') return res.status(400).json({ message: 'That day has no check-in to correct; the request must give one' });
      throw error;
    } finally {
      await session.endSession();
    }
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);

    await tellMember(updated.teamMember, {
      type: 'ATTENDANCE_REVIEW_RESOLVED',
      title: `Regularization ${decision}`,
      message: `Your regularization for ${dayKey(new Date(updated.date))} was ${decision}${note ? `: ${note}` : '.'}`,
      category: 'attendance',
    });
    await signal('attendance:regularization', { regularizationId: id, status: decision }, { category: 'attendance', memberId: updated.teamMember });
    if (attendanceId) await signal('attendance:updated', { attendanceId }, { category: 'attendance', memberId: updated.teamMember });
    await updated.populate('teamMember', 'firstName lastName teamMemberId');
    res.json(updated);
  } catch (error: any) {
    logger.error('Error deciding regularization', { error: error?.message });
    res.status(500).json({ message: 'Error deciding regularization' });
  }
};

export const cancelRegularization = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!isId(id)) return res.status(400).json({ message: 'Invalid id' });
    const own = await callerMemberId(req.user);
    const request = await AttendanceRegularization.findById(id).select('teamMember').lean<any>();
    if (!request) return res.status(404).json({ message: 'Regularization not found' });
    if (!own || String(request.teamMember) !== own) return res.status(403).json({ message: 'You can only withdraw your own request' });
    const updated = await transition(AttendanceRegularization, id, 'pending', { $set: { status: 'cancelled' } });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);
    await signal('attendance:regularization', { regularizationId: id, status: 'cancelled' }, { category: 'attendance', memberId: own });
    res.json(updated);
  } catch (error: any) {
    logger.error('Error cancelling regularization', { error: error?.message });
    res.status(500).json({ message: 'Error cancelling regularization' });
  }
};
