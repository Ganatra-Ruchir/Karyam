import { Request, Response } from 'express';
import mongoose from 'mongoose';
import TrainingProgram from '../models/TrainingProgram';
import CourseEnrollment, { ICourseEnrollment } from '../models/CourseEnrollment';
import Certification from '../models/Certification';
import SkillGap from '../models/SkillGap';
import TeamMember from '../models/TeamMember';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import { zonedDayStart } from '../constants/workingHours';
import type { PermissionName } from '../constants/permissions';
import { parseDate } from '../utils/parseDate';
import { holdsAllPermissions, isRoot, refuseSelfDecision } from '../utils/authorization';
import { pickFields } from '../utils/pickFields';
import { logger } from '../utils/logger';
import { notify } from '../utils/realtime';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import { recordHRAudit } from '../utils/hrAudit';
import { TRAINING_CATEGORIES, programStatusFor } from '../constants/trainingCategories';
import { meetsPassCriteria } from '../services/certificateService';
import {
  sendEnrollmentNotification,
  sendCompletionNotification,
  sendCertificateIssuedNotification,
  sendProgramCancelledNotification,
  sendSkillGapNotification,
} from '../services/trainingNotificationService';

/**
 * A programme is scheduled, so its dates are calendar days: stored at UTC
 * midnight, the convention holidayController documents and the planner follows.
 */
const toUtcMidnight = (d: Date): Date =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/** Today as the organisation's calendar day, in the same UTC-midnight form. */
const orgToday = async (): Promise<Date> => zonedDayStart(new Date(), await resolveOrgTimeZone());

const OPEN_ENROLLMENT_STATUSES = ['enrolled', 'in-progress'] as const;
const ENROLLMENT_STATUSES = ['enrolled', 'in-progress', 'completed', 'dropped', 'failed'] as const;

/** A query value usable as an id filter, or undefined — never an operator object. */
const queryId = (value: unknown): string | undefined =>
  typeof value === 'string' && mongoose.isValidObjectId(value) ? value : undefined;

const queryEnum = <T extends string>(value: unknown, allowed: readonly T[]): T | undefined =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;

const holdsAny = (user: unknown, permissions: PermissionName[]): boolean =>
  isRoot(user as any) || permissions.some((p) => holdsAllPermissions(user, [p]));

const TRAINING_ADMIN_PERMISSIONS: PermissionName[] = ['update_training', 'enroll_training', 'approve_training'];
const PROGRAM_AUDIENCE: PermissionName[] = ['view_training', 'create_training', 'update_training', 'enroll_training'];

/** Signal a catalogue change; clients refetch through the REST endpoint. */
const signalProgramChange = (programId: unknown): void =>
  notify('training:programChanged', { _id: String(programId) }, { permissions: PROGRAM_AUDIENCE });

/** Signal an enrolment change to its member and to training administrators. */
async function signalEnrollmentChange(enrollment: { _id?: unknown; program: unknown; teamMember: unknown }): Promise<void> {
  const member = await TeamMember.findById(enrollment.teamMember).select('userId').lean();
  notify(
    'training:enrollmentChanged',
    { _id: String(enrollment._id), program: String((enrollment.program as any)?._id ?? enrollment.program) },
    { users: [member?.userId as any], permissions: TRAINING_ADMIN_PERMISSIONS },
  );
}

/**
 * Validate and normalise a programme's window.
 *
 * You cannot schedule training that already happened — there is nobody left to
 * enrol and nothing left to attend, and a back-dated programme silently corrupts
 * the calendar and the stats. `allowPastStart` exists for edits to a programme
 * that has already begun: its start is history by then, and forbidding it would
 * make an in-flight programme uneditable.
 */
function resolveProgramDates(
  body: any,
  today: Date,
  opts: { allowPastStart?: boolean; existingStart?: Date; existingEnd?: Date } = {},
): { startDate: Date; endDate: Date } | { error: string } {
  const rawStart = body.startDate !== undefined ? parseDate(body.startDate) : opts.existingStart ?? null;
  if (!rawStart) return { error: 'A valid start date is required' };
  const startDate = toUtcMidnight(rawStart);

  const rawEnd = body.endDate !== undefined ? parseDate(body.endDate) : opts.existingEnd ?? null;
  if (!rawEnd) return { error: 'A valid end date is required' };
  const endDate = toUtcMidnight(rawEnd);

  const startChanged = body.startDate !== undefined
    && (!opts.existingStart || toUtcMidnight(opts.existingStart).getTime() !== startDate.getTime());

  if ((!opts.allowPastStart || startChanged) && startDate < today) {
    return { error: 'Training cannot be scheduled in the past' };
  }
  if (endDate < startDate) {
    return { error: 'End date cannot be before the start date' };
  }
  return { startDate, endDate };
}

const PROGRAM_FIELDS = [
  'title', 'description', 'category', 'duration', 'level', 'instructor', 'maxParticipants',
  'skills', 'location', 'mode', 'cost', 'materials', 'prerequisites', 'passMark', 'minAttendancePercent',
] as const;

const PERCENT_FIELDS = ['passMark', 'minAttendancePercent'] as const;

/**
 * Normalise the numeric fields of a programme body in place. Returns an error
 * message, or null. Blank caps and blank pass marks mean "none", so they are
 * moved to `unset` rather than stored as 0 — a cap of 0 makes a programme
 * impossible to enrol in, and a pass mark of 0 is not the same as no assessment.
 */
function normaliseProgramNumbers(payload: Record<string, any>, unset: string[]): string | null {
  if (payload.duration !== undefined) {
    const duration = Number(payload.duration);
    if (!Number.isFinite(duration) || duration <= 0) return 'Duration must be a positive number of hours';
    payload.duration = duration;
  }
  if (payload.maxParticipants !== undefined) {
    const cap = Number(payload.maxParticipants);
    if (payload.maxParticipants === '' || payload.maxParticipants === null || !Number.isFinite(cap) || cap <= 0) {
      delete payload.maxParticipants;
    } else {
      payload.maxParticipants = Math.floor(cap);
    }
  }
  if (payload.cost !== undefined) {
    const cost = Number(payload.cost);
    if (!Number.isFinite(cost) || cost < 0) return 'Cost cannot be negative';
    payload.cost = Math.round(cost * 100) / 100;
  }
  for (const field of PERCENT_FIELDS) {
    if (payload[field] === undefined) continue;
    if (payload[field] === '' || payload[field] === null) {
      delete payload[field];
      unset.push(field);
      continue;
    }
    const value = Number(payload[field]);
    if (!Number.isFinite(value) || value < 0 || value > 100) return `${field === 'passMark' ? 'Pass mark' : 'Minimum attendance'} must be between 0 and 100`;
    payload[field] = value;
  }
  return null;
}

/** The TeamMember record belonging to the caller, or null if they have none. */
async function callersTeamMember(req: Request): Promise<any | null> {
  const userId = (req as any).user?._id;
  if (!userId) return null;
  return TeamMember.findOne({ userId }).select('_id firstName lastName').lean();
}

const canEnrolOthers = (user: any): boolean => holdsAllPermissions(user, ['enroll_training']);

/**
 * Enrolment, certification and skill-gap records name people and carry their
 * email, department and assessments. Training administrators see everyone's;
 * everybody else sees only their own, whatever `teamMember` filter they send.
 * Returns false when the caller has no team-member record and so can see nothing.
 */
async function scopeToCallerUnlessAdmin(req: Request, filter: Record<string, any>): Promise<boolean> {
  if (holdsAny((req as any).user, TRAINING_ADMIN_PERMISSIONS)) return true;
  const caller = await callersTeamMember(req);
  if (!caller) return false;
  filter.teamMember = caller._id;
  return true;
}

const CERTIFICATION_CREATE_FIELDS = ['teamMember', 'name', 'issuingOrganization', 'issueDate', 'expiryDate', 'credentialId', 'verificationUrl', 'status', 'skills', 'attachments'] as const;
// A certification belongs to whoever earned it; an edit cannot move it to someone else.
const CERTIFICATION_UPDATE_FIELDS = CERTIFICATION_CREATE_FIELDS.filter((f) => f !== 'teamMember');
const SKILL_GAP_FIELDS = ['department', 'position', 'requiredSkills', 'currentSkills', 'assessmentDate', 'nextReviewDate', 'status'] as const;

const isHttpUrl = (value: unknown): boolean => {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    return ['http:', 'https:'].includes(new URL(value.trim()).protocol);
  } catch {
    return false;
  }
};

/**
 * The category menu a programme form works from. Served so the form offers
 * exactly what the server files programmes under.
 */
export const getTrainingCategories = async (_req: Request, res: Response) => {
  res.json({ success: true, data: TRAINING_CATEGORIES });
};

// ── Training programmes ─────────────────────────────────────────────────────

export const getTrainingPrograms = async (req: Request, res: Response) => {
  try {
    const filter: Record<string, unknown> = {};
    if (typeof req.query.category === 'string') filter.category = req.query.category;
    const mode = queryEnum(req.query.mode, ['online', 'offline', 'hybrid'] as const);
    if (mode) filter.mode = mode;

    const today = await orgToday();
    const programs = await TrainingProgram.find(filter).sort({ startDate: -1 }).lean();
    // Status is derived from the programme's dates on the way out — the stored
    // value only ever records a cancellation.
    const rows = programs.map((p) => ({ ...p, status: programStatusFor(p.startDate, p.endDate, p.status, today) }));
    const status = queryEnum(req.query.status, ['scheduled', 'ongoing', 'completed', 'cancelled'] as const);
    res.json(status ? rows.filter((p) => p.status === status) : rows);
  } catch (error: any) {
    logger.error('Error listing training programs', { error: error?.message });
    res.status(500).json({ message: 'Error fetching training programs' });
  }
};

export const createTrainingProgram = async (req: Request, res: Response) => {
  try {
    const today = await orgToday();
    const dates = resolveProgramDates(req.body ?? {}, today);
    if ('error' in dates) return res.status(400).json({ message: dates.error });

    const payload = pickFields(req.body, PROGRAM_FIELDS);
    const numberError = normaliseProgramNumbers(payload, []);
    if (numberError) return res.status(400).json({ message: numberError });

    const program = await TrainingProgram.create({
      ...payload,
      ...dates,
      status: 'scheduled',
      createdBy: (req as any).user._id,
    });
    await recordHRAudit(req, {
      action: 'training_program_created',
      entityType: 'training',
      entityId: program._id,
      changes: { fields: Object.keys(payload) },
    });
    signalProgramChange(program._id);
    res.status(201).json(program);
  } catch (error: any) {
    logger.error('Error creating training program', { error: error?.message });
    res.status(400).json({ message: error.message });
  }
};

export const getTrainingProgramById = async (req: Request, res: Response) => {
  try {
    const program = await TrainingProgram.findById(req.params.id).lean();
    if (!program) return res.status(404).json({ message: 'Program not found' });

    const today = await orgToday();
    const enrolled = await CourseEnrollment.countDocuments({
      program: program._id,
      status: { $in: OPEN_ENROLLMENT_STATUSES },
    });
    res.json({
      ...program,
      status: programStatusFor(program.startDate, program.endDate, program.status, today),
      enrolledCount: enrolled,
    });
  } catch (error: any) {
    logger.error('Error fetching training program', { error: error?.message });
    res.status(500).json({ message: 'Error fetching training program' });
  }
};

export const updateTrainingProgram = async (req: Request, res: Response) => {
  try {
    const existing = await TrainingProgram.findById(req.params.id).select('startDate endDate status').lean();
    if (!existing) return res.status(404).json({ message: 'Program not found' });
    if (existing.status === 'cancelled') {
      return res.status(409).json({ message: 'A cancelled programme cannot be edited' });
    }

    const payload = pickFields(req.body, PROGRAM_FIELDS);
    const unset: string[] = [];
    const numberError = normaliseProgramNumbers(payload, unset);
    if (numberError) return res.status(400).json({ message: numberError });

    if (req.body?.startDate !== undefined || req.body?.endDate !== undefined) {
      const dates = resolveProgramDates(req.body, await orgToday(), {
        allowPastStart: true,
        existingStart: existing.startDate,
        existingEnd: existing.endDate,
      });
      if ('error' in dates) return res.status(400).json({ message: dates.error });
      Object.assign(payload, dates);
    }

    // Lowering the cap below the people already on the programme would leave it
    // over capacity with nobody told; that is a decision to remove people first.
    if (typeof payload.maxParticipants === 'number') {
      const active = await CourseEnrollment.countDocuments({
        program: existing._id,
        status: { $in: OPEN_ENROLLMENT_STATUSES },
      });
      if (payload.maxParticipants < active) {
        return res.status(409).json({
          message: `${active} people are already enrolled; the cap cannot be lower than that`,
        });
      }
    }

    const update: Record<string, unknown> = { $set: payload };
    if (unset.length > 0) update.$unset = Object.fromEntries(unset.map((f) => [f, 1]));
    const program = await TrainingProgram.findByIdAndUpdate(req.params.id, update, {
      new: true,
      runValidators: true,
    });
    if (!program) return res.status(404).json({ message: 'Program not found' });

    await recordHRAudit(req, {
      action: 'training_program_updated',
      entityType: 'training',
      entityId: program._id,
      changes: { fields: [...Object.keys(payload), ...unset] },
    });
    signalProgramChange(program._id);
    res.json(program);
  } catch (error: any) {
    logger.error('Error updating training program', { error: error?.message });
    res.status(400).json({ message: error.message });
  }
};

/**
 * Delete a programme nobody was ever enrolled on.
 *
 * Once people have been on it, the programme is part of their training record —
 * deleting it would orphan their enrolments and erase what they attended. Those
 * programmes are cancelled instead (see cancelTrainingProgram).
 */
export const deleteTrainingProgram = async (req: Request, res: Response) => {
  try {
    const program = await TrainingProgram.findById(req.params.id).select('_id title').lean();
    if (!program) return res.status(404).json({ message: 'Program not found' });

    if (await CourseEnrollment.exists({ program: program._id })) {
      return res.status(409).json({
        message: 'People have been enrolled on this programme, so it cannot be deleted. Cancel it instead — that keeps their training record.',
        code: 'HAS_ENROLLMENTS',
      });
    }

    await TrainingProgram.deleteOne({ _id: program._id });
    await recordHRAudit(req, {
      action: 'training_program_deleted',
      entityType: 'training',
      entityId: program._id,
    });
    signalProgramChange(program._id);
    res.json({ message: 'Program deleted' });
  } catch (error: any) {
    logger.error('Error deleting training program', { error: error?.message });
    res.status(500).json({ message: 'Error deleting training program' });
  }
};

/**
 * Cancel a programme. Everyone still on it is moved to `dropped` with the
 * reason, and told; finished enrolments are left exactly as they are.
 */
export const cancelTrainingProgram = async (req: Request, res: Response) => {
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 5) {
      return res.status(400).json({ message: 'Give a reason for cancelling (at least 5 characters)' });
    }

    const existing = await TrainingProgram.findById(req.params.id).select('endDate status').lean();
    if (!existing) return res.status(404).json({ message: 'Program not found' });
    if (existing.endDate && toUtcMidnight(new Date(existing.endDate)) < (await orgToday())) {
      return res.status(409).json({ message: 'This programme has already ended and cannot be cancelled' });
    }

    const program = await transition(
      TrainingProgram,
      req.params.id,
      ['scheduled', 'ongoing'],
      {
        $set: {
          status: 'cancelled',
          cancellationReason: reason,
          cancelledAt: new Date(),
          cancelledBy: (req as any).user._id,
        },
      },
    );
    if (!program) return res.status(409).json(TRANSITION_CONFLICT);

    const open = await CourseEnrollment.find({ program: program._id, status: { $in: OPEN_ENROLLMENT_STATUSES } })
      .select('_id teamMember')
      .lean();
    if (open.length > 0) {
      await CourseEnrollment.updateMany(
        { _id: { $in: open.map((e) => e._id) }, status: { $in: OPEN_ENROLLMENT_STATUSES } },
        { $set: { status: 'dropped', dropReason: `Programme cancelled: ${reason}` } },
      );
    }

    await recordHRAudit(req, {
      action: 'training_program_cancelled',
      entityType: 'training',
      entityId: program._id,
      changes: { from: existing.status, to: 'cancelled', enrolmentsEnded: open.length },
    });
    void sendProgramCancelledNotification(program._id, open.map((e) => e.teamMember));
    signalProgramChange(program._id);
    for (const e of open) void signalEnrollmentChange({ _id: e._id, program: program._id, teamMember: e.teamMember });
    res.json(program);
  } catch (error: any) {
    logger.error('Error cancelling training program', { error: error?.message });
    res.status(500).json({ message: 'Error cancelling training program' });
  }
};

// ── Enrolments ──────────────────────────────────────────────────────────────

export const getEnrollments = async (req: Request, res: Response) => {
  try {
    const filter: Record<string, unknown> = {};
    const teamMember = queryId(req.query.teamMember);
    const program = queryId(req.query.program);
    const status = queryEnum(req.query.status, ENROLLMENT_STATUSES);
    if (teamMember) filter.teamMember = teamMember;
    if (program) filter.program = program;
    if (status) filter.status = status;
    if (!(await scopeToCallerUnlessAdmin(req, filter))) return res.json([]);

    const enrollments = await CourseEnrollment.find(filter)
      .populate('teamMember', 'firstName lastName email department')
      .populate('program', 'title category duration startDate endDate passMark minAttendancePercent status')
      .sort({ enrollmentDate: -1 })
      .lean();
    res.json(enrollments);
  } catch (error: any) {
    logger.error('Error listing enrollments', { error: error?.message });
    res.status(500).json({ message: 'Error fetching enrollments' });
  }
};

/**
 * Place a team member on a programme.
 *
 * Shared by every entry point: an administrator assigning someone, a batch of
 * people, and a team member enrolling themselves. Everything that makes an
 * enrolment valid — the person is active, the programme exists, still lies
 * ahead, has room, and has not already got this person on it — holds
 * identically either way, so it lives here rather than in copies that drift.
 */
async function createEnrollment(
  teamMemberId: string,
  programId: string,
  extra: Record<string, unknown> = {},
): Promise<{ enrollment: any } | { status: number; message: string }> {
  if (!mongoose.isValidObjectId(teamMemberId)) {
    return { status: 400, message: 'Invalid team member' };
  }
  if (!mongoose.isValidObjectId(programId)) {
    return { status: 400, message: 'Invalid program' };
  }

  const member = await TeamMember.findById(teamMemberId).select('status').lean();
  if (!member) return { status: 404, message: 'Team member not found' };
  if (member.status !== 'active') return { status: 409, message: 'Only active team members can be enrolled' };

  const trainingProgram = await TrainingProgram.findById(programId);
  if (!trainingProgram) return { status: 404, message: 'Program not found' };

  if (trainingProgram.status === 'cancelled') {
    return { status: 409, message: 'This program has been cancelled' };
  }
  // Enrolling in something already finished cannot lead anywhere.
  if (toUtcMidnight(new Date(trainingProgram.endDate)) < (await orgToday())) {
    return { status: 409, message: 'This program has already ended' };
  }

  const existingEnrollment = await CourseEnrollment.findOne({ teamMember: teamMemberId, program: programId });
  if (existingEnrollment) {
    return { status: 409, message: 'Already enrolled on this program' };
  }

  const enrollmentCount = await CourseEnrollment.countDocuments({
    program: programId,
    status: { $in: OPEN_ENROLLMENT_STATUSES },
  });
  const cap = Number(trainingProgram.maxParticipants);
  if (Number.isFinite(cap) && cap > 0 && enrollmentCount >= cap) {
    return { status: 409, message: 'This program is full' };
  }

  let enrollment;
  try {
    enrollment = await CourseEnrollment.create({
      ...extra,
      teamMember: teamMemberId,
      program: programId,
      status: 'enrolled',
    });
  } catch (error: any) {
    // The unique (teamMember, program) index settles a concurrent double enrol.
    if (error?.code === 11000) return { status: 409, message: 'Already enrolled on this program' };
    throw error;
  }
  await enrollment.populate('program', 'title startDate endDate');
  void signalEnrollmentChange(enrollment);
  if (!extra.selfEnrolled) void sendEnrollmentNotification(enrollment._id);
  return { enrollment };
}

/** What a person can attend a programme as. Stored on the enrolment. */
const PARTICIPANT_TYPES = ['employee', 'trainee', 'intern', 'beneficiary'] as const;
const MAX_BATCH_PARTICIPANTS = 200;

/**
 * Put several people on one programme in a single action.
 *
 * Each person is enrolled through the same helper, so the cap, the
 * cancelled/ended checks and the duplicate rule all apply exactly as they do to
 * a single enrolment. Partial success is reported rather than hidden.
 */
export const addProgramParticipants = async (req: Request, res: Response) => {
  try {
    if (!canEnrolOthers((req as any).user)) {
      return res.status(403).json({ message: 'You do not have permission to enroll other team members' });
    }

    const { program, participantType } = req.body ?? {};
    const teamMembers: unknown = req.body?.teamMembers;
    if (!Array.isArray(teamMembers) || teamMembers.length === 0) {
      return res.status(400).json({ message: 'Select at least one person to add' });
    }
    if (teamMembers.length > MAX_BATCH_PARTICIPANTS) {
      return res.status(400).json({ message: `Add at most ${MAX_BATCH_PARTICIPANTS} people at a time` });
    }
    if (participantType !== undefined && !PARTICIPANT_TYPES.includes(participantType)) {
      return res.status(400).json({ message: 'Invalid participant type' });
    }

    const extra: Record<string, unknown> = { enrolledBy: (req as any).user._id };
    if (participantType) extra.participantType = participantType;

    const added: any[] = [];
    const skipped: { teamMember: string; message: string }[] = [];

    // Sequential on purpose: the capacity check counts existing enrolments, and
    // running these in parallel would let several reads see the same count and
    // overfill the programme.
    for (const id of Array.from(new Set(teamMembers.map(String)))) {
      const result = await createEnrollment(id, String(program), extra);
      if ('status' in result) skipped.push({ teamMember: id, message: result.message });
      else added.push(result.enrollment);
    }

    if (added.length > 0) {
      await recordHRAudit(req, {
        action: 'training_participants_added',
        entityType: 'training',
        entityId: program,
        changes: { added: added.length, skipped: skipped.length },
      });
    }
    res.status(added.length > 0 ? 201 : 409).json({ added, skipped });
  } catch (error: any) {
    logger.error('Error adding program participants', { error: error?.message });
    res.status(400).json({ message: error.message });
  }
};

/** Assign someone to a programme. Putting another person on a course is an
 *  administrative act and needs `enroll_training`; enrolling yourself does not,
 *  and goes through selfEnroll below. */
export const enrollTeamMember = async (req: Request, res: Response) => {
  try {
    const { teamMember, program, participantType } = req.body ?? {};
    const caller = await callersTeamMember(req);
    const isSelf = caller && String(caller._id) === String(teamMember);

    if (!isSelf && !canEnrolOthers((req as any).user)) {
      return res.status(403).json({
        message: 'You do not have permission to enroll other team members',
      });
    }

    const result = await createEnrollment(String(teamMember), String(program), {
      enrolledBy: (req as any).user._id,
      ...(isSelf ? { selfEnrolled: true } : {}),
      ...(PARTICIPANT_TYPES.includes(participantType) ? { participantType } : {}),
    });
    if ('status' in result) return res.status(result.status).json({ message: result.message });
    res.status(201).json(result.enrollment);
  } catch (error: any) {
    logger.error('Error enrolling team member', { error: error?.message });
    res.status(400).json({ message: error.message });
  }
};

/**
 * Enrol yourself. Deliberately ungated beyond authentication: signing up for a
 * course you are eligible for is self-service, and the programme's own capacity
 * and dates are the real constraints.
 */
export const selfEnroll = async (req: Request, res: Response) => {
  try {
    const caller = await callersTeamMember(req);
    if (!caller) {
      return res.status(404).json({
        message: 'No team member record is linked to your account, so you cannot be enrolled',
      });
    }

    const result = await createEnrollment(String(caller._id), String(req.body?.program), {
      enrolledBy: (req as any).user._id,
      selfEnrolled: true,
    });
    if ('status' in result) return res.status(result.status).json({ message: result.message });
    res.status(201).json(result.enrollment);
  } catch (error: any) {
    logger.error('Error self-enrolling', { error: error?.message });
    res.status(400).json({ message: error.message });
  }
};

/**
 * Withdraw an enrolment. Your own is always yours to drop; removing someone
 * else's is the same authority as putting them there. An enrolment with an
 * outcome (completed or failed) is part of the training record and stays.
 */
export const deleteEnrollment = async (req: Request, res: Response) => {
  try {
    const enrollment = await CourseEnrollment.findById(req.params.id).select('teamMember program status').lean();
    if (!enrollment) return res.status(404).json({ message: 'Enrollment not found' });

    const caller = await callersTeamMember(req);
    const isOwn = caller && String(caller._id) === String(enrollment.teamMember);
    if (!isOwn && !canEnrolOthers((req as any).user)) {
      return res.status(403).json({ message: 'You cannot withdraw this enrollment' });
    }

    const removed = await CourseEnrollment.findOneAndDelete({
      _id: enrollment._id,
      status: { $in: [...OPEN_ENROLLMENT_STATUSES, 'dropped'] },
    });
    if (!removed) {
      return res.status(409).json({ message: 'A finished enrollment cannot be withdrawn' });
    }

    if (!isOwn) {
      await recordHRAudit(req, {
        action: 'training_enrollment_withdrawn',
        entityType: 'training',
        entityId: enrollment._id,
        changes: { program: String(enrollment.program), from: enrollment.status },
      });
    }
    void signalEnrollmentChange(enrollment);
    res.json({ message: 'Enrollment withdrawn' });
  } catch (error: any) {
    logger.error('Error withdrawing enrollment', { error: error?.message });
    res.status(500).json({ message: 'Error withdrawing enrollment' });
  }
};

/**
 * Record progress on an enrolment that is still open. The outcome — score,
 * pass or fail, certificate — is recorded only through completeEnrollment.
 */
export const updateEnrollment = async (req: Request, res: Response) => {
  try {
    const update: Record<string, unknown> = {};
    if (req.body?.progress !== undefined) {
      const progress = Number(req.body.progress);
      if (!Number.isFinite(progress) || progress < 0 || progress > 100) {
        return res.status(400).json({ message: 'Progress must be between 0 and 100' });
      }
      update.progress = Math.round(progress);
    }
    if (req.body?.status !== undefined) {
      const status = queryEnum(req.body.status, OPEN_ENROLLMENT_STATUSES);
      if (!status) {
        return res.status(400).json({ message: 'Use "Record outcome" to complete or fail an enrollment' });
      }
      update.status = status;
    }
    if (typeof req.body?.feedback === 'string') update.feedback = req.body.feedback.trim().slice(0, 2000);
    if (Object.keys(update).length === 0) return res.status(400).json({ message: 'Nothing to update' });

    const enrollment = await transition(CourseEnrollment, req.params.id, [...OPEN_ENROLLMENT_STATUSES], { $set: update });
    if (!enrollment) {
      if (!(await CourseEnrollment.exists({ _id: req.params.id }))) {
        return res.status(404).json({ message: 'Enrollment not found' });
      }
      return res.status(409).json(TRANSITION_CONFLICT);
    }
    void signalEnrollmentChange(enrollment);
    res.json(enrollment);
  } catch (error: any) {
    logger.error('Error updating enrollment', { error: error?.message });
    res.status(400).json({ message: error.message });
  }
};

const readPercent = (value: unknown, label: string): { value?: number; error?: string } => {
  if (value === undefined || value === null || value === '') return {};
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 100) return { error: `${label} must be between 0 and 100` };
  return { value: Math.round(n * 100) / 100 };
};

/**
 * Record the outcome of an enrolment: score and attendance against the
 * programme's pass criteria. Passing completes it (and, unless told not to,
 * issues the certificate); not passing records it as failed.
 *
 * The trainer or HR records this, never the person being assessed.
 */
export const completeEnrollment = async (req: Request, res: Response) => {
  try {
    const current = await CourseEnrollment.findById(req.params.id)
      .populate('program', 'title startDate passMark minAttendancePercent status')
      .lean();
    if (!current) return res.status(404).json({ message: 'Enrollment not found' });
    const program = current.program as any;
    if (!program) return res.status(409).json({ message: 'This enrollment has no programme' });

    const refusal = await refuseSelfDecision((req as any).user, { teamMemberId: current.teamMember });
    if (refusal) return res.status(403).json({ message: 'You cannot record the outcome of your own training' });

    if (program.status === 'cancelled') {
      return res.status(409).json({ message: 'This programme was cancelled' });
    }
    if (program.startDate && toUtcMidnight(new Date(program.startDate)) > (await orgToday())) {
      return res.status(409).json({ message: 'This programme has not started yet' });
    }

    const score = readPercent(req.body?.score, 'Score');
    if (score.error) return res.status(400).json({ message: score.error });
    const attendance = readPercent(req.body?.attendancePercent, 'Attendance');
    if (attendance.error) return res.status(400).json({ message: attendance.error });
    if (typeof program.passMark === 'number' && score.value === undefined) {
      return res.status(400).json({ message: `This programme is assessed (pass mark ${program.passMark}%). Enter the score.` });
    }
    if (typeof program.minAttendancePercent === 'number' && program.minAttendancePercent > 0 && attendance.value === undefined) {
      return res.status(400).json({ message: `This programme requires ${program.minAttendancePercent}% attendance. Enter the attendance.` });
    }

    const passed = meetsPassCriteria(program, { score: score.value, attendancePercent: attendance.value });
    const issue = passed && req.body?.issueCertificate !== false;
    const now = new Date();
    const userId = (req as any).user._id;

    const set: Record<string, unknown> = {
      status: passed ? 'completed' : 'failed',
      completionDate: now,
      completedBy: userId,
    };
    if (passed) set.progress = 100;
    if (score.value !== undefined) set.score = score.value;
    if (attendance.value !== undefined) set.attendancePercent = attendance.value;
    if (typeof req.body?.feedback === 'string' && req.body.feedback.trim()) {
      set.feedback = req.body.feedback.trim().slice(0, 2000);
    }
    if (issue) Object.assign(set, { certificateIssued: true, certificateIssuedAt: now, certificateIssuedBy: userId });

    const enrollment = await transition(CourseEnrollment, current._id, [...OPEN_ENROLLMENT_STATUSES], { $set: set });
    if (!enrollment) return res.status(409).json(TRANSITION_CONFLICT);

    await recordHRAudit(req, {
      action: passed ? 'training_completed' : 'training_failed',
      entityType: 'training',
      entityId: enrollment._id,
      changes: {
        from: current.status,
        to: set.status,
        scoreRecorded: score.value !== undefined,
        attendanceRecorded: attendance.value !== undefined,
        certificateIssued: issue,
      },
    });
    void sendCompletionNotification(enrollment._id);
    if (issue) void sendCertificateIssuedNotification(enrollment._id);
    void signalEnrollmentChange(enrollment);
    res.json(enrollment);
  } catch (error: any) {
    logger.error('Error recording training outcome', { error: error?.message });
    res.status(400).json({ message: error.message });
  }
};

/** Issue the certificate for a completed enrolment that meets the pass criteria. */
export const issueCertificate = async (req: Request, res: Response) => {
  try {
    const current = await CourseEnrollment.findById(req.params.id)
      .populate('program', 'passMark minAttendancePercent')
      .lean<ICourseEnrollment & { program: any }>();
    if (!current) return res.status(404).json({ message: 'Enrollment not found' });

    const refusal = await refuseSelfDecision((req as any).user, { teamMemberId: current.teamMember });
    if (refusal) return res.status(403).json({ message: 'You cannot issue your own certificate' });

    if (current.status !== 'completed') {
      return res.status(409).json({ message: 'Only a completed training can be certified' });
    }
    if (current.certificateIssued) {
      return res.status(409).json({ message: 'The certificate has already been issued' });
    }
    if (!current.program || !meetsPassCriteria(current.program, current)) {
      return res.status(409).json({ message: 'This result does not meet the programme pass criteria' });
    }

    const enrollment = await transition(
      CourseEnrollment,
      current._id,
      'completed',
      { $set: { certificateIssued: true, certificateIssuedAt: new Date(), certificateIssuedBy: (req as any).user._id } },
      { where: { certificateIssued: { $ne: true } } },
    );
    if (!enrollment) return res.status(409).json(TRANSITION_CONFLICT);

    await recordHRAudit(req, {
      action: 'training_certificate_issued',
      entityType: 'training',
      entityId: enrollment._id,
    });
    void sendCertificateIssuedNotification(enrollment._id);
    void signalEnrollmentChange(enrollment);
    res.json(enrollment);
  } catch (error: any) {
    logger.error('Error issuing certificate', { error: error?.message });
    res.status(500).json({ message: 'Error issuing certificate' });
  }
};

/**
 * Download the completion certificate for an enrolment, as a PDF.
 *
 * The certificate service refuses unless it has been issued and the result
 * meets the programme's bar. Who may download: the person it names, or anyone
 * who can view training records.
 */
export const downloadCertificate = async (req: Request, res: Response) => {
  try {
    const { buildCertificate, CertificateError } = await import('../services/certificateService');

    // Authorise on the enrolment's subject before building anything, so the
    // answer to a stranger never reveals the state of someone else's training.
    const subject = await CourseEnrollment.findById(req.params.id).select('teamMember').lean();
    if (!subject) return res.status(404).json({ message: 'Enrollment not found' });
    const own = await callersTeamMember(req);
    const isOwn = own && String(own._id) === String(subject.teamMember);
    if (!isOwn && !holdsAny((req as any).user, ['view_training', ...TRAINING_ADMIN_PERMISSIONS])) {
      return res.status(403).json({ message: 'You may only download your own certificate' });
    }

    let certificate;
    try {
      certificate = await buildCertificate(req.params.id);
    } catch (err: any) {
      if (err instanceof CertificateError) {
        return res.status(err.statusCode).json({ message: err.message });
      }
      throw err;
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${certificate.filename}"`);
    // Generated per request from live data; a cached copy would outlive a
    // correction to the name or the programme title.
    res.setHeader('Cache-Control', 'no-store');

    certificate.doc.pipe(res);
    certificate.doc.end();
  } catch (error: any) {
    logger.error('Error generating certificate', { error: error?.message });
    if (!res.headersSent) {
      res.status(500).json({ message: 'Could not generate the certificate' });
    }
  }
};

// ── Certifications ──────────────────────────────────────────────────────────

export const getCertifications = async (req: Request, res: Response) => {
  try {
    const filter: Record<string, unknown> = {};
    const teamMember = queryId(req.query.teamMember);
    const status = queryEnum(req.query.status, ['active', 'expired', 'revoked'] as const);
    if (teamMember) filter.teamMember = teamMember;
    if (status) filter.status = status;
    if (!(await scopeToCallerUnlessAdmin(req, filter))) return res.json([]);

    const certifications = await Certification.find(filter)
      .populate('teamMember', 'firstName lastName email department')
      .sort({ issueDate: -1 })
      .lean();
    res.json(certifications);
  } catch (error: any) {
    logger.error('Error listing certifications', { error: error?.message });
    res.status(500).json({ message: 'Error fetching certifications' });
  }
};

function validateCertificationBody(payload: Record<string, any>): string | null {
  if (payload.verificationUrl !== undefined && payload.verificationUrl !== '' && !isHttpUrl(payload.verificationUrl)) {
    return 'Verification link must be an http(s) URL';
  }
  if (payload.verificationUrl === '') delete payload.verificationUrl;
  if (payload.attachments !== undefined) {
    if (!Array.isArray(payload.attachments) || payload.attachments.some((a: unknown) => !isHttpUrl(a))) {
      return 'Attachments must be http(s) links';
    }
  }
  if (payload.skills !== undefined) {
    if (!Array.isArray(payload.skills)) return 'Skills must be a list';
    payload.skills = payload.skills.map((s: unknown) => String(s).trim()).filter(Boolean);
  }
  if (payload.issueDate !== undefined) {
    const issue = parseDate(payload.issueDate);
    if (!issue) return 'A valid issue date is required';
    payload.issueDate = issue;
  }
  if (payload.expiryDate !== undefined && payload.expiryDate !== '' && payload.expiryDate !== null) {
    const expiry = parseDate(payload.expiryDate);
    if (!expiry) return 'Expiry date is not a valid date';
    payload.expiryDate = expiry;
    if (payload.issueDate instanceof Date && expiry < payload.issueDate) return 'Expiry cannot be before the issue date';
  } else if (payload.expiryDate === '' || payload.expiryDate === null) {
    delete payload.expiryDate;
  }
  return null;
}

export const createCertification = async (req: Request, res: Response) => {
  try {
    const payload = pickFields(req.body, CERTIFICATION_CREATE_FIELDS);
    if (!queryId(payload.teamMember)) return res.status(400).json({ message: 'Choose a team member' });
    if (!(await TeamMember.exists({ _id: payload.teamMember }))) {
      return res.status(404).json({ message: 'Team member not found' });
    }
    const bodyError = validateCertificationBody(payload);
    if (bodyError) return res.status(400).json({ message: bodyError });

    const certification = await Certification.create(payload);
    await recordHRAudit(req, {
      action: 'certification_added',
      entityType: 'training',
      entityId: certification._id,
      changes: { teamMember: String(certification.teamMember) },
    });
    res.status(201).json(certification);
  } catch (error: any) {
    logger.error('Error creating certification', { error: error?.message });
    res.status(400).json({ message: error.message });
  }
};

export const updateCertification = async (req: Request, res: Response) => {
  try {
    const payload = pickFields(req.body, CERTIFICATION_UPDATE_FIELDS);
    const bodyError = validateCertificationBody(payload);
    if (bodyError) return res.status(400).json({ message: bodyError });

    const update: Record<string, unknown> = { $set: payload };
    // A renewed certification earns a fresh expiry warning.
    if (payload.expiryDate !== undefined) update.$unset = { expiryAlertSentAt: 1 };

    const certification = await Certification.findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true });
    if (!certification) return res.status(404).json({ message: 'Certification not found' });
    await recordHRAudit(req, {
      action: 'certification_updated',
      entityType: 'training',
      entityId: certification._id,
      changes: { fields: Object.keys(payload) },
    });
    res.json(certification);
  } catch (error: any) {
    logger.error('Error updating certification', { error: error?.message });
    res.status(400).json({ message: error.message });
  }
};

export const deleteCertification = async (req: Request, res: Response) => {
  try {
    const certification = await Certification.findByIdAndDelete(req.params.id);
    if (!certification) return res.status(404).json({ message: 'Certification not found' });
    await recordHRAudit(req, {
      action: 'certification_deleted',
      entityType: 'training',
      entityId: certification._id,
      changes: { teamMember: String(certification.teamMember) },
    });
    res.json({ message: 'Certification deleted' });
  } catch (error: any) {
    logger.error('Error deleting certification', { error: error?.message });
    res.status(500).json({ message: 'Error deleting certification' });
  }
};

// ── Skill gap analysis ──────────────────────────────────────────────────────

type SkillLevel = { skill: string; level: number };
type RequiredSkill = SkillLevel & { priority: 'high' | 'medium' | 'low' };

function readSkillRows<T extends SkillLevel>(rows: unknown, withPriority: boolean): { rows?: T[]; error?: string } {
  if (rows === undefined) return {};
  if (!Array.isArray(rows)) return { error: 'Skills must be a list' };
  const out: T[] = [];
  for (const raw of rows) {
    const skill = typeof raw?.skill === 'string' ? raw.skill.trim() : '';
    if (!skill) continue;
    const level = Number(raw.level);
    if (!Number.isInteger(level) || level < 1 || level > 5) return { error: `Level for "${skill}" must be 1 to 5` };
    const row: any = { skill, level };
    if (withPriority) row.priority = ['high', 'medium', 'low'].includes(raw.priority) ? raw.priority : 'medium';
    out.push(row);
  }
  return { rows: out };
}

const computeGaps = (required: RequiredSkill[], current: SkillLevel[]) =>
  required
    .map((r) => {
      const have = current.find((c) => c.skill.toLowerCase() === r.skill.toLowerCase());
      const gap = r.level - (have ? have.level : 0);
      return { skill: r.skill, gap: gap > 0 ? gap : 0, recommendedTraining: [] as string[] };
    })
    .filter((g) => g.gap > 0);

export const getSkillGaps = async (req: Request, res: Response) => {
  try {
    const filter: Record<string, unknown> = {};
    const teamMember = queryId(req.query.teamMember);
    const status = queryEnum(req.query.status, ['identified', 'in-progress', 'closed'] as const);
    if (teamMember) filter.teamMember = teamMember;
    if (typeof req.query.department === 'string') filter.department = req.query.department;
    if (status) filter.status = status;
    if (!(await scopeToCallerUnlessAdmin(req, filter))) return res.json([]);

    const skillGaps = await SkillGap.find(filter)
      .populate('teamMember', 'firstName lastName email department position')
      .sort({ assessmentDate: -1 })
      .lean();
    res.json(skillGaps);
  } catch (error: any) {
    logger.error('Error listing skill gaps', { error: error?.message });
    res.status(500).json({ message: 'Error fetching skill gaps' });
  }
};

export const createSkillGap = async (req: Request, res: Response) => {
  try {
    const teamMemberId = queryId(req.body?.teamMember);
    if (!teamMemberId) return res.status(400).json({ message: 'Choose a team member' });
    const member = await TeamMember.findById(teamMemberId).select('department position').lean();
    if (!member) return res.status(404).json({ message: 'Team member not found' });

    const required = readSkillRows<RequiredSkill>(req.body?.requiredSkills, true);
    if (required.error) return res.status(400).json({ message: required.error });
    const current = readSkillRows<SkillLevel>(req.body?.currentSkills, false);
    if (current.error) return res.status(400).json({ message: current.error });
    if (!required.rows || required.rows.length === 0) {
      return res.status(400).json({ message: 'Add at least one required skill' });
    }

    const payload = pickFields(req.body, SKILL_GAP_FIELDS);
    const department = (typeof payload.department === 'string' && payload.department.trim()) || member.department;
    const position = (typeof payload.position === 'string' && payload.position.trim()) || member.position;
    if (!department || !position) return res.status(400).json({ message: 'Department and position are required' });

    const skillGap = await SkillGap.create({
      ...payload,
      teamMember: teamMemberId,
      department,
      position,
      requiredSkills: required.rows,
      currentSkills: current.rows ?? [],
      gaps: computeGaps(required.rows, current.rows ?? []),
    });
    await recordHRAudit(req, {
      action: 'skill_gap_recorded',
      entityType: 'training',
      entityId: skillGap._id,
      changes: { teamMember: teamMemberId, gaps: skillGap.gaps.length },
    });
    void sendSkillGapNotification(teamMemberId);
    res.status(201).json(skillGap);
  } catch (error: any) {
    logger.error('Error creating skill gap', { error: error?.message });
    res.status(400).json({ message: error.message });
  }
};

export const updateSkillGap = async (req: Request, res: Response) => {
  try {
    const existing = await SkillGap.findById(req.params.id);
    if (!existing) return res.status(404).json({ message: 'Skill gap not found' });

    const payload = pickFields(req.body, SKILL_GAP_FIELDS);
    const required = readSkillRows<RequiredSkill>(payload.requiredSkills, true);
    if (required.error) return res.status(400).json({ message: required.error });
    const current = readSkillRows<SkillLevel>(payload.currentSkills, false);
    if (current.error) return res.status(400).json({ message: current.error });
    if (required.rows) payload.requiredSkills = required.rows;
    if (current.rows) payload.currentSkills = current.rows;
    if (required.rows || current.rows) {
      payload.gaps = computeGaps(
        (required.rows ?? existing.requiredSkills) as RequiredSkill[],
        (current.rows ?? existing.currentSkills) as SkillLevel[],
      );
    }

    const skillGap = await SkillGap.findByIdAndUpdate(req.params.id, { $set: payload }, { new: true, runValidators: true });
    if (!skillGap) return res.status(404).json({ message: 'Skill gap not found' });
    res.json(skillGap);
  } catch (error: any) {
    logger.error('Error updating skill gap', { error: error?.message });
    res.status(400).json({ message: error.message });
  }
};

export const deleteSkillGap = async (req: Request, res: Response) => {
  try {
    const skillGap = await SkillGap.findByIdAndDelete(req.params.id);
    if (!skillGap) return res.status(404).json({ message: 'Skill gap analysis not found' });
    await recordHRAudit(req, {
      action: 'skill_gap_deleted',
      entityType: 'training',
      entityId: skillGap._id,
    });
    res.json({ message: 'Skill gap analysis deleted' });
  } catch (error: any) {
    logger.error('Error deleting skill gap', { error: error?.message });
    res.status(500).json({ message: 'Error deleting skill gap analysis' });
  }
};

// ── Calendar & analytics ────────────────────────────────────────────────────

export const getTrainingCalendar = async (req: Request, res: Response) => {
  try {
    const { year, month } = req.query;
    const y = Number(year);
    const m = Number(month);
    if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12 || y < 1970 || y > 2200) {
      return res.status(400).json({ message: 'year and month are required (month 1-12)' });
    }
    // Programme dates are UTC-midnight calendar days (see toUtcMidnight).
    const monthStart = new Date(Date.UTC(y, m - 1, 1));
    const monthEnd = new Date(Date.UTC(y, m, 0));

    // Overlap, not "starts inside the month": a programme spanning the boundary
    // belongs on both months' calendars.
    const programs = await TrainingProgram.find({
      startDate: { $lte: monthEnd },
      endDate: { $gte: monthStart },
      status: { $ne: 'cancelled' },
    }).sort({ startDate: 1 }).lean();

    res.json(programs);
  } catch (error: any) {
    logger.error('Error building training calendar', { error: error?.message });
    res.status(500).json({ message: 'Error fetching the training calendar' });
  }
};

export const getTrainingStats = async (_req: Request, res: Response) => {
  try {
    const today = await orgToday();
    // Completion rate is over enrolments that have an outcome or are still open;
    // ones ended by a cancelled programme are not anyone's result.
    const [totalPrograms, activePrograms, totalEnrollments, completedEnrollments, activeCertifications, openSkillGaps] =
      await Promise.all([
        TrainingProgram.countDocuments(),
        TrainingProgram.countDocuments({ status: { $ne: 'cancelled' }, endDate: { $gte: today } }),
        CourseEnrollment.countDocuments({ status: { $ne: 'dropped' } }),
        CourseEnrollment.countDocuments({ status: 'completed' }),
        Certification.countDocuments({ status: 'active' }),
        SkillGap.countDocuments({ status: { $in: ['identified', 'in-progress'] } }),
      ]);

    res.json({
      totalPrograms,
      activePrograms,
      totalEnrollments,
      completedEnrollments,
      completionRate: totalEnrollments > 0 ? Math.round((completedEnrollments / totalEnrollments) * 100) : 0,
      activeCertifications,
      openSkillGaps,
    });
  } catch (error: any) {
    logger.error('Error building training stats', { error: error?.message });
    res.status(500).json({ message: 'Error fetching training stats' });
  }
};
