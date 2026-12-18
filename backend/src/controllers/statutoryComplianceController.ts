import { Request, Response } from 'express';
import mongoose from 'mongoose';
import StatutoryCompliance from '../models/StatutoryCompliance';
import HRAuditLog from '../models/HRAuditLog';
import TeamMember from '../models/TeamMember';
import { holdsAllPermissions } from '../utils/authorization';
import { pickFields } from '../utils/pickFields';
import { logger } from '../utils/logger';
import { decryptField, encryptField, maskValue, statutoryCryptoReady } from '../services/finance/fieldCrypto';

const KEY_MISSING = { message: 'Statutory data is unavailable until STATUTORY_ENCRYPTION_KEY is configured' };

/** Identifiers that are encrypted at rest and masked on read. */
const PROTECTED_FIELDS = ['pfNumber', 'esiNumber', 'panNumber', 'aadharNumber', 'uanNumber', 'bankAccountNumber'] as const;

const WRITABLE_FIELDS = [
  'pfNumber', 'pfJoinDate', 'pfNominee', 'pfApplicable',
  'esiNumber', 'esiJoinDate', 'esiNominee', 'esiApplicable',
  'panNumber', 'aadharNumber', 'uanNumber',
  'ptApplicable', 'ptState', 'taxRegime',
  'bankName', 'bankAccountNumber', 'bankIfsc',
] as const;

const MEMBER_SUMMARY = 'firstName lastName teamMemberId department';

/**
 * Shape a record for the caller: identifiers are always decrypted server-side,
 * then returned in full only to `manage_statutory` and masked for everyone else.
 */
const present = (record: any, revealed: boolean) => {
  const plain = typeof record?.toObject === 'function' ? record.toObject() : { ...record };
  for (const field of PROTECTED_FIELDS) {
    const value = decryptField(plain[field]);
    plain[field] = revealed ? value : maskValue(value);
  }
  plain.identifiersMasked = !revealed;
  return plain;
};

export const createOrUpdateCompliance = async (req: Request, res: Response) => {
  try {
    if (!statutoryCryptoReady()) return res.status(503).json(KEY_MISSING);
    const { teamMemberId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(teamMemberId)) {
      return res.status(400).json({ message: 'Invalid team member id' });
    }
    if (!(await TeamMember.exists({ _id: teamMemberId }))) {
      return res.status(404).json({ message: 'Team member not found' });
    }

    const body = pickFields(req.body, WRITABLE_FIELDS);
    const set: Record<string, unknown> = {};
    const unset: Record<string, 1> = {};
    for (const [field, value] of Object.entries(body)) {
      // An emptied field clears the stored value instead of failing validation.
      if (value === '' || value === null) {
        unset[field] = 1;
      } else if ((PROTECTED_FIELDS as readonly string[]).includes(field)) {
        set[field] = encryptField(String(value).trim().toUpperCase());
      } else {
        set[field] = value;
      }
    }
    set.updatedBy = (req as any).user._id;

    const compliance = await StatutoryCompliance.findOneAndUpdate(
      { teamMemberId },
      { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true },
    );

    // Field names only: the audit trail must not become a second copy of the identifiers.
    await HRAuditLog.create({
      action: 'statutory_compliance_updated',
      entityType: 'statutory',
      entityId: compliance._id,
      performedBy: (req as any).user._id,
      changes: { fields: Object.keys(body) },
    });

    res.json(present(compliance, holdsAllPermissions((req as any).user, ['manage_statutory'])));
  } catch (error: any) {
    logger.error('Error updating statutory compliance', { error: error?.message });
    res.status(400).json({ message: error?.name === 'ValidationError' ? error.message : 'Error updating compliance' });
  }
};

export const getTeamMemberCompliance = async (req: Request, res: Response) => {
  try {
    if (!statutoryCryptoReady()) return res.status(503).json(KEY_MISSING);
    const compliance = await StatutoryCompliance.findOne({ teamMemberId: req.params.teamMemberId })
      .populate('teamMemberId', MEMBER_SUMMARY);

    if (!compliance) {
      return res.status(404).json({ message: 'Compliance data not found' });
    }

    res.json(present(compliance, holdsAllPermissions((req as any).user, ['manage_statutory'])));
  } catch (error: any) {
    logger.error('Error fetching statutory compliance', { error: error?.message });
    res.status(500).json({ message: 'Error fetching compliance' });
  }
};

export const getAllCompliance = async (req: Request, res: Response) => {
  try {
    if (!statutoryCryptoReady()) return res.status(503).json(KEY_MISSING);
    const compliance = await StatutoryCompliance.find()
      .populate('teamMemberId', MEMBER_SUMMARY)
      .sort({ createdAt: -1 })
      .limit(2000);
    const revealed = holdsAllPermissions((req as any).user, ['manage_statutory']);
    res.json(compliance.map((c) => present(c, revealed)));
  } catch (error: any) {
    logger.error('Error fetching statutory compliance list', { error: error?.message });
    res.status(500).json({ message: 'Error fetching compliance data' });
  }
};
