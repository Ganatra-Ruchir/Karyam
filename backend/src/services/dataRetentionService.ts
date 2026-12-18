/**
 * Data retention: the organisation's retention policies, the export field set,
 * and the processing of approved anonymisation requests.
 *
 * Rules (defaults are configurable per data type in the policies):
 *  - Only a separated member (status `terminated`) can be anonymised, and only
 *    once the personal-data window counted from their last working day has
 *    passed. Setting that window to 0 allows erasure right after separation.
 *  - Anonymisation clears identity and contact fields on the member, their
 *    login and their appointment letters. It keeps the member id, employment
 *    dates, position, department and every payroll, PF, attendance and leave
 *    record — those are statutory books with their own retention periods.
 *  - Stored documents (ID proofs, CV, cheque) are deleted only when the
 *    documents policy says `delete` and its window has also passed.
 */
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import TeamMember from '../models/TeamMember';
import TeamMemberDocument from '../models/TeamMemberDocument';
import Separation from '../models/Separation';
import User from '../models/User';
import AppointmentLetter from '../models/AppointmentLetter';
import DataRetentionPolicy, {
  RETENTION_DATA_TYPES,
  RetentionAction,
  RetentionDataType,
} from '../models/DataRetentionPolicy';
import DataRetentionRequest, { IDataRetentionRequest } from '../models/DataRetentionRequest';
import { transition } from '../utils/transition';
import { recordHRAudit } from '../utils/hrAudit';
import { notifyPeople } from './peopleNotifications';
import { logger } from '../utils/logger';

const DAY_MS = 24 * 60 * 60 * 1000;
const DOCUMENT_BUCKET = 'teamMemberDocuments';
/** A request stuck in `processing` this long (crash mid-run) is picked up again. */
const STALE_PROCESSING_MS = 60 * 60 * 1000;
const BATCH_SIZE = 25;

export interface RetentionPolicyView {
  dataType: RetentionDataType;
  retentionPeriodDays: number;
  action: RetentionAction;
  legalBasis: string;
  description: string;
  allowedActions: RetentionAction[];
  isDefault: boolean;
  updatedAt?: Date;
}

/** Which actions make sense for each data type; statutory books are review-only. */
export const ALLOWED_ACTIONS: Record<RetentionDataType, RetentionAction[]> = {
  personal: ['anonymise', 'review'],
  documents: ['delete', 'review'],
  financial: ['review'],
  attendance: ['review'],
  performance: ['review'],
};

export const DEFAULT_POLICIES: Record<RetentionDataType, Omit<RetentionPolicyView, 'dataType' | 'allowedActions' | 'isDefault'>> = {
  personal: {
    retentionPeriodDays: 1095,
    action: 'anonymise',
    legalBasis: 'Limitation Act 1963 (3-year limitation for employment claims); DPDP Act 2023 purpose limitation',
    description: 'Contact details, address, date of birth, emergency contact and social profiles.',
  },
  documents: {
    retentionPeriodDays: 1095,
    action: 'delete',
    legalBasis: 'Kept for the limitation period, then erased under DPDP Act 2023',
    description: 'Uploaded ID proofs (Aadhaar, PAN), CV and cancelled cheque.',
  },
  financial: {
    retentionPeriodDays: 2920,
    action: 'review',
    legalBasis: 'Companies Act 2013 s.128 and Income Tax Act: books of account for 8 years',
    description: 'Salary records, payslips, reimbursements, full and final settlement, PF and ESI.',
  },
  attendance: {
    retentionPeriodDays: 2920,
    action: 'review',
    legalBasis: 'Labour law registers (wages, attendance, leave) retained with payroll records',
    description: 'Attendance, leave and overtime records.',
  },
  performance: {
    retentionPeriodDays: 1095,
    action: 'review',
    legalBasis: 'Kept for the limitation period for employment disputes',
    description: 'Reviews, goals, feedback and improvement plans.',
  },
};

export async function getRetentionPolicies(): Promise<RetentionPolicyView[]> {
  const stored = await DataRetentionPolicy.find({ scope: 'organisation' }).lean();
  const byType = new Map(stored.map((p) => [p.dataType, p]));
  return RETENTION_DATA_TYPES.map((dataType) => {
    const row = byType.get(dataType);
    const fallback = DEFAULT_POLICIES[dataType];
    return {
      dataType,
      retentionPeriodDays: row?.retentionPeriodDays ?? fallback.retentionPeriodDays,
      action: (row?.action as RetentionAction | undefined) ?? fallback.action,
      legalBasis: row?.legalBasis ?? fallback.legalBasis,
      description: row?.description ?? fallback.description,
      allowedActions: ALLOWED_ACTIONS[dataType],
      isDefault: !row,
      updatedAt: row?.updatedAt,
    };
  });
}

async function policyFor(dataType: RetentionDataType): Promise<RetentionPolicyView> {
  const all = await getRetentionPolicies();
  return all.find((p) => p.dataType === dataType)!;
}

/** Last working day from the completed separation, else when the record was terminated. */
export async function separationDateOf(teamMemberId: unknown): Promise<Date | null> {
  const separation = await Separation.findOne({ teamMember: teamMemberId, status: 'completed' })
    .sort({ lastWorkingDate: -1 })
    .select('lastWorkingDate')
    .lean<{ lastWorkingDate?: Date } | null>();
  if (separation?.lastWorkingDate) return new Date(separation.lastWorkingDate);
  const member = await TeamMember.findById(teamMemberId).select('status updatedAt').lean<{ status?: string; updatedAt?: Date } | null>();
  return member?.status === 'terminated' && member.updatedAt ? new Date(member.updatedAt) : null;
}

export interface AnonymisationEligibility {
  eligible: boolean;
  reason?: string;
  eligibleFrom?: Date;
}

export async function anonymisationEligibility(teamMemberId: unknown): Promise<AnonymisationEligibility> {
  const member = await TeamMember.findById(teamMemberId).select('status userId').lean<{ status?: string; userId?: unknown } | null>();
  if (!member) return { eligible: false, reason: 'Team member not found' };
  if (member.status !== 'terminated') {
    return { eligible: false, reason: 'Only a separated team member can be anonymised. Complete their separation first.' };
  }
  if (member.userId) {
    const user = await User.findById(member.userId).select('role').lean<{ role?: string } | null>();
    if (user?.role === 'root') return { eligible: false, reason: 'This record belongs to the system account' };
  }
  const personal = await policyFor('personal');
  if (personal.action !== 'anonymise') {
    return { eligible: false, reason: 'The personal data policy is set to review only, so nothing may be anonymised' };
  }
  const separatedOn = await separationDateOf(teamMemberId);
  if (!separatedOn) return { eligible: false, reason: 'No separation date is recorded for this team member' };
  const eligibleFrom = new Date(separatedOn.getTime() + personal.retentionPeriodDays * DAY_MS);
  if (Date.now() < eligibleFrom.getTime()) {
    return {
      eligible: false,
      eligibleFrom,
      reason: `Personal data must be kept until ${eligibleFrom.toISOString().slice(0, 10)} under the retention policy`,
    };
  }
  return { eligible: true, eligibleFrom };
}

/** Fields cleared on the member record by anonymisation (names only, for the audit trail). */
export const ANONYMISED_MEMBER_FIELDS = [
  'firstName', 'lastName', 'email', 'phone', 'dateOfBirth', 'address', 'emergencyContact',
  'socialProfiles', 'avatarUrl', 'gender', 'maritalStatus', 'bloodGroup', 'skills', 'documents',
] as const;

async function deleteStoredDocuments(teamMemberId: string): Promise<number> {
  const documents = await TeamMemberDocument.find({ teamMemberId }).select('_id fileId filePath').lean();
  if (documents.length === 0) return 0;
  const db = mongoose.connection.db;
  const bucket = db ? new mongoose.mongo.GridFSBucket(db as any, { bucketName: DOCUMENT_BUCKET }) : null;
  const publicRoot = path.resolve(__dirname, '../../public');
  for (const doc of documents) {
    try {
      if (doc.fileId && bucket) {
        await bucket.delete(doc.fileId as mongoose.Types.ObjectId);
      } else if (doc.filePath) {
        const target = path.resolve(publicRoot, String(doc.filePath).replace(/^[/\\]+/, ''));
        // Only ever unlink inside public/; a stored path cannot point elsewhere.
        if (target.startsWith(publicRoot + path.sep) && fs.existsSync(target)) fs.unlinkSync(target);
      }
    } catch (error) {
      logger.warn(`Retention: stored file for document ${doc._id} could not be removed: ${(error as Error)?.message}`);
    }
  }
  await TeamMemberDocument.deleteMany({ _id: { $in: documents.map((d) => d._id) } });
  return documents.length;
}

/** Idempotent: running it twice on the same member leaves the same result. */
export async function anonymiseTeamMember(teamMemberId: string): Promise<NonNullable<IDataRetentionRequest['result']>> {
  const member = await TeamMember.findById(teamMemberId).select('_id userId').lean<{ _id: unknown; userId?: unknown } | null>();
  if (!member) throw new Error('Team member not found');

  await TeamMember.updateOne(
    { _id: teamMemberId },
    {
      $set: {
        firstName: 'Former',
        lastName: 'Team Member',
        email: `former-${teamMemberId}@anonymised.invalid`,
        phone: 'redacted',
        skills: [],
        documents: [],
      },
      $unset: {
        dateOfBirth: 1, address: 1, emergencyContact: 1, socialProfiles: 1,
        avatarUrl: 1, gender: 1, maritalStatus: 1, bloodGroup: 1,
      },
    },
    { runValidators: false },
  );

  const fieldsCleared: string[] = [...ANONYMISED_MEMBER_FIELDS];

  if (member.userId) {
    const userId = String(member.userId);
    const result = await User.updateOne(
      { _id: userId, role: { $ne: 'root' } },
      {
        $set: { name: 'Former Team Member', email: `former-${userId}@anonymised.invalid`, status: 'inactive' },
        $unset: { avatarUrl: 1 },
      },
      { runValidators: false },
    );
    if (result.matchedCount > 0) fieldsCleared.push('user.name', 'user.email', 'user.avatarUrl');
  }

  const letters = await AppointmentLetter.updateMany(
    { teamMember: teamMemberId },
    {
      $set: { candidateName: 'Former Team Member', teamMemberName: 'Former Team Member' },
      $unset: {
        fatherName: 1, candidateAddress: 1, teamMemberAddress: 1, cnic: 1,
        'identifiers.pan': 1, 'identifiers.aadhaarLast4': 1,
      },
    },
    { runValidators: false },
  );
  if (letters.modifiedCount > 0) fieldsCleared.push('appointmentLetter.candidateName', 'appointmentLetter.address', 'appointmentLetter.identifiers');

  let documentsDeleted = 0;
  const documentsPolicy = await policyFor('documents');
  if (documentsPolicy.action === 'delete') {
    const separatedOn = await separationDateOf(teamMemberId);
    const windowEnds = separatedOn ? separatedOn.getTime() + documentsPolicy.retentionPeriodDays * DAY_MS : Infinity;
    if (Date.now() >= windowEnds) documentsDeleted = await deleteStoredDocuments(teamMemberId);
  }

  return { fieldsCleared, documentsDeleted, lettersRedacted: letters.modifiedCount };
}

/**
 * Processes approved anonymisation requests. Safe to run concurrently and
 * repeatedly: each request is claimed with an atomic transition first.
 */
export async function processDataRetentionRequests(): Promise<{ processed: number }> {
  const staleBefore = new Date(Date.now() - STALE_PROCESSING_MS);
  const candidates = await DataRetentionRequest.find({
    type: 'anonymise',
    $or: [{ status: 'approved' }, { status: 'processing', processingStartedAt: { $lt: staleBefore } }],
  })
    .sort({ decidedAt: 1 })
    .limit(BATCH_SIZE)
    .select('_id status')
    .lean();

  let processed = 0;
  for (const candidate of candidates) {
    const claimed = await transition(
      DataRetentionRequest,
      candidate._id,
      candidate.status,
      { $set: { status: 'processing', processingStartedAt: new Date() } },
      candidate.status === 'processing' ? { where: { processingStartedAt: { $lt: staleBefore } } } : {},
    );
    if (!claimed) continue;
    const teamMemberId = String(claimed.teamMember);
    const actor = claimed.decidedBy ?? claimed.requestedBy;

    try {
      const eligibility = await anonymisationEligibility(teamMemberId);
      if (!eligibility.eligible) {
        await transition(DataRetentionRequest, claimed._id, 'processing', {
          $set: { status: 'failed', isOpen: false, failureReason: eligibility.reason, processedAt: new Date() },
        });
        await recordHRAudit(actor, {
          action: 'data_anonymisation_refused',
          entityType: 'retention',
          entityId: teamMemberId,
          changes: { requestId: String(claimed._id), reason: eligibility.reason },
        });
        await notifyPeople({
          type: 'HR_LIFECYCLE',
          title: 'Anonymisation not carried out',
          message: eligibility.reason ?? 'The request could not be processed.',
          users: [claimed.requestedBy],
        });
        continue;
      }

      const result = await anonymiseTeamMember(teamMemberId);
      await transition(DataRetentionRequest, claimed._id, 'processing', {
        $set: { status: 'processed', isOpen: false, processedAt: new Date(), result },
      });
      await recordHRAudit(actor, {
        action: 'data_anonymised',
        entityType: 'retention',
        entityId: teamMemberId,
        changes: {
          requestId: String(claimed._id),
          fieldsCleared: result.fieldsCleared,
          documentsDeleted: result.documentsDeleted,
          lettersRedacted: result.lettersRedacted,
        },
      });
      await notifyPeople({
        type: 'HR_LIFECYCLE',
        title: 'Personal data anonymised',
        message: `The anonymisation request was carried out. ${result.documentsDeleted} stored document(s) removed.`,
        users: [claimed.requestedBy],
      });
      processed += 1;
    } catch (error) {
      const message = (error as Error)?.message ?? 'Unknown error';
      logger.error(`Retention request ${claimed._id} failed: ${message}`);
      await transition(DataRetentionRequest, claimed._id, 'processing', {
        $set: { status: 'failed', isOpen: false, failureReason: message.slice(0, 500), processedAt: new Date() },
      });
    }
  }
  return { processed };
}

/**
 * The documented field set a data export contains. Payroll is not part of it:
 * payslips are available to the member through self-service, and salary is
 * released only under the payroll permissions.
 */
export const MEMBER_EXPORT_FIELD_SET = {
  profile: [
    'teamMemberId', 'firstName', 'lastName', 'email', 'phone', 'gender', 'dateOfBirth',
    'maritalStatus', 'bloodGroup', 'address', 'emergencyContact', 'skills', 'socialProfiles',
  ],
  employment: ['department', 'position', 'hireDate', 'status'],
  documents: ['documentType', 'documentName', 'isVerified', 'expiryDate', 'createdAt'],
  appointmentLetters: ['letterNumber', 'designation', 'department', 'joiningDate', 'status', 'issuedAt'],
} as const;

const pick = (source: Record<string, any> | null | undefined, fields: readonly string[]): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  if (!source) return out;
  for (const f of fields) if (source[f] !== undefined) out[f] = source[f];
  return out;
};

export async function buildMemberDataExport(teamMemberId: string) {
  const member = await TeamMember.findById(teamMemberId).lean<Record<string, any> | null>();
  if (!member) return null;
  const [documents, letters] = await Promise.all([
    TeamMemberDocument.find({ teamMemberId }).sort({ createdAt: -1 }).lean(),
    AppointmentLetter.find({ teamMember: teamMemberId, status: { $in: ['issued', 'accepted', 'revoked'] } }).sort({ createdAt: -1 }).lean(),
  ]);
  return {
    exportedAt: new Date().toISOString(),
    fieldSet: MEMBER_EXPORT_FIELD_SET,
    notes: [
      'Document numbers and files are not included; ask HR for a copy of a stored document.',
      'Payroll records are available from your payslips in self-service.',
    ],
    profile: pick(member, MEMBER_EXPORT_FIELD_SET.profile),
    employment: pick(member, MEMBER_EXPORT_FIELD_SET.employment),
    documents: documents.map((d) => pick(d as Record<string, any>, MEMBER_EXPORT_FIELD_SET.documents)),
    appointmentLetters: letters.map((l) => pick(l as Record<string, any>, MEMBER_EXPORT_FIELD_SET.appointmentLetters)),
  };
}

/** Flat list of every exported field, for the audit trail. */
export const exportedFieldNames = (): string[] =>
  Object.entries(MEMBER_EXPORT_FIELD_SET).flatMap(([section, fields]) => fields.map((f) => `${section}.${f}`));
