/**
 * Training notifications: enrolment, the start-of-programme reminder, the
 * outcome, the certificate, and certification expiry.
 *
 * Every notice is persisted in-app through `notifyPeople` (which also pushes it
 * to the recipient's socket) and, where the member has an address, emailed.
 * Email bodies are built from escaped values only — programme titles, locations
 * and names are typed by people and must not become markup in someone's inbox.
 *
 * None of these throw: a notice that cannot be delivered must not undo the
 * action that triggered it.
 */
import mongoose from 'mongoose';
import TeamMember from '../models/TeamMember';
import TrainingProgram from '../models/TrainingProgram';
import CourseEnrollment from '../models/CourseEnrollment';
import Certification from '../models/Certification';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import { zonedDayStart } from '../constants/workingHours';
import { sendEmail } from '../utils/emailService';
import { logger } from '../utils/logger';
import { notifyPeople } from './peopleNotifications';

/** Days ahead of a programme's start that enrolled members are reminded. */
export const TRAINING_REMINDER_DAYS_AHEAD = 2;
/** Days ahead of a certification's expiry that its holder is warned. */
export const CERTIFICATION_EXPIRY_WARNING_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

export const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** A calendar day (stored at UTC midnight) as people in India write it. */
const formatDay = (value: Date | string | undefined | null): string => {
  if (!value) return '';
  return new Date(value).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
};

const fullName = (m: { firstName?: string; lastName?: string } | null | undefined): string =>
  `${m?.firstName ?? ''} ${m?.lastName ?? ''}`.trim() || 'Team Member';

/** Email is a courtesy on top of the in-app notice; a failure is logged, not raised. */
async function emailMember(to: string | undefined, subject: string, bodyHtml: string): Promise<void> {
  if (!to) return;
  try {
    await sendEmail({
      to,
      subject,
      html: `${bodyHtml}<p>Best regards,<br>Training &amp; Development Team</p>`,
    });
  } catch (error) {
    logger.warn(`Training email "${subject}" to ${to} failed: ${(error as Error)?.message}`);
  }
}

const loadEnrollment = (enrollmentId: unknown) =>
  CourseEnrollment.findById(enrollmentId)
    .populate('teamMember', 'firstName lastName email userId')
    .populate('program', 'title startDate endDate location mode passMark');

export const sendEnrollmentNotification = async (enrollmentId: unknown): Promise<void> => {
  try {
    const enrollment = await loadEnrollment(enrollmentId);
    if (!enrollment) return;
    const member = enrollment.teamMember as any;
    const program = enrollment.program as any;
    if (!member || !program) return;

    await notifyPeople({
      type: 'TRAINING',
      title: 'Enrolled in training',
      message: `You have been enrolled in "${program.title}", starting ${formatDay(program.startDate)}.`,
      teamMembers: [member._id],
    });
    await emailMember(
      member.email,
      `Enrolled in training: ${program.title}`,
      `<h2>Training enrolment</h2>
       <p>Dear ${escapeHtml(fullName(member))},</p>
       <p>You have been enrolled in the following training programme:</p>
       <ul>
         <li><strong>Programme:</strong> ${escapeHtml(program.title)}</li>
         <li><strong>Starts:</strong> ${escapeHtml(formatDay(program.startDate))}</li>
         <li><strong>Ends:</strong> ${escapeHtml(formatDay(program.endDate))}</li>
         <li><strong>Location:</strong> ${escapeHtml(program.location)}</li>
         <li><strong>Mode:</strong> ${escapeHtml(program.mode)}</li>
       </ul>`,
    );
  } catch (error) {
    logger.error(`Enrollment notification failed: ${(error as Error)?.message}`);
  }
};

/** The outcome — passed and completed, or did not meet the bar. */
export const sendCompletionNotification = async (enrollmentId: unknown): Promise<void> => {
  try {
    const enrollment = await loadEnrollment(enrollmentId);
    if (!enrollment) return;
    const member = enrollment.teamMember as any;
    const program = enrollment.program as any;
    if (!member || !program) return;

    const passed = enrollment.status === 'completed';
    const scoreText = typeof enrollment.score === 'number' ? ` Score: ${enrollment.score}%.` : '';
    await notifyPeople({
      type: 'TRAINING',
      title: passed ? 'Training completed' : 'Training result recorded',
      message: passed
        ? `You completed "${program.title}".${scoreText}`
        : `Your result for "${program.title}" did not meet the pass criteria.${scoreText}`,
      teamMembers: [member._id],
    });
    await emailMember(
      member.email,
      passed ? `Training completed: ${program.title}` : `Training result: ${program.title}`,
      `<h2>${passed ? 'Congratulations!' : 'Training result'}</h2>
       <p>Dear ${escapeHtml(fullName(member))},</p>
       <p>${passed ? 'You have completed' : 'Your result has been recorded for'} the training programme
          <strong>${escapeHtml(program.title)}</strong>.</p>
       ${typeof enrollment.score === 'number' ? `<p>Score: <strong>${escapeHtml(enrollment.score)}%</strong></p>` : ''}
       ${passed ? '' : '<p>Please speak to your trainer about the next opportunity to attempt it.</p>'}`,
    );
  } catch (error) {
    logger.error(`Completion notification failed: ${(error as Error)?.message}`);
  }
};

export const sendCertificateIssuedNotification = async (enrollmentId: unknown): Promise<void> => {
  try {
    const enrollment = await loadEnrollment(enrollmentId);
    if (!enrollment) return;
    const member = enrollment.teamMember as any;
    const program = enrollment.program as any;
    if (!member || !program) return;

    await notifyPeople({
      type: 'TRAINING',
      title: 'Certificate issued',
      message: `Your certificate for "${program.title}" is ready to download from Training & Development.`,
      teamMembers: [member._id],
    });
    await emailMember(
      member.email,
      `Certificate issued: ${program.title}`,
      `<h2>Your certificate is ready</h2>
       <p>Dear ${escapeHtml(fullName(member))},</p>
       <p>Your certificate for <strong>${escapeHtml(program.title)}</strong> has been issued.
          Download it from Training &amp; Development in Karyam.</p>`,
    );
  } catch (error) {
    logger.error(`Certificate notification failed: ${(error as Error)?.message}`);
  }
};

/** Everyone still enrolled is told the programme they were on has been cancelled. */
export const sendProgramCancelledNotification = async (
  programId: unknown,
  teamMemberIds: unknown[],
): Promise<void> => {
  try {
    const program = await TrainingProgram.findById(programId).select('title').lean();
    if (!program || teamMemberIds.length === 0) return;
    await notifyPeople({
      type: 'TRAINING',
      title: 'Training cancelled',
      message: `"${program.title}" has been cancelled, and your enrolment on it has ended.`,
      teamMembers: teamMemberIds,
    });
  } catch (error) {
    logger.error(`Programme cancellation notification failed: ${(error as Error)?.message}`);
  }
};

export const sendSkillGapNotification = async (teamMemberId: unknown): Promise<void> => {
  try {
    if (!mongoose.isValidObjectId(String(teamMemberId))) return;
    const member = await TeamMember.findById(teamMemberId).select('firstName lastName email').lean();
    if (!member) return;
    await notifyPeople({
      type: 'TRAINING',
      title: 'Skill gap analysis completed',
      message: 'A skill gap analysis has been recorded for your role. Review it in Training & Development.',
      teamMembers: [member._id],
    });
    await emailMember(
      member.email,
      'Skill gap analysis completed',
      `<h2>Skill gap analysis</h2>
       <p>Dear ${escapeHtml(fullName(member))},</p>
       <p>A skill gap analysis has been completed for your role. Review it, and the recommended
          training, in Training &amp; Development.</p>`,
    );
  } catch (error) {
    logger.error(`Skill gap notification failed: ${(error as Error)?.message}`);
  }
};

/**
 * The daily training job.
 *
 *  - reminds members enrolled on a programme starting within
 *    TRAINING_REMINDER_DAYS_AHEAD days (each enrolment once — `reminderSentAt`
 *    is claimed atomically before sending, so a rerun or a second instance
 *    never sends it twice);
 *  - marks lapsed certifications expired;
 *  - warns holders of certifications expiring within
 *    CERTIFICATION_EXPIRY_WARNING_DAYS days, once each.
 *
 * Calendar days are the organisation's.
 */
export async function runTrainingReminders(): Promise<{ sent: number; expiryWarnings: number; expired: number }> {
  const timeZone = await resolveOrgTimeZone();
  const today = zonedDayStart(new Date(), timeZone);
  const reminderHorizon = new Date(today.getTime() + TRAINING_REMINDER_DAYS_AHEAD * DAY_MS);

  let sent = 0;
  const programs = await TrainingProgram.find({
    status: { $ne: 'cancelled' },
    startDate: { $gte: today, $lte: reminderHorizon },
  })
    .select('title startDate location mode')
    .lean();

  for (const program of programs) {
    const pending = await CourseEnrollment.find({
      program: program._id,
      status: { $in: ['enrolled', 'in-progress'] },
      reminderSentAt: { $exists: false },
    })
      .select('_id teamMember')
      .lean();

    for (const row of pending) {
      const claimed = await CourseEnrollment.findOneAndUpdate(
        { _id: row._id, reminderSentAt: { $exists: false } },
        { $set: { reminderSentAt: new Date() } },
        { new: true },
      )
        .populate('teamMember', 'firstName lastName email')
        .lean();
      if (!claimed) continue;
      const member = claimed.teamMember as any;
      if (!member) continue;

      await notifyPeople({
        type: 'TRAINING',
        title: 'Training starts soon',
        message: `"${program.title}" starts ${formatDay(program.startDate)}.`,
        teamMembers: [member._id],
      });
      await emailMember(
        member.email,
        `Reminder: training starts soon — ${program.title}`,
        `<h2>Training reminder</h2>
         <p>Dear ${escapeHtml(fullName(member))},</p>
         <p>Your training programme starts soon:</p>
         <ul>
           <li><strong>Programme:</strong> ${escapeHtml(program.title)}</li>
           <li><strong>Starts:</strong> ${escapeHtml(formatDay(program.startDate))}</li>
           <li><strong>Location:</strong> ${escapeHtml(program.location)}</li>
           <li><strong>Mode:</strong> ${escapeHtml(program.mode)}</li>
         </ul>`,
      );
      sent += 1;
    }
  }

  const expiredResult = await Certification.updateMany(
    { status: 'active', expiryDate: { $lt: today } },
    { $set: { status: 'expired' } },
  );

  let expiryWarnings = 0;
  const warningHorizon = new Date(today.getTime() + CERTIFICATION_EXPIRY_WARNING_DAYS * DAY_MS);
  const expiring = await Certification.find({
    status: 'active',
    expiryDate: { $gte: today, $lte: warningHorizon },
    expiryAlertSentAt: { $exists: false },
  })
    .select('_id')
    .lean();

  for (const row of expiring) {
    const claimed = await Certification.findOneAndUpdate(
      { _id: row._id, expiryAlertSentAt: { $exists: false } },
      { $set: { expiryAlertSentAt: new Date() } },
      { new: true },
    )
      .populate('teamMember', 'firstName lastName email')
      .lean();
    if (!claimed) continue;
    const member = claimed.teamMember as any;
    if (!member) continue;
    const daysLeft = Math.max(0, Math.round((new Date(claimed.expiryDate as Date).getTime() - today.getTime()) / DAY_MS));

    await notifyPeople({
      type: 'TRAINING',
      title: 'Certification expiring',
      message: `Your certification "${claimed.name}" expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'}.`,
      teamMembers: [member._id],
    });
    await emailMember(
      member.email,
      `Certification expiring soon: ${claimed.name}`,
      `<h2>Certification expiry</h2>
       <p>Dear ${escapeHtml(fullName(member))},</p>
       <p>Your certification <strong>${escapeHtml(claimed.name)}</strong> from
          ${escapeHtml(claimed.issuingOrganization)} expires on
          <strong>${escapeHtml(formatDay(claimed.expiryDate))}</strong>. Please arrange its renewal.</p>`,
    );
    expiryWarnings += 1;
  }

  if (sent || expiryWarnings || expiredResult.modifiedCount) {
    logger.info(
      `Training job: ${sent} reminder(s), ${expiryWarnings} expiry warning(s), ${expiredResult.modifiedCount} certification(s) expired`,
    );
  }
  return { sent, expiryWarnings, expired: expiredResult.modifiedCount };
}
