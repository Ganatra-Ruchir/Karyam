import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Policy, { IPolicy } from '../models/Policy';
import PolicyVersion from '../models/PolicyVersion';
import PolicyAcknowledgment from '../models/PolicyAcknowledgment';
import PolicyAnalytics from '../models/PolicyAnalytics';
import TeamMember, { TEAM_MEMBER_FIELDS } from '../models/TeamMember';
import Department from '../models/Department';
import HRAuditLog from '../models/HRAuditLog';
import { invalidateOverallAnalyticsCache } from './policyAnalyticsController';
import { logPolicyAccess } from './policyAccessLogController';
import { logger } from '../utils/logger';
import { holdsAllPermissions } from '../utils/authorization';
import { pickFields } from '../utils/pickFields';
import { findLinkedTeamMemberId } from '../utils/teamMemberResolver';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import {
  acknowledgmentDeadline,
  departmentAudienceLabels,
  inEffectPolicyFilter,
  isMemberTargeted,
  isPolicyInEffect,
  normalizeTargetAudience,
  targetedMemberFilter,
} from '../services/policyAudienceService';
import { notifyPolicyPublished } from '../services/policyNotificationService';
import {
  PolicyEncryptionUnavailableError,
  readStoredFile,
  sendStoredFile,
  toStoredFile,
} from '../services/policyFileService';
import { isEncryptionEnabled } from '../services/policyEncryption';

const ACK_TYPES = ['mandatory_immediate', 'mandatory_grace', 'optional'] as const;
const DAY_MS = 24 * 60 * 60 * 1000;

const userOf = (req: Request): any => (req as any).user;
const isTrue = (value: unknown): boolean => value === true || value === 'true';

/** Holders of view_policies see every policy; everyone else only those aimed at them. */
const canSeeAllPolicies = (req: Request): boolean => holdsAllPermissions(userOf(req), ['view_policies']);
const canSeeAcknowledgments = (req: Request): boolean => holdsAllPermissions(userOf(req), ['view_policy_acknowledgments']);

const audit = (req: Request, action: string, entityId: unknown, details?: Record<string, unknown>) =>
  HRAuditLog.create({
    action,
    entityType: 'policy',
    entityId,
    performedBy: userOf(req)._id,
    ipAddress: req.ip,
    userAgent: req.get('user-agent'),
    changes: details,
  }).catch((err: Error) => logger.warn('Policy audit log failed', { action, error: err?.message }));

const parseDate = (value: unknown): Date | null => {
  if (value === undefined || value === null || value === '') return null;
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
};

type PolicyInput = Partial<Pick<IPolicy, 'title' | 'description' | 'category' | 'version' | 'isMandatory'
  | 'acknowledgmentType' | 'gracePeriodDays' | 'requiresOtp' | 'effectiveDate' | 'expiryDate' | 'targetAudience'>>;

/**
 * Validate the editable policy fields. `partial` allows omitting fields on
 * update; whatever is present is checked the same way as on create.
 */
const validatePolicyInput = async (
  body: Record<string, any>,
  { partial, current }: { partial: boolean; current?: IPolicy },
): Promise<{ data: PolicyInput } | { error: string }> => {
  const data: PolicyInput & { $unset?: Record<string, 1> } = {};
  const has = (key: string) => body[key] !== undefined;

  for (const key of ['title', 'description', 'category'] as const) {
    if (has(key)) {
      const value = String(body[key] ?? '').trim();
      if (!value) return { error: `${key} is required` };
      data[key] = value;
    } else if (!partial) {
      return { error: `${key} is required` };
    }
  }
  if (data.title && data.title.length > 200) return { error: 'Title is too long' };
  if (data.category && data.category.length > 100) return { error: 'Category is too long' };

  if (has('version')) {
    const version = String(body.version ?? '').trim();
    if (!/^\d+(\.\d+){0,2}$/.test(version)) return { error: 'Version must look like 1, 1.0 or 1.0.0' };
    data.version = version;
  }
  if (has('isMandatory')) data.isMandatory = isTrue(body.isMandatory);
  if (has('requiresOtp')) data.requiresOtp = isTrue(body.requiresOtp);

  const ackType = has('acknowledgmentType') ? body.acknowledgmentType : current?.acknowledgmentType ?? 'optional';
  if (!ACK_TYPES.includes(ackType)) return { error: 'Invalid acknowledgment type' };
  if (has('acknowledgmentType')) data.acknowledgmentType = ackType;

  if (has('gracePeriodDays') && body.gracePeriodDays !== '' && body.gracePeriodDays !== null) {
    const days = Number(body.gracePeriodDays);
    if (!Number.isInteger(days) || days < 1 || days > 365) return { error: 'Grace period must be between 1 and 365 days' };
    data.gracePeriodDays = days;
  }
  const graceDays = data.gracePeriodDays ?? current?.gracePeriodDays;
  if (ackType === 'mandatory_grace' && !graceDays) return { error: 'A grace period is required for this acknowledgment type' };

  if (has('effectiveDate')) {
    const effective = parseDate(body.effectiveDate);
    if (!effective) return { error: 'A valid effective date is required' };
    data.effectiveDate = effective;
  } else if (!partial) {
    return { error: 'A valid effective date is required' };
  }
  if (has('expiryDate')) {
    if (body.expiryDate === '' || body.expiryDate === null) {
      data.$unset = { expiryDate: 1 };
    } else {
      const expiry = parseDate(body.expiryDate);
      if (!expiry) return { error: 'Expiry date is not a valid date' };
      data.expiryDate = expiry;
    }
  }
  const effective = data.effectiveDate ?? current?.effectiveDate;
  const expiry = data.expiryDate ?? (data.$unset ? undefined : current?.expiryDate);
  if (effective && expiry && expiry.getTime() <= new Date(effective).getTime()) {
    return { error: 'Expiry date must be after the effective date' };
  }

  if (has('targetAudience') || !partial) {
    const result = await normalizeTargetAudience(body.targetAudience);
    if ('error' in result) return result;
    data.targetAudience = result.audience;
  }
  return { data };
};

const toPublicPolicy = (policy: IPolicy | Record<string, any>) => {
  const plain: Record<string, any> = typeof (policy as IPolicy).toObject === 'function' ? (policy as IPolicy).toObject() : { ...policy };
  delete plain.filePath;
  delete plain.encryption;
  return plain;
};

/**
 * Department audiences store ids; readers need names. Adds
 * `targetAudience.departmentNames` alongside, in the same order.
 */
const withDepartmentNames = async (policies: Record<string, any>[]) => {
  const values = [...new Set(policies.flatMap((p) =>
    p.targetAudience?.type === 'department' ? (p.targetAudience.departments ?? []).map(String) : []))];
  if (!values.length) return policies;
  const labels = await departmentAudienceLabels(values);
  const byValue = new Map(values.map((v, i) => [v, labels[i]]));
  return policies.map((p) => (p.targetAudience?.type === 'department'
    ? {
        ...p,
        targetAudience: {
          ...p.targetAudience,
          departmentNames: (p.targetAudience.departments ?? []).map((v: unknown) => byValue.get(String(v)) ?? String(v)),
        },
      }
    : p));
};

export const getPolicyMeta = (_req: Request, res: Response) => {
  res.json({ encryptionAvailable: isEncryptionEnabled() });
};

/**
 * Choices for the targeting pickers: departments, roles (positions) and active
 * members. `departmentOptions` is what a policy audience stores (Department
 * ids; the original fixed names while an organisation has no departments
 * yet). `departments` stays a list of names for group rules, which match on
 * the member's department name.
 */
export const getAudienceOptions = async (_req: Request, res: Response) => {
  try {
    const [departmentDocs, positions, members] = await Promise.all([
      Department.find({ isActive: true }).select('_id name').sort({ name: 1 }).lean(),
      TeamMember.distinct('position', { status: 'active' }),
      TeamMember.find({ status: 'active' })
        .select('_id firstName lastName teamMemberId department position')
        .sort({ firstName: 1, lastName: 1 })
        .lean(),
    ]);
    const departmentOptions = departmentDocs.length
      ? departmentDocs.map((d) => ({ value: String(d._id), label: d.name }))
      : TEAM_MEMBER_FIELDS.map((name) => ({ value: name, label: name }));
    res.json({
      departments: departmentOptions.map((d) => d.label),
      departmentOptions,
      positions: (positions as string[]).filter(Boolean).sort((a, b) => a.localeCompare(b)),
      members: members.map((m) => ({
        _id: m._id,
        name: `${m.firstName} ${m.lastName}`.trim(),
        teamMemberId: m.teamMemberId,
        department: m.department,
        position: m.position,
      })),
    });
  } catch (error) {
    logger.error('Error loading audience options', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error loading audience options' });
  }
};

/** How many active members a target audience would reach (for the form). */
export const previewAudience = async (req: Request, res: Response) => {
  try {
    const result = await normalizeTargetAudience(req.body?.targetAudience);
    if ('error' in result) return res.status(400).json({ message: result.error });
    const count = await TeamMember.countDocuments(await targetedMemberFilter({ targetAudience: result.audience }));
    res.json({ count });
  } catch (error) {
    res.status(500).json({ message: 'Error previewing audience' });
  }
};

export const uploadPolicy = async (req: Request, res: Response) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'No file uploaded' });

    const body = pickFields(req.body, [
      'title', 'description', 'category', 'version', 'isMandatory', 'acknowledgmentType',
      'gracePeriodDays', 'targetAudience', 'effectiveDate', 'expiryDate', 'requiresOtp', 'isEncrypted',
    ]);
    if (body.version === undefined || body.version === '') body.version = '1.0';
    const validated = await validatePolicyInput(body, { partial: false });
    if ('error' in validated) return res.status(400).json({ message: validated.error });

    let stored;
    try {
      stored = toStoredFile(req.file, isTrue(body.isEncrypted));
    } catch (error) {
      if (error instanceof PolicyEncryptionUnavailableError) return res.status(400).json({ message: error.message });
      throw error;
    }

    const { $unset: _ignored, ...fields } = validated.data as PolicyInput & { $unset?: unknown };
    const policy = await Policy.create({
      ...fields,
      ...stored,
      uploadedBy: userOf(req)._id,
      status: 'draft',
    });

    // The first document is a version too: without this snapshot, uploading
    // v2 left no copy of what people originally signed.
    await PolicyVersion.create({
      policyId: policy._id,
      version: policy.version,
      title: policy.title,
      description: policy.description,
      ...stored,
      changes: 'Initial version',
      changeType: 'major',
      requiresReacknowledgment: false,
      createdBy: userOf(req)._id,
    });

    await audit(req, 'policy_uploaded', policy._id);
    res.status(201).json(toPublicPolicy(policy));
  } catch (error: any) {
    logger.error('Error uploading policy', { error: error?.message });
    res.status(400).json({ message: error?.name === 'ValidationError' ? error.message : 'Error uploading policy' });
  }
};

export const getAllPolicies = async (req: Request, res: Response) => {
  try {
    const filter: Record<string, unknown> = {};
    const { status, category } = req.query;
    if (typeof status === 'string' && ['draft', 'published', 'archived', 'scheduled'].includes(status)) filter.status = status;
    if (typeof category === 'string' && category) filter.category = category;

    const policies = await Policy.find(filter)
      .populate('uploadedBy', 'name email')
      .populate('publishedBy', 'name email')
      .populate('targetAudience.groups', 'name memberCount')
      .sort({ createdAt: -1 })
      .lean();
    res.json(await withDepartmentNames(policies.map(toPublicPolicy)));
  } catch (error) {
    res.status(500).json({ message: 'Error fetching policies' });
  }
};

export const getPolicyById = async (req: Request, res: Response) => {
  try {
    const policy = await Policy.findById(req.params.id)
      .populate('uploadedBy', 'name email')
      .populate('publishedBy', 'name email')
      .populate('targetAudience.teamMembers', 'firstName lastName teamMemberId')
      .populate('targetAudience.groups', 'name memberCount');
    if (!policy) return res.status(404).json({ message: 'Policy not found' });
    const [decorated] = await withDepartmentNames([toPublicPolicy(policy)]);
    res.json(decorated);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching policy' });
  }
};

/** In-effect policies aimed at the caller (all of them for view_policies holders). */
export const getPublishedPolicies = async (req: Request, res: Response) => {
  try {
    const policies = await Policy.find(inEffectPolicyFilter())
      .populate('publishedBy', 'name email')
      .sort({ publishedAt: -1 })
      .lean();
    if (canSeeAllPolicies(req)) return res.json(policies.map(toPublicPolicy));

    const memberId = await findLinkedTeamMemberId(userOf(req));
    if (!memberId) return res.json([]);
    const visible = [];
    for (const policy of policies) {
      if (await isMemberTargeted(policy, memberId)) visible.push(toPublicPolicy(policy));
    }
    res.json(visible);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching published policies' });
  }
};

/**
 * One policy for reading/acknowledging. Others' drafts, archived versions and
 * policies aimed at someone else are invisible (404) unless the caller holds
 * view_policies.
 */
export const getPublishedPolicyById = async (req: Request, res: Response) => {
  try {
    const policy = await Policy.findById(req.params.id).populate('publishedBy', 'name email');
    if (!policy) return res.status(404).json({ message: 'Policy not found' });

    const memberId = await findLinkedTeamMemberId(userOf(req));
    const targeted = !!memberId && isPolicyInEffect(policy) && (await isMemberTargeted(policy, memberId));
    if (!targeted && !canSeeAllPolicies(req)) return res.status(404).json({ message: 'Policy not found' });

    let acknowledgment = null;
    if (memberId) {
      acknowledgment = await PolicyAcknowledgment.findOne({
        policyId: policy._id,
        teamMemberId: memberId,
        isValid: true,
        ...(policy.acknowledgmentCycleStartedAt ? { acknowledgedAt: { $gte: policy.acknowledgmentCycleStartedAt } } : {}),
      }).select('acknowledgedAt policyVersion verificationMethod').lean();
    }

    logPolicyAccess(policy._id.toString(), userOf(req)._id, 'view', req, memberId?.toString());
    res.json({
      ...toPublicPolicy(policy),
      canAcknowledge: targeted && !acknowledgment,
      acknowledgment,
      deadline: acknowledgmentDeadline(policy),
    });
  } catch (error) {
    res.status(500).json({ message: 'Error fetching policy' });
  }
};

export const updatePolicy = async (req: Request, res: Response) => {
  try {
    const current = await Policy.findById(req.params.id);
    if (!current) return res.status(404).json({ message: 'Policy not found' });

    const body = pickFields(req.body, [
      'title', 'description', 'category', 'version', 'isMandatory', 'acknowledgmentType',
      'gracePeriodDays', 'targetAudience', 'effectiveDate', 'expiryDate', 'requiresOtp', 'status',
    ]);

    // The version of a live policy only moves through a new upload (policy
    // versions), which keeps the document and re-acknowledgment rules together.
    if (body.version !== undefined && body.version !== current.version && current.status !== 'draft') {
      return res.status(400).json({ message: 'Upload a new version to change the version of a published policy' });
    }

    const validated = await validatePolicyInput(body, { partial: true, current });
    if ('error' in validated) return res.status(400).json({ message: validated.error });
    const { $unset, ...set } = validated.data as PolicyInput & { $unset?: Record<string, 1> };

    let from: string[] | null = null;
    const update: Record<string, any> = { $set: set };
    if ($unset) update.$unset = $unset;
    if (body.status !== undefined && body.status !== current.status) {
      // Publishing has its own endpoint (notifications, acknowledgment cycle).
      if (body.status === 'archived') {
        from = ['draft', 'published', 'scheduled'];
        update.$set.status = 'archived';
        update.$set.scheduledForPublish = false;
      } else if (body.status === 'draft') {
        from = ['scheduled'];
        update.$set.status = 'draft';
        update.$set.scheduledForPublish = false;
      } else {
        return res.status(400).json({ message: 'Use the publish endpoint to publish a policy' });
      }
    }

    const policy = from
      ? await transition(Policy, current._id, from, update)
      : await Policy.findByIdAndUpdate(current._id, update, { new: true, runValidators: true });
    if (!policy) return res.status(409).json(TRANSITION_CONFLICT);

    await audit(req, policy.status === 'archived' && current.status !== 'archived' ? 'policy_archived' : 'policy_updated', policy._id);
    invalidateOverallAnalyticsCache();
    res.json(toPublicPolicy(policy));
  } catch (error: any) {
    res.status(400).json({ message: error?.name === 'ValidationError' ? error.message : 'Error updating policy' });
  }
};

/**
 * Move a policy to published. The first publish opens the acknowledgment
 * cycle; re-publishing an archived policy keeps it and does not notify again
 * for a version people were already told about.
 */
const publishNow = async (policyId: unknown, from: string[], publishedBy?: unknown): Promise<IPolicy | null> => {
  const current = await Policy.findById(policyId).select('effectiveDate acknowledgmentCycleStartedAt publishedAt');
  if (!current) return null;
  const now = new Date();
  const set: Record<string, unknown> = { status: 'published', scheduledForPublish: false };
  if (publishedBy) set.publishedBy = publishedBy;
  if (!current.publishedAt) set.publishedAt = now;
  if (!current.acknowledgmentCycleStartedAt) {
    set.acknowledgmentCycleStartedAt = new Date(Math.max(now.getTime(), new Date(current.effectiveDate).getTime()));
  }
  return transition(Policy, current._id, from, { $set: set });
};

export const publishPolicy = async (req: Request, res: Response) => {
  try {
    const existing = await Policy.findById(req.params.id).select('expiryDate');
    if (!existing) return res.status(404).json({ message: 'Policy not found' });
    if (existing.expiryDate && existing.expiryDate.getTime() < Date.now()) {
      return res.status(400).json({ message: 'This policy has already expired. Change the expiry date before publishing it.' });
    }

    const policy = await publishNow(existing._id, ['draft', 'archived', 'scheduled'], userOf(req)._id);
    if (!policy) return res.status(409).json(TRANSITION_CONFLICT);

    await audit(req, 'policy_published', policy._id);
    notifyPolicyPublished(policy._id).catch((err) =>
      logger.warn('Error sending policy notifications', { err: err?.message }),
    );
    invalidateOverallAnalyticsCache();
    res.json(toPublicPolicy(policy));
  } catch (error) {
    res.status(400).json({ message: 'Error publishing policy' });
  }
};

export const deletePolicy = async (req: Request, res: Response) => {
  try {
    const policy = await Policy.findById(req.params.id).select('_id title');
    if (!policy) return res.status(404).json({ message: 'Policy not found' });

    // Signed acknowledgments are compliance evidence; a policy that has any is
    // archived, never deleted.
    if (await PolicyAcknowledgment.exists({ policyId: policy._id })) {
      return res.status(409).json({ message: 'This policy has acknowledgments on record. Archive it instead of deleting it.' });
    }

    await Promise.all([
      policy.deleteOne(),
      PolicyVersion.deleteMany({ policyId: policy._id }),
      PolicyAnalytics.deleteMany({ policyId: policy._id }),
    ]);
    await audit(req, 'policy_deleted', policy._id, { title: policy.title });
    invalidateOverallAnalyticsCache();
    res.json({ message: 'Policy deleted successfully' });
  } catch (error: any) {
    res.status(500).json({ message: 'Error deleting policy' });
  }
};

/** The caller's own team member, or the requested one when the caller may see everyone's status. */
const resolveSubjectMember = async (req: Request, res: Response): Promise<mongoose.Types.ObjectId | null> => {
  const { teamMemberId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(teamMemberId)) {
    res.status(400).json({ message: 'Invalid team member id' });
    return null;
  }
  const own = await findLinkedTeamMemberId(userOf(req));
  if (own && own.toString() === teamMemberId) return own;
  if (canSeeAcknowledgments(req)) {
    if (!(await TeamMember.exists({ _id: teamMemberId }))) {
      res.status(404).json({ message: 'Team Member not found' });
      return null;
    }
    return new mongoose.Types.ObjectId(teamMemberId);
  }
  res.status(403).json({ message: 'You can only view your own policies' });
  return null;
};

const SUMMARY_FIELDS = 'title description category version acknowledgmentType gracePeriodDays requiresOtp effectiveDate expiryDate publishedAt acknowledgmentCycleStartedAt targetAudience status fileName mimeType isEncrypted';

/** Every in-effect policy the member is targeted by and has not acknowledged in the current cycle. */
const pendingPoliciesFor = async (teamMemberId: mongoose.Types.ObjectId) => {
  const member = await TeamMember.findById(teamMemberId).select('status').lean();
  if (!member || member.status !== 'active') return [];

  const policies = await Policy.find(inEffectPolicyFilter()).select(SUMMARY_FIELDS).lean();
  const [validAcks, revokedPolicyIds] = await Promise.all([
    PolicyAcknowledgment.find({ teamMemberId, isValid: true }).select('policyId acknowledgedAt').lean(),
    PolicyAcknowledgment.distinct('policyId', { teamMemberId, isValid: false }),
  ]);
  const previouslySigned = new Set(revokedPolicyIds.map((id: unknown) => String(id)));
  const now = Date.now();

  const pending: Array<Record<string, any> & { acknowledgmentType: IPolicy['acknowledgmentType']; isOverdue: boolean }> = [];
  for (const policy of policies) {
    if (!(await isMemberTargeted(policy, teamMemberId))) continue;
    const cycleStart = policy.acknowledgmentCycleStartedAt ? new Date(policy.acknowledgmentCycleStartedAt).getTime() : null;
    const acknowledged = validAcks.some((a) =>
      String(a.policyId) === String(policy._id)
      && (cycleStart === null || new Date(a.acknowledgedAt).getTime() >= cycleStart));
    if (acknowledged) continue;

    const deadline = acknowledgmentDeadline(policy);
    const daysRemaining = policy.acknowledgmentType === 'mandatory_grace' && deadline
      ? Math.ceil((deadline.getTime() - now) / DAY_MS)
      : null;
    pending.push({
      ...toPublicPolicy(policy),
      acknowledgmentType: policy.acknowledgmentType,
      deadline,
      daysRemaining,
      isOverdue: daysRemaining !== null && deadline !== null && deadline.getTime() < now,
      requiresReacknowledgment: previouslySigned.has(String(policy._id)),
    });
  }
  return pending;
};

export const getPendingPoliciesForTeamMember = async (req: Request, res: Response) => {
  try {
    const teamMemberId = await resolveSubjectMember(req, res);
    if (!teamMemberId) return;
    res.json(await pendingPoliciesFor(teamMemberId));
  } catch (error) {
    res.status(500).json({ message: 'Error fetching pending policies' });
  }
};

export const checkPolicyCompliance = async (req: Request, res: Response) => {
  try {
    const teamMemberId = await resolveSubjectMember(req, res);
    if (!teamMemberId) return;
    const pending = await pendingPoliciesFor(teamMemberId);

    const mandatoryImmediate = pending.filter((p) => p.acknowledgmentType === 'mandatory_immediate');
    const mandatoryGrace = pending.filter((p) => p.acknowledgmentType === 'mandatory_grace');
    const optional = pending.filter((p) => p.acknowledgmentType === 'optional');
    const overdue = mandatoryGrace.filter((p) => p.isOverdue);

    res.json({
      isCompliant: mandatoryImmediate.length === 0 && overdue.length === 0,
      hasBlockingPolicies: mandatoryImmediate.length > 0,
      hasOverduePolicies: overdue.length > 0,
      hasGracePeriodPolicies: mandatoryGrace.length > 0,
      hasOptionalPolicies: optional.length > 0,
      counts: {
        total: pending.length,
        mandatoryImmediate: mandatoryImmediate.length,
        mandatoryGrace: mandatoryGrace.length,
        overdue: overdue.length,
        optional: optional.length,
      },
      policies: { mandatoryImmediate, mandatoryGrace, overdue, optional },
    });
  } catch (error) {
    res.status(500).json({ message: 'Error checking policy compliance' });
  }
};

/**
 * The current document, downloaded on demand. Managers (view_policies) may
 * fetch any status; everyone else only an in-effect policy aimed at them.
 */
export const getPolicyFile = async (req: Request, res: Response) => {
  try {
    const policy = await Policy.findById(req.params.id).select('+filePath');
    if (!policy) return res.status(404).json({ message: 'Policy not found' });

    const memberId = await findLinkedTeamMemberId(userOf(req));
    if (!canSeeAllPolicies(req)) {
      const allowed = !!memberId && isPolicyInEffect(policy) && (await isMemberTargeted(policy, memberId));
      if (!allowed) return res.status(404).json({ message: 'Policy not found' });
    }

    const file = readStoredFile(policy);
    if (!file) return res.status(500).json({ message: 'The stored policy document could not be read' });
    logPolicyAccess(policy._id.toString(), userOf(req)._id, 'download', req, memberId?.toString());
    sendStoredFile(res, file);
  } catch (error) {
    logger.error('Error retrieving policy file', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error retrieving policy file' });
  }
};

export const schedulePublishPolicy = async (req: Request, res: Response) => {
  try {
    const scheduledDate = parseDate(req.body?.scheduledDate);
    if (!scheduledDate) return res.status(400).json({ message: 'A valid scheduled date is required' });
    if (scheduledDate.getTime() <= Date.now()) return res.status(400).json({ message: 'The scheduled date must be in the future' });

    const exists = await Policy.findById(req.params.id).select('expiryDate');
    if (!exists) return res.status(404).json({ message: 'Policy not found' });
    if (exists.expiryDate && exists.expiryDate.getTime() <= scheduledDate.getTime()) {
      return res.status(400).json({ message: 'The policy would expire before it is published' });
    }

    const policy = await transition(Policy, req.params.id, ['draft', 'scheduled'], {
      $set: { effectiveDate: scheduledDate, status: 'scheduled', scheduledForPublish: true },
    });
    if (!policy) return res.status(409).json(TRANSITION_CONFLICT);

    await audit(req, 'policy_scheduled', policy._id, { scheduledDate });
    res.json({ message: 'Policy scheduled successfully', policy: toPublicPolicy(policy) });
  } catch (error) {
    res.status(400).json({ message: 'Error scheduling policy' });
  }
};

/** Hourly: publish scheduled policies whose date has come. */
export const checkScheduledPolicies = async () => {
  try {
    const due = await Policy.find({ status: 'scheduled', scheduledForPublish: true, effectiveDate: { $lte: new Date() } }).select('_id');
    for (const { _id } of due) {
      const policy = await publishNow(_id, ['scheduled']);
      if (!policy) continue;
      notifyPolicyPublished(policy._id).catch((err) =>
        logger.warn('Error sending scheduled policy notifications', { err: err?.message }),
      );
    }
    if (due.length) invalidateOverallAnalyticsCache();
  } catch (error) {
    logger.error('Error checking scheduled policies', { error: (error as Error)?.message });
  }
};
