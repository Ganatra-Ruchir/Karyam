import { Request, Response } from 'express';
import mongoose from 'mongoose';
import HRAuditLog, { HR_AUDIT_ENTITY_TYPES } from '../models/HRAuditLog';
import DataRetentionPolicy, { RETENTION_DATA_TYPES, RetentionDataType } from '../models/DataRetentionPolicy';
import DataRetentionRequest, {
  RETENTION_REQUEST_STATUSES,
  RETENTION_REQUEST_TYPES,
  RetentionRequestType,
} from '../models/DataRetentionRequest';
import TeamMember from '../models/TeamMember';
import { getPaginationOptions, createPaginatedResponse } from '../utils/pagination';
import { holdsAllPermissions, refuseSelfDecision } from '../utils/authorization';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import { zonedDayEndInstant, zonedDayStartInstant } from '../constants/workingHours';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import { searchRegex } from '../utils/textSafety';
import { recordHRAudit } from '../utils/hrAudit';
import { findLinkedTeamMemberId } from '../utils/teamMemberResolver';
import { notify } from '../utils/realtime';
import { notifyPeople } from '../services/peopleNotifications';
import {
  ALLOWED_ACTIONS,
  anonymisationEligibility,
  buildMemberDataExport,
  exportedFieldNames,
  getRetentionPolicies,
  processDataRetentionRequests,
  separationDateOf,
} from '../services/dataRetentionService';
import { logger } from '../utils/logger';

/** An approved export can be downloaded for this long after the decision. */
const EXPORT_DOWNLOAD_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const MIN_REASON_LENGTH = 5;

const canManageRetention = (user: unknown): boolean => holdsAllPermissions(user, ['manage_data_retention']);

const readText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** A 'YYYY-MM-DD' filter value as the start (or end) of that day in the organisation's zone. */
const parseDay = (value: unknown, timeZone: string, endOfDay = false): Date | null => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const day = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(day.getTime())) return null;
  return endOfDay ? zonedDayEndInstant(day, timeZone) : zonedDayStartInstant(day, timeZone);
};

const memberName = (m: { firstName?: string; lastName?: string } | null | undefined): string =>
  m ? `${m.firstName ?? ''} ${m.lastName ?? ''}`.trim() : 'a team member';

// ── Audit trail ──────────────────────────────────────────────────────────────

export const getAuditLogs = async (req: Request, res: Response) => {
  try {
    const filter: Record<string, any> = {};
    const entityType = readText(req.query.entityType);
    if (entityType) {
      if (!(HR_AUDIT_ENTITY_TYPES as readonly string[]).includes(entityType)) {
        return res.status(400).json({ message: 'Unknown entity type' });
      }
      filter.entityType = entityType;
    }
    const entityId = readText(req.query.entityId);
    if (entityId) {
      if (!mongoose.isValidObjectId(entityId)) return res.status(400).json({ message: 'Invalid entity id' });
      filter.entityId = entityId;
    }
    const action = searchRegex(req.query.action);
    if (action) filter.action = action;
    const timeZone = await resolveOrgTimeZone();
    const from = parseDay(req.query.startDate, timeZone);
    const to = parseDay(req.query.endDate, timeZone, true);
    if (from || to) {
      filter.timestamp = {};
      if (from) filter.timestamp.$gte = from;
      if (to) filter.timestamp.$lte = to;
    }

    const { page, limit, skip } = getPaginationOptions(req);
    const [logs, total] = await Promise.all([
      HRAuditLog.find(filter)
        .populate('performedBy', 'name email')
        .sort({ timestamp: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      HRAuditLog.countDocuments(filter),
    ]);
    res.json(createPaginatedResponse(logs, total, { page, limit, skip }));
  } catch (error) {
    logger.error('Error fetching HR audit logs', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error fetching audit logs' });
  }
};

// ── Retention policies ───────────────────────────────────────────────────────

export const listRetentionPolicies = async (_req: Request, res: Response) => {
  try {
    res.json({ data: await getRetentionPolicies() });
  } catch (error) {
    logger.error('Error listing retention policies', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error loading retention policies' });
  }
};

export const updateRetentionPolicy = async (req: Request, res: Response) => {
  try {
    const dataType = req.params.dataType as RetentionDataType;
    if (!(RETENTION_DATA_TYPES as readonly string[]).includes(dataType)) {
      return res.status(400).json({ message: 'Unknown data type' });
    }
    const days = Number(req.body?.retentionPeriodDays);
    if (!Number.isInteger(days) || days < 0 || days > 36500) {
      return res.status(400).json({ message: 'Retention period must be a whole number of days between 0 and 36500' });
    }
    const action = readText(req.body?.action);
    if (!ALLOWED_ACTIONS[dataType].includes(action as any)) {
      return res.status(400).json({
        message: `For ${dataType} data the action must be one of: ${ALLOWED_ACTIONS[dataType].join(', ')}`,
      });
    }
    const legalBasis = readText(req.body?.legalBasis).slice(0, 500);
    const description = readText(req.body?.description).slice(0, 1000);

    const before = await DataRetentionPolicy.findOne({ scope: 'organisation', dataType }).lean();
    await DataRetentionPolicy.findOneAndUpdate(
      { scope: 'organisation', dataType },
      {
        $set: {
          retentionPeriodDays: days,
          action,
          ...(legalBasis ? { legalBasis } : {}),
          ...(description ? { description } : {}),
          updatedBy: req.user?._id,
        },
      },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
    );

    await recordHRAudit(req, {
      action: 'retention_policy_updated',
      entityType: 'retention',
      changes: {
        dataType,
        retentionPeriodDays: { from: before?.retentionPeriodDays ?? null, to: days },
        action: { from: before?.action ?? null, to: action },
      },
    });

    res.json({ data: await getRetentionPolicies() });
  } catch (error) {
    logger.error('Error updating retention policy', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error updating retention policy' });
  }
};

// ── Requests ─────────────────────────────────────────────────────────────────

const REQUEST_POPULATE = [
  { path: 'teamMember', select: 'firstName lastName teamMemberId status' },
  { path: 'requestedBy', select: 'name' },
  { path: 'decidedBy', select: 'name' },
];

export const listRetentionRequests = async (req: Request, res: Response) => {
  try {
    const filter: Record<string, any> = {};
    const status = readText(req.query.status);
    if (status) {
      if (!(RETENTION_REQUEST_STATUSES as readonly string[]).includes(status)) {
        return res.status(400).json({ message: 'Unknown status' });
      }
      filter.status = status;
    }
    const type = readText(req.query.type);
    if (type) {
      if (!(RETENTION_REQUEST_TYPES as readonly string[]).includes(type)) {
        return res.status(400).json({ message: 'Unknown request type' });
      }
      filter.type = type;
    }
    const { page, limit, skip } = getPaginationOptions(req);
    const [rows, total] = await Promise.all([
      DataRetentionRequest.find(filter).populate(REQUEST_POPULATE).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      DataRetentionRequest.countDocuments(filter),
    ]);
    res.json(createPaginatedResponse(rows, total, { page, limit, skip }));
  } catch (error) {
    logger.error('Error listing retention requests', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error loading data requests' });
  }
};

export const listMyRetentionRequests = async (req: Request, res: Response) => {
  try {
    const ownId = await findLinkedTeamMemberId(req.user as any);
    if (!ownId) return res.json({ data: [] });
    const rows = await DataRetentionRequest.find({ teamMember: ownId })
      .populate(REQUEST_POPULATE)
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    res.json({ data: rows });
  } catch (error) {
    logger.error('Error listing own retention requests', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error loading your data requests' });
  }
};

/**
 * Anyone may ask about their OWN data (export or erasure); raising a request
 * for another member needs `manage_data_retention`.
 */
export const createRetentionRequest = async (req: Request, res: Response) => {
  try {
    const type = readText(req.body?.type) as RetentionRequestType;
    if (!(RETENTION_REQUEST_TYPES as readonly string[]).includes(type)) {
      return res.status(400).json({ message: 'Type must be export or anonymise' });
    }
    const reason = readText(req.body?.reason);
    if (reason.length < MIN_REASON_LENGTH) {
      return res.status(400).json({ message: `Give a reason of at least ${MIN_REASON_LENGTH} characters` });
    }

    const ownId = await findLinkedTeamMemberId(req.user as any);
    const requestedFor = readText(req.body?.teamMemberId) || (ownId ? String(ownId) : '');
    if (!requestedFor || !mongoose.isValidObjectId(requestedFor)) {
      return res.status(400).json({ message: 'Choose a team member' });
    }
    const isOwn = !!ownId && String(ownId) === requestedFor;
    if (!isOwn && !canManageRetention(req.user)) {
      return res.status(403).json({ message: 'You can only raise data requests about yourself' });
    }

    const member = await TeamMember.findById(requestedFor).select('firstName lastName').lean();
    if (!member) return res.status(404).json({ message: 'Team member not found' });

    const open = await DataRetentionRequest.findOne({ teamMember: requestedFor, type, isOpen: true }).select('_id').lean();
    if (open) return res.status(409).json({ message: 'An open request of this type already exists for this team member' });

    let request;
    try {
      request = await DataRetentionRequest.create({ teamMember: requestedFor, type, reason, requestedBy: req.user?._id });
    } catch (error) {
      if ((error as { code?: number })?.code === 11000) {
        return res.status(409).json({ message: 'An open request of this type already exists for this team member' });
      }
      throw error;
    }

    await recordHRAudit(req, {
      action: `data_${type}_requested`,
      entityType: 'retention',
      entityId: requestedFor,
      changes: { requestId: String(request._id) },
    });
    await notifyPeople({
      type: 'HR_LIFECYCLE',
      title: type === 'export' ? 'Data export requested' : 'Data erasure requested',
      message: `A ${type === 'export' ? 'data export' : 'data anonymisation'} request for ${memberName(member)} is waiting for a decision.`,
      permissions: ['manage_data_retention'],
      exclude: [req.user?._id],
    });
    notify('retention:requestChanged', { _id: String(request._id), status: request.status }, {
      users: [req.user?._id],
      permissions: ['manage_data_retention'],
    });

    const populated = await DataRetentionRequest.findById(request._id).populate(REQUEST_POPULATE).lean();
    res.status(201).json({ data: populated });
  } catch (error) {
    logger.error('Error creating retention request', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error creating the data request' });
  }
};

async function loadForDecision(req: Request, res: Response) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    res.status(400).json({ message: 'Invalid request id' });
    return null;
  }
  const request = await DataRetentionRequest.findById(req.params.id).lean();
  if (!request) {
    res.status(404).json({ message: 'Request not found' });
    return null;
  }
  const refusal = await refuseSelfDecision(req.user, { teamMemberId: request.teamMember });
  if (refusal) {
    res.status(403).json({ message: refusal });
    return null;
  }
  if (String(request.requestedBy) === String(req.user?._id) && req.user?.role !== 'root') {
    res.status(403).json({ message: 'A request has to be decided by someone other than the person who raised it' });
    return null;
  }
  return request;
}

export const approveRetentionRequest = async (req: Request, res: Response) => {
  try {
    const request = await loadForDecision(req, res);
    if (!request) return;

    if (request.type === 'anonymise') {
      const eligibility = await anonymisationEligibility(request.teamMember);
      if (!eligibility.eligible) return res.status(409).json({ message: eligibility.reason });
    }

    const updated = await transition(DataRetentionRequest, request._id, 'requested', {
      $set: { status: 'approved', decidedBy: req.user?._id, decidedAt: new Date() },
    });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);

    await recordHRAudit(req, {
      action: `data_${request.type}_approved`,
      entityType: 'retention',
      entityId: request.teamMember,
      changes: { requestId: String(request._id) },
    });
    await notifyPeople({
      type: 'HR_LIFECYCLE',
      title: request.type === 'export' ? 'Data export approved' : 'Data anonymisation approved',
      message: request.type === 'export'
        ? 'Your data export is ready to download for the next 7 days.'
        : 'The anonymisation request was approved and will be carried out by the next retention run.',
      users: [request.requestedBy],
    });
    notify('retention:requestChanged', { _id: String(request._id), status: 'approved' }, {
      users: [request.requestedBy],
      permissions: ['manage_data_retention'],
    });

    res.json({ data: await DataRetentionRequest.findById(request._id).populate(REQUEST_POPULATE).lean() });
  } catch (error) {
    logger.error('Error approving retention request', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error approving the request' });
  }
};

export const rejectRetentionRequest = async (req: Request, res: Response) => {
  try {
    const reason = readText(req.body?.reason);
    if (reason.length < MIN_REASON_LENGTH) {
      return res.status(400).json({ message: `Give a reason of at least ${MIN_REASON_LENGTH} characters` });
    }
    const request = await loadForDecision(req, res);
    if (!request) return;

    const updated = await transition(DataRetentionRequest, request._id, 'requested', {
      $set: { status: 'rejected', isOpen: false, rejectionReason: reason, decidedBy: req.user?._id, decidedAt: new Date() },
    });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);

    await recordHRAudit(req, {
      action: `data_${request.type}_rejected`,
      entityType: 'retention',
      entityId: request.teamMember,
      changes: { requestId: String(request._id) },
    });
    await notifyPeople({
      type: 'HR_LIFECYCLE',
      title: 'Data request rejected',
      message: `Your ${request.type === 'export' ? 'data export' : 'anonymisation'} request was rejected: ${reason}`,
      users: [request.requestedBy],
    });
    notify('retention:requestChanged', { _id: String(request._id), status: 'rejected' }, {
      users: [request.requestedBy],
      permissions: ['manage_data_retention'],
    });

    res.json({ data: await DataRetentionRequest.findById(request._id).populate(REQUEST_POPULATE).lean() });
  } catch (error) {
    logger.error('Error rejecting retention request', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error rejecting the request' });
  }
};

/**
 * Download an approved export. Released to the subject themself, or to a
 * `manage_data_retention` holder who raised it. The first download closes the
 * request; every download is audited by field name.
 */
export const downloadRetentionExport = async (req: Request, res: Response) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid request id' });
    const request = await DataRetentionRequest.findById(req.params.id).lean();
    if (!request || request.type !== 'export') return res.status(404).json({ message: 'Export not found' });

    const ownId = await findLinkedTeamMemberId(req.user as any);
    const isSubject = !!ownId && String(ownId) === String(request.teamMember);
    const isRequesterWithRight = String(request.requestedBy) === String(req.user?._id) && canManageRetention(req.user);
    if (!isSubject && !isRequesterWithRight && req.user?.role !== 'root') {
      return res.status(403).json({ message: 'This export is not yours to download' });
    }
    if (!['approved', 'processed'].includes(request.status)) {
      return res.status(409).json({ message: 'This export has not been approved' });
    }
    if (!request.decidedAt || Date.now() - new Date(request.decidedAt).getTime() > EXPORT_DOWNLOAD_WINDOW_MS) {
      return res.status(410).json({ message: 'This export has expired. Raise a new request.' });
    }

    const payload = await buildMemberDataExport(String(request.teamMember));
    if (!payload) return res.status(404).json({ message: 'Team member not found' });

    if (request.status === 'approved') {
      await transition(DataRetentionRequest, request._id, 'approved', {
        $set: { status: 'processed', isOpen: false, processedAt: new Date() },
      });
    }
    await DataRetentionRequest.updateOne({ _id: request._id }, { $inc: { downloadCount: 1 } });
    await recordHRAudit(req, {
      action: 'data_exported',
      entityType: 'retention',
      entityId: request.teamMember,
      changes: { requestId: String(request._id), fields: exportedFieldNames() },
    });

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="team-member-data-${request.teamMember}.json"`);
    res.send(JSON.stringify(payload, null, 2));
  } catch (error) {
    logger.error('Error downloading data export', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error preparing the export' });
  }
};

/** A member's own data, immediately (right of access). Audited like any export. */
export const exportMyData = async (req: Request, res: Response) => {
  try {
    const ownId = await findLinkedTeamMemberId(req.user as any);
    if (!ownId) return res.status(404).json({ message: 'No team member record is linked to your account' });
    const payload = await buildMemberDataExport(String(ownId));
    if (!payload) return res.status(404).json({ message: 'No team member record is linked to your account' });
    await recordHRAudit(req, {
      action: 'data_exported_self',
      entityType: 'retention',
      entityId: ownId,
      changes: { fields: exportedFieldNames() },
    });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="my-data.json"');
    res.send(JSON.stringify(payload, null, 2));
  } catch (error) {
    logger.error('Error exporting own data', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error preparing your data' });
  }
};

/** Separated members whose personal-data window has passed and who have not been anonymised. */
export const listDueForAnonymisation = async (_req: Request, res: Response) => {
  try {
    const terminated = await TeamMember.find({ status: 'terminated', lastName: { $ne: 'Team Member' } })
      .select('firstName lastName teamMemberId')
      .sort({ updatedAt: 1 })
      .limit(200)
      .lean();
    const settled = await DataRetentionRequest.find({
      teamMember: { $in: terminated.map((m) => m._id) },
      type: 'anonymise',
      status: { $in: ['requested', 'approved', 'processing', 'processed'] },
    }).select('teamMember').lean();
    const settledIds = new Set(settled.map((r) => String(r.teamMember)));

    const due: Array<{ _id: unknown; name: string; teamMemberId?: string; separatedOn: Date; eligibleFrom: Date }> = [];
    for (const member of terminated) {
      if (settledIds.has(String(member._id))) continue;
      const eligibility = await anonymisationEligibility(member._id);
      if (!eligibility.eligible) continue;
      const separatedOn = await separationDateOf(member._id);
      if (!separatedOn || !eligibility.eligibleFrom) continue;
      due.push({
        _id: member._id,
        name: memberName(member),
        teamMemberId: member.teamMemberId,
        separatedOn,
        eligibleFrom: eligibility.eligibleFrom,
      });
    }
    res.json({ data: due });
  } catch (error) {
    logger.error('Error listing members due for anonymisation', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error loading members due for anonymisation' });
  }
};

/** Run the retention job now instead of waiting for its schedule. */
export const runRetentionProcessing = async (req: Request, res: Response) => {
  try {
    const result = await processDataRetentionRequests();
    await recordHRAudit(req, {
      action: 'retention_run_triggered',
      entityType: 'retention',
      changes: { processed: result.processed },
    });
    res.json({ data: result });
  } catch (error) {
    logger.error('Error running retention processing', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error processing data requests' });
  }
};
