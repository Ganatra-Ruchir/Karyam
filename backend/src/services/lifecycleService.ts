/**
 * The employment lifecycle: probation, promotion, transfer and separation.
 *
 * Decisions happen in the controllers; what a decision DOES to the member —
 * a new position or department, a salary change, the end of employment — is
 * applied here, once, so the controllers and the daily job cannot drift apart.
 */
import mongoose from 'mongoose';
import TeamMember from '../models/TeamMember';
import Probation from '../models/Probation';
import Promotion, { IPromotion } from '../models/Promotion';
import Transfer, { ITransfer } from '../models/Transfer';
import Separation, { CLEARANCE_KEYS, ISeparation } from '../models/Separation';
import Department from '../models/Department';
import Location from '../models/Location';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import { zonedDayStart } from '../constants/workingHours';
import { parseDate } from '../utils/parseDate';
import { transition } from '../utils/transition';
import { invalidateCache } from '../utils/cache';
import { notify } from '../utils/realtime';
import { recordHRAudit } from '../utils/hrAudit';
import { logger } from '../utils/logger';
import { notifyPeople } from './peopleNotifications';
import { syncAccountStatus } from '../controllers/teamMemberController';
import { detachMemberFromTeams } from '../controllers/teamController';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Conventional Indian defaults; overridable per record. */
export const DEFAULT_PROBATION_MONTHS = 6;
export const DEFAULT_NOTICE_DAYS = 30;
/** Days before a probation ends that its reviewers are reminded. */
export const PROBATION_REMINDER_DAYS = 7;

/** Today as the organisation's calendar day (UTC-midnight key). */
export async function orgToday(): Promise<Date> {
  return zonedDayStart(new Date(), await resolveOrgTimeZone());
}

/** A submitted date as the organisation's calendar day, or null when unparseable. */
export async function readDay(value: unknown): Promise<Date | null> {
  const parsed = parseDate(value);
  if (!parsed) return null;
  return zonedDayStart(parsed, await resolveOrgTimeZone());
}

export const addDays = (day: Date, days: number): Date => new Date(day.getTime() + days * DAY_MS);

export function addMonths(day: Date, months: number): Date {
  const d = new Date(day);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), lastDay));
  return target;
}

const memberName = (m: { firstName?: string; lastName?: string } | null | undefined): string =>
  `${m?.firstName ?? ''} ${m?.lastName ?? ''}`.trim() || 'A team member';

/** Ids-only change signal: the member, and whoever may view this kind of record. */
export async function signalLifecycleChange(
  kind: 'probation' | 'promotion' | 'transfer' | 'separation' | 'exit_interview',
  id: unknown,
  teamMemberId: unknown,
): Promise<void> {
  try {
    const member = await TeamMember.findById(teamMemberId).select('userId').lean();
    const permission = {
      probation: 'view_probation',
      promotion: 'view_promotions',
      transfer: 'view_transfers',
      separation: 'view_separations',
      exit_interview: 'view_exit_interviews',
    }[kind] as 'view_probation';
    notify(
      'lifecycle:changed',
      { kind, _id: String(id), teamMember: String(teamMemberId) },
      { users: member?.userId ? [member.userId as any] : [], permissions: [permission] },
    );
  } catch (error) {
    logger.warn(`Lifecycle signal failed: ${(error as Error)?.message}`);
  }
}

async function refreshMemberCaches(teamMemberId: unknown, status?: string): Promise<void> {
  await invalidateCache('teamMembers');
  await invalidateCache(`teamMember:${String(teamMemberId)}`);
  const member = await TeamMember.findById(teamMemberId).select('userId status').lean();
  notify('teamMember:updated', { _id: String(teamMemberId), status: status ?? member?.status ?? null }, {
    users: member?.userId ? [member.userId as any] : [],
    permissions: ['view_team_members'],
  });
}

/** Start a probation for a new joiner. Returns null when months is 0. */
export async function startProbation(params: {
  teamMemberId: unknown;
  startDate: Date;
  months: number;
  actor: unknown;
}): Promise<mongoose.Types.ObjectId | null> {
  if (!params.months || params.months <= 0) return null;
  const start = zonedDayStart(params.startDate, await resolveOrgTimeZone());
  const probation = await Probation.create({
    teamMember: params.teamMemberId,
    startDate: start,
    endDate: addMonths(start, params.months),
    duration: params.months,
    status: 'ongoing',
    createdBy: (params.actor as any)?._id ?? params.actor,
  });
  return probation._id as mongoose.Types.ObjectId;
}

/** Apply an approved promotion once. Returns false when it was already applied or is not due. */
export async function applyPromotion(promotionId: unknown, actor: unknown): Promise<boolean> {
  const claimed = await transition(Promotion, promotionId, 'approved', {
    $set: { status: 'applied', appliedAt: new Date() },
  });
  if (!claimed) return false;
  const promotion = claimed as unknown as IPromotion;

  const set: Record<string, unknown> = { position: promotion.toPosition };
  if (promotion.toDepartmentId) {
    set.departmentId = promotion.toDepartmentId;
    if (promotion.toDepartment) set.department = promotion.toDepartment;
  }
  if (typeof promotion.newSalary === 'number') set.salary = promotion.newSalary;
  await TeamMember.updateOne({ _id: promotion.teamMember }, { $set: set });

  await recordHRAudit(actor, {
    action: 'promotion_applied',
    entityType: 'promotion',
    entityId: promotion._id,
    changes: { teamMember: String(promotion.teamMember), fields: Object.keys(set) },
  });
  await notifyPeople({
    type: 'HR_LIFECYCLE',
    title: 'Promotion effective',
    message: `Congratulations — your promotion to ${promotion.toPosition} is now effective.`,
    teamMembers: [promotion.teamMember],
  });
  await refreshMemberCaches(promotion.teamMember);
  await signalLifecycleChange('promotion', promotion._id, promotion.teamMember);
  return true;
}

/** Apply an approved transfer once (department, location, salary change). */
export async function applyTransfer(transferId: unknown, actor: unknown): Promise<boolean> {
  const claimed = await transition(Transfer, transferId, 'approved', {
    $set: { status: 'completed', completedAt: new Date() },
  });
  if (!claimed) return false;
  const transfer = claimed as unknown as ITransfer;

  const update: Record<string, any> = { $set: {} };
  if (transfer.toDepartmentId) {
    const dept = await Department.findById(transfer.toDepartmentId).select('name').lean();
    update.$set.departmentId = transfer.toDepartmentId;
    update.$set.department = dept?.name ?? transfer.toDepartment;
  }
  if (transfer.toLocationId) update.$set.locationId = transfer.toLocationId;
  if (typeof transfer.salaryChange === 'number' && transfer.salaryChange !== 0) {
    update.$inc = { salary: transfer.salaryChange };
  }
  if (Object.keys(update.$set).length === 0) delete update.$set;
  if (update.$set || update.$inc) await TeamMember.updateOne({ _id: transfer.teamMember }, update);

  await recordHRAudit(actor, {
    action: 'transfer_completed',
    entityType: 'transfer',
    entityId: transfer._id,
    changes: {
      teamMember: String(transfer.teamMember),
      department: !!transfer.toDepartmentId,
      location: !!transfer.toLocationId,
      salaryChanged: !!update.$inc,
    },
  });
  await notifyPeople({
    type: 'HR_LIFECYCLE',
    title: 'Transfer effective',
    message: `Your transfer${transfer.toDepartment ? ` to ${transfer.toDepartment}` : ''}${transfer.toLocation ? ` (${transfer.toLocation})` : ''} is now effective.`,
    teamMembers: [transfer.teamMember],
  });
  await refreshMemberCaches(transfer.teamMember);
  await signalLifecycleChange('transfer', transfer._id, transfer.teamMember);
  return true;
}

/**
 * End a member's employment now: record terminated, login deactivated with
 * every session and cached authorisation revoked, and off every team roster.
 * Idempotent.
 */
export async function endEmployment(teamMemberId: unknown, actor: unknown, reason: string): Promise<void> {
  const member = await TeamMember.findOneAndUpdate(
    { _id: teamMemberId },
    { $set: { status: 'terminated' } },
    { new: true },
  );
  if (!member) return;
  await syncAccountStatus(member, reason);
  const { managedTeams } = await detachMemberFromTeams(member._id);
  if (managedTeams > 0) {
    await notifyPeople({
      type: 'HR_LIFECYCLE',
      title: 'Teams need a new manager',
      message: `${memberName(member)} has left and still manages ${managedTeams} team(s). Assign a new manager.`,
      permissions: ['manage_teams'],
    });
  }
  await recordHRAudit(actor, {
    action: 'employment_ended',
    entityType: 'teamMember',
    entityId: member._id,
    changes: { status: { to: 'terminated' }, managedTeams },
  });
  await refreshMemberCaches(member._id, 'terminated');
}

/** Tell final-settlement processors (once) that a completed separation needs its F&F. */
export async function notifySettlementDue(separation: Pick<ISeparation, '_id' | 'teamMember' | 'lastWorkingDate'>): Promise<void> {
  const claimed = await Separation.findOneAndUpdate(
    { _id: separation._id, settlementNotifiedAt: { $exists: false } },
    { $set: { settlementNotifiedAt: new Date() } },
  );
  if (!claimed) return;
  const member = await TeamMember.findById(separation.teamMember).select('firstName lastName').lean();
  const lwd = new Date(separation.lastWorkingDate).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  });
  await notifyPeople({
    type: 'HR_LIFECYCLE',
    title: 'Full and final settlement due',
    message: `${memberName(member)}'s separation is complete (last working day ${lwd}). Prepare the full and final settlement.`,
    permissions: ['process_settlement'],
  });
}

export const clearanceComplete = (s: Pick<ISeparation, 'clearanceStatus'>): boolean =>
  CLEARANCE_KEYS.every((k) => !!s.clearanceStatus?.[k]);

/** Complete a separation whose clearance is done and whose last working day has passed. */
export async function completeSeparation(separationId: unknown, actor: unknown): Promise<ISeparation | null> {
  const today = await orgToday();
  const where: Record<string, unknown> = { lastWorkingDate: { $lte: today } };
  for (const k of CLEARANCE_KEYS) where[`clearanceStatus.${k}`] = true;
  const done = await transition(Separation, separationId, 'approved', {
    $set: { status: 'completed', completedAt: new Date() },
  }, { where: where as any });
  if (!done) return null;
  const separation = done as unknown as ISeparation;
  if (!separation.accessEndedAt) {
    await endEmployment(separation.teamMember, actor, 'Your employment has ended.');
    await Separation.updateOne({ _id: separation._id }, { $set: { accessEndedAt: new Date() } });
  }
  await recordHRAudit(actor, { action: 'separation_completed', entityType: 'separation', entityId: separation._id });
  // Completion hands over to payroll for the final settlement, and chases the
  // exit interview if it was never held.
  await notifySettlementDue(separation);
  if (!separation.exitInterviewCompleted) {
    const member = await TeamMember.findById(separation.teamMember).select('firstName lastName').lean();
    await notifyPeople({
      type: 'HR_LIFECYCLE',
      title: 'Exit interview outstanding',
      message: `${memberName(member)}'s separation is complete but no exit interview is recorded.`,
      permissions: ['conduct_exit_interview'],
    });
  }
  await signalLifecycleChange('separation', separation._id, separation.teamMember);
  return separation;
}

/**
 * The daily lifecycle job (organisation calendar days):
 *  - applies approved promotions and transfers whose effective date has come;
 *  - ends access for approved separations whose last working day has passed,
 *    and completes those whose clearance is done;
 *  - reminds probation reviewers PROBATION_REMINDER_DAYS before an end date.
 * Every step claims its record atomically, so reruns and parallel instances are safe.
 */
export async function runLifecycleJobs(actor?: unknown): Promise<{
  promotions: number; transfers: number; accessEnded: number; separationsCompleted: number; probationReminders: number;
}> {
  const today = await orgToday();
  const systemActor = actor ?? null;
  const out = { promotions: 0, transfers: 0, accessEnded: 0, separationsCompleted: 0, probationReminders: 0 };

  const duePromotions = await Promotion.find({ status: 'approved', effectiveDate: { $lte: today } })
    .select('_id approvedBy').limit(200).lean();
  for (const p of duePromotions) {
    if (await applyPromotion(p._id, systemActor ?? p.approvedBy)) out.promotions += 1;
  }

  const dueTransfers = await Transfer.find({ status: 'approved', effectiveDate: { $lte: today } })
    .select('_id approvedBy').limit(200).lean();
  for (const t of dueTransfers) {
    if (await applyTransfer(t._id, systemActor ?? t.approvedBy)) out.transfers += 1;
  }

  // Access ends at the close of the last working day.
  const leaving = await Separation.find({ status: 'approved', lastWorkingDate: { $lt: today } })
    .select('_id teamMember approvedBy accessEndedAt clearanceStatus lastWorkingDate').limit(200).lean();
  for (const s of leaving) {
    if (!s.accessEndedAt) {
      const claimed = await Separation.findOneAndUpdate(
        { _id: s._id, accessEndedAt: { $exists: false } },
        { $set: { accessEndedAt: new Date() } },
      );
      if (claimed) {
        await endEmployment(s.teamMember, systemActor ?? s.approvedBy, 'Your last working day has passed.');
        out.accessEnded += 1;
      }
    }
    if (clearanceComplete(s) && (await completeSeparation(s._id, systemActor ?? s.approvedBy))) {
      out.separationsCompleted += 1;
    }
  }

  const horizon = addDays(today, PROBATION_REMINDER_DAYS);
  const ending = await Probation.find({ status: { $in: ['ongoing', 'extended'] }, endDate: { $lte: horizon } })
    .select('_id teamMember endDate reminderSentFor').limit(500).lean();
  for (const p of ending) {
    if (p.reminderSentFor && new Date(p.reminderSentFor).getTime() === new Date(p.endDate).getTime()) continue;
    const claimed = await Probation.findOneAndUpdate(
      { _id: p._id, $or: [{ reminderSentFor: { $exists: false } }, { reminderSentFor: { $ne: p.endDate } }] },
      { $set: { reminderSentFor: p.endDate } },
    );
    if (!claimed) continue;
    const member = await TeamMember.findById(p.teamMember).select('firstName lastName manager').lean();
    const managerUser = member?.manager
      ? (await TeamMember.findById(member.manager).select('userId').lean())?.userId
      : null;
    const endLabel = new Date(p.endDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    await notifyPeople({
      type: 'HR_LIFECYCLE',
      title: 'Probation review due',
      message: `${memberName(member)}'s probation ${new Date(p.endDate) < today ? 'ended' : 'ends'} on ${endLabel}. Confirm, extend or end it.`,
      users: managerUser ? [managerUser] : [],
      permissions: ['manage_probation'],
    });
    out.probationReminders += 1;
  }

  if (Object.values(out).some((n) => n > 0)) logger.info(`Lifecycle job: ${JSON.stringify(out)}`);
  return out;
}

/** Location name for display on a transfer, or undefined. */
export async function locationName(id: unknown): Promise<string | undefined> {
  if (!id) return undefined;
  return (await Location.findById(id).select('name').lean())?.name;
}
