/**
 * How many Time & Attendance requests are waiting on the caller, per queue —
 * for the approvals hub and the dashboard badge. Each count uses the same
 * scope as the queue it summarises, and never counts the caller's own
 * requests.
 */
import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Leave from '../models/Leave';
import Attendance from '../models/Attendance';
import AttendanceRegularization from '../models/AttendanceRegularization';
import Overtime from '../models/Overtime';
import CompOff from '../models/CompOff';
import WFHRequest from '../models/WFHRequest';
import LeaveTransfer from '../models/LeaveTransfer';
import { callerMemberId, decidableMemberIds, isOrgWideApprover } from '../services/timeAccessService';
import { logger } from '../utils/logger';

type Scope = string[] | null;

/** A member filter for a decidable scope, excluding the caller. Null when nothing is decidable. */
function memberFilter(scope: Scope, own: string | null): Record<string, unknown> | null {
  if (scope === null) return own ? { $ne: new mongoose.Types.ObjectId(own) } : { $exists: true };
  const ids = scope.filter(id => id !== own);
  return ids.length ? { $in: ids.map(id => new mongoose.Types.ObjectId(id)) } : null;
}

const countWhere = async (model: mongoose.Model<any>, scope: Scope, own: string | null, extra: Record<string, unknown>) => {
  const teamMember = memberFilter(scope, own);
  return teamMember ? model.countDocuments({ ...extra, teamMember }) : 0;
};

export const getPendingCounts = async (req: Request, res: Response) => {
  try {
    const own = await callerMemberId(req.user);
    const ownId = own ? new mongoose.Types.ObjectId(own) : null;

    const [attendanceScope, overtimeScope, compOffScope] = await Promise.all([
      decidableMemberIds(req.user, 'attendance', 'approve_attendance'),
      decidableMemberIds(req.user, 'attendance', 'approve_overtime'),
      decidableMemberIds(req.user, 'leave', ['approve_comp_off', 'approve_leave']),
    ]);
    const orgWideLeave = isOrgWideApprover(req.user, 'leave', 'approve_leave');

    // Leave: an org-wide approver may decide any step of anyone else's request; everyone
    // else only the requests whose current step names them.
    const leaveQuery: Record<string, unknown> = {
      status: 'pending',
      ...(ownId ? { teamMember: { $ne: ownId } } : {}),
      ...(orgWideLeave ? {} : {
        $expr: { $eq: [{ $arrayElemAt: ['$approvalWorkflow.approver', '$currentApprovalLevel'] }, ownId] },
      }),
    };

    const [leave, attendanceReview, exceptions, regularizations, overtime, compOff, wfh, leaveDonations] = await Promise.all([
      ownId || orgWideLeave ? Leave.countDocuments(leaveQuery) : 0,
      countWhere(Attendance, attendanceScope, own, { approvalStatus: 'pending' }),
      countWhere(Attendance, attendanceScope, own, { exceptions: { $elemMatch: { status: 'pending' } } }),
      countWhere(AttendanceRegularization, attendanceScope, own, { status: 'pending' }),
      countWhere(Overtime, overtimeScope, own, { status: 'pending' }),
      countWhere(CompOff, compOffScope, own, { status: 'pending' }),
      countWhere(WFHRequest, attendanceScope, own, { status: 'pending' }),
      orgWideLeave
        ? LeaveTransfer.countDocuments({ status: 'pending', ...(ownId ? { donor: { $ne: ownId }, recipient: { $ne: ownId } } : {}) })
        : 0,
    ]);

    const counts = { leave, attendanceReview, exceptions, regularizations, overtime, compOff, wfh, leaveDonations };
    const total = Object.values(counts).reduce((s, n) => s + n, 0);
    res.json({ success: true, data: { ...counts, total } });
  } catch (error: any) {
    logger.error('Error counting pending time approvals', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error counting pending approvals' });
  }
};
