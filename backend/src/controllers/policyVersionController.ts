import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Policy, { IPolicy } from '../models/Policy';
import PolicyVersion from '../models/PolicyVersion';
import PolicyAcknowledgment from '../models/PolicyAcknowledgment';
import HRAuditLog from '../models/HRAuditLog';
import { logger } from '../utils/logger';
import { invalidateOverallAnalyticsCache } from './policyAnalyticsController';
import { notifyReacknowledgmentRequired } from '../services/policyNotificationService';
import {
  PolicyEncryptionUnavailableError,
  StoredPolicyFile,
  readStoredFile,
  sendStoredFile,
  toStoredFile,
} from '../services/policyFileService';

const CHANGE_TYPES = ['major', 'minor', 'patch'] as const;
type ChangeType = (typeof CHANGE_TYPES)[number];

const userOf = (req: Request): any => (req as any).user;
const isTrue = (value: unknown): boolean => value === true || value === 'true';

export const bumpVersion = (current: string, changeType: ChangeType): string => {
  const [major = 1, minor = 0, patch = 0] = String(current || '1.0').split('.').map((p) => parseInt(p, 10) || 0);
  if (changeType === 'major') return `${major + 1}.0.0`;
  if (changeType === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
};

/** Next free version number — a rollback can otherwise collide with an existing one. */
const nextFreeVersion = async (policyId: unknown, current: string, changeType: ChangeType): Promise<string> => {
  let candidate = bumpVersion(current, changeType);
  while (await PolicyVersion.exists({ policyId, version: candidate })) candidate = bumpVersion(candidate, 'patch');
  return candidate;
};

const storedFileOf = (doc: { filePath: string; fileName?: string; fileSize: number; mimeType: string; isEncrypted?: boolean; encryption?: any }): StoredPolicyFile => ({
  filePath: doc.filePath,
  fileName: doc.fileName || 'policy',
  fileSize: doc.fileSize,
  mimeType: doc.mimeType,
  isEncrypted: !!doc.isEncrypted,
  encryption: doc.isEncrypted ? { iv: doc.encryption?.iv, tag: doc.encryption?.tag, salt: doc.encryption?.salt } : undefined,
});

/**
 * Policies created before every upload was snapshotted have no version rows;
 * record the current document as its own version before anything replaces it.
 */
const ensureInitialSnapshot = async (policy: IPolicy, userId: unknown): Promise<void> => {
  if (await PolicyVersion.exists({ policyId: policy._id })) return;
  await PolicyVersion.create({
    policyId: policy._id,
    version: policy.version,
    title: policy.title,
    description: policy.description,
    ...storedFileOf(policy),
    changes: 'Initial version',
    changeType: 'major',
    requiresReacknowledgment: false,
    createdBy: policy.uploadedBy ?? userId,
    publishedAt: policy.publishedAt,
  });
};

/**
 * Make `file` the policy's current document at `version`. When everyone must
 * sign again, existing acknowledgments are invalidated and a new
 * acknowledgment cycle starts now, so the grace period runs from this version
 * rather than from the original publish.
 */
const applyVersion = async (
  policy: IPolicy,
  version: string,
  file: StoredPolicyFile,
  requiresReacknowledgment: boolean,
): Promise<void> => {
  const now = new Date();
  const set: Record<string, unknown> = {
    version,
    filePath: file.filePath,
    fileName: file.fileName,
    fileSize: file.fileSize,
    mimeType: file.mimeType,
    isEncrypted: file.isEncrypted,
  };
  const update: Record<string, unknown> = { $set: set };
  if (file.encryption) set.encryption = file.encryption;
  else update.$unset = { encryption: 1 };
  if (requiresReacknowledgment && policy.status === 'published') set.acknowledgmentCycleStartedAt = now;
  await Policy.updateOne({ _id: policy._id }, update);

  if (requiresReacknowledgment) {
    await PolicyAcknowledgment.updateMany(
      { policyId: policy._id, isValid: true },
      { $set: { isValid: false, invalidatedAt: now, invalidatedReason: `Version ${version} requires re-acknowledgment` } },
    );
    if (policy.status === 'published') {
      notifyReacknowledgmentRequired(policy._id).catch((err) =>
        logger.warn('Error sending version update notifications', { err: err?.message }),
      );
    }
  }
  invalidateOverallAnalyticsCache();
};

export const createPolicyVersion = async (req: Request, res: Response) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'No file uploaded' });
    const changes = typeof req.body?.changes === 'string' ? req.body.changes.trim() : '';
    if (!changes) return res.status(400).json({ message: 'Describe what changed in this version' });
    if (changes.length > 2000) return res.status(400).json({ message: 'Change description is too long' });
    const changeType: ChangeType = CHANGE_TYPES.includes(req.body?.changeType) ? req.body.changeType : 'minor';
    const requiresReacknowledgment = isTrue(req.body?.requiresReacknowledgment);

    const policy = await Policy.findById(req.params.policyId).select('+filePath');
    if (!policy) return res.status(404).json({ message: 'Policy not found' });
    if (policy.status === 'archived') return res.status(400).json({ message: 'Re-publish the policy before adding a version' });

    let file: StoredPolicyFile;
    try {
      file = toStoredFile(req.file, policy.isEncrypted);
    } catch (error) {
      if (error instanceof PolicyEncryptionUnavailableError) return res.status(400).json({ message: error.message });
      throw error;
    }

    await ensureInitialSnapshot(policy, userOf(req)._id);
    const newVersion = await nextFreeVersion(policy._id, policy.version, changeType);

    const policyVersion = await PolicyVersion.create({
      policyId: policy._id,
      version: newVersion,
      title: policy.title,
      description: policy.description,
      ...file,
      changes,
      changeType,
      requiresReacknowledgment,
      previousVersion: policy.version,
      createdBy: userOf(req)._id,
      publishedAt: policy.status === 'published' ? new Date() : undefined,
    });

    await applyVersion(policy, newVersion, file, requiresReacknowledgment);

    await HRAuditLog.create({
      action: 'policy_version_created',
      entityType: 'policy_version',
      entityId: policyVersion._id,
      performedBy: userOf(req)._id,
      changes: { policyId: policy._id, version: newVersion, changeType, requiresReacknowledgment },
    }).catch(() => undefined);

    const plain = policyVersion.toObject() as Record<string, unknown>;
    delete plain.filePath;
    delete plain.encryption;
    res.status(201).json(plain);
  } catch (error: any) {
    logger.error('Error creating policy version', { error: error?.message });
    res.status(400).json({ message: 'Error creating policy version' });
  }
};

export const getPolicyVersions = async (req: Request, res: Response) => {
  try {
    const versions = await PolicyVersion.find({ policyId: req.params.policyId })
      .select('-encryption')
      .populate('createdBy', 'name email')
      .sort({ createdAt: -1 })
      .lean();
    res.json(versions);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching policy versions' });
  }
};

export const getVersionById = async (req: Request, res: Response) => {
  try {
    const version = await PolicyVersion.findById(req.params.versionId)
      .select('-encryption')
      .populate('createdBy', 'name email')
      .populate('policyId', 'title category');
    if (!version) return res.status(404).json({ message: 'Version not found' });
    res.json(version);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching version' });
  }
};

/** Download the document exactly as it was at that version. */
export const getVersionFile = async (req: Request, res: Response) => {
  try {
    const version = await PolicyVersion.findById(req.params.versionId).select('+filePath');
    if (!version) return res.status(404).json({ message: 'Version not found' });
    const file = readStoredFile(version);
    if (!file) return res.status(500).json({ message: 'The stored document could not be read' });
    sendStoredFile(res, file);
  } catch (error) {
    logger.error('Error retrieving policy version file', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error retrieving version file' });
  }
};

export const compareVersions = async (req: Request, res: Response) => {
  try {
    const { versionId1, versionId2 } = req.params;
    if (![versionId1, versionId2].every((id) => mongoose.Types.ObjectId.isValid(id))) {
      return res.status(400).json({ message: 'Invalid version id' });
    }
    const [version1, version2] = await Promise.all([
      PolicyVersion.findById(versionId1).select('+filePath'),
      PolicyVersion.findById(versionId2).select('+filePath'),
    ]);
    if (!version1 || !version2) return res.status(404).json({ message: 'One or both versions not found' });
    if (String(version1.policyId) !== String(version2.policyId)) {
      return res.status(400).json({ message: 'Both versions must belong to the same policy' });
    }

    const summary = (v: typeof version1) => ({
      version: v.version,
      title: v.title,
      description: v.description,
      changes: v.changes,
      fileName: v.fileName,
      fileSize: v.fileSize,
      createdAt: v.createdAt,
    });
    res.json({
      version1: summary(version1),
      version2: summary(version2),
      differences: {
        titleChanged: version1.title !== version2.title,
        descriptionChanged: version1.description !== version2.description,
        fileChanged: version1.filePath !== version2.filePath,
      },
    });
  } catch (error) {
    res.status(500).json({ message: 'Error comparing versions' });
  }
};

export const rollbackToVersion = async (req: Request, res: Response) => {
  try {
    const { policyId, versionId } = req.params;
    const [policy, version] = await Promise.all([
      Policy.findById(policyId).select('+filePath'),
      PolicyVersion.findOne({ _id: versionId, policyId }).select('+filePath'),
    ]);
    if (!policy || !version) return res.status(404).json({ message: 'Policy or version not found' });
    if (version.version === policy.version) return res.status(400).json({ message: 'That version is already current' });

    const requiresReacknowledgment = isTrue(req.body?.requiresReacknowledgment);
    await ensureInitialSnapshot(policy, userOf(req)._id);
    const rollbackVersion = await nextFreeVersion(policy._id, policy.version, 'patch');
    const file = storedFileOf(version);

    await PolicyVersion.create({
      policyId: policy._id,
      version: rollbackVersion,
      title: policy.title,
      description: policy.description,
      ...file,
      changes: `Rolled back to version ${version.version}`,
      changeType: 'patch',
      requiresReacknowledgment,
      previousVersion: policy.version,
      createdBy: userOf(req)._id,
      publishedAt: policy.status === 'published' ? new Date() : undefined,
    });
    await applyVersion(policy, rollbackVersion, file, requiresReacknowledgment);

    await HRAuditLog.create({
      action: 'policy_rollback',
      entityType: 'policy',
      entityId: policy._id,
      performedBy: userOf(req)._id,
      changes: { rolledBackToVersion: version.version, newVersion: rollbackVersion },
    }).catch(() => undefined);

    res.json({ message: 'Policy rolled back successfully', version: rollbackVersion });
  } catch (error) {
    logger.error('Error rolling back policy', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error rolling back policy' });
  }
};
