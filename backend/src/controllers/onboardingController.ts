// backend/src/controllers/onboardingController.ts
import { Request, Response } from 'express';
import mongoose from 'mongoose';
import OnboardingTemplate, { ONBOARDING_OWNERS } from '../models/OnboardingTemplate';
import OnboardingProgress, { isItemSettled, OnboardingItemStatus } from '../models/OnboardingProgress';
import TeamMember from '../models/TeamMember';
import { holdsAllPermissions, isRoot } from '../utils/authorization';
import { findLinkedTeamMemberId } from '../utils/teamMemberResolver';
import { pickFields } from '../utils/pickFields';
import { notify } from '../utils/realtime';
import { recordHRAudit } from '../utils/hrAudit';
import { logger } from '../utils/logger';
import { MAX_PAGE_SIZE } from '../utils/pagination';

/**
 * Onboarding: the checklist around a joiner.
 *
 * Distinct from the policy-acknowledgment gate in onboardingService, which
 * decides whether the app opens for the joiner at all. This tracks the wider set
 * of things that must happen — much of it other people's work — and is the
 * HR-facing view of where each joiner has got to.
 *
 * Who may set an item to what:
 *   done        the joiner, on their own `team_member` items; a
 *               `manage_onboarding` holder on anyone's items except the
 *               HR/manager/IT items on their OWN checklist
 *   skipped     ("not applicable") the same people — optional items only
 *   waived      a `manage_onboarding` holder, required items only, with a
 *               reason, never on their own checklist
 *   pending     reopen, by whoever could have set the current status
 */

const TEMPLATE_FIELDS = ['title', 'description', 'owner', 'order', 'required', 'isActive'] as const;
const PROGRESS_AUDIENCE = ['view_onboarding', 'manage_onboarding'] as const;
const MIN_WAIVER_REASON = 5;

/** Snapshot the active template onto a joiner. Idempotent. */
export async function startOnboardingFor(teamMemberId: mongoose.Types.ObjectId | string) {
  const existing = await OnboardingProgress.findOne({ teamMember: teamMemberId });
  if (existing) return existing;

  const template = await OnboardingTemplate.find({ isActive: true }).sort({ order: 1, createdAt: 1 }).lean();
  try {
    return await OnboardingProgress.create({
      teamMember: teamMemberId,
      // Copied, not referenced: editing the template later must not rewrite what
      // this person was asked to do.
      items: template.map(item => ({
        template: item._id,
        title: item.title,
        description: item.description,
        owner: item.owner,
        required: item.required,
        order: item.order,
        status: 'pending',
      })),
    });
  } catch (error: any) {
    // A concurrent start won the unique index; theirs is the record.
    if (error?.code === 11000) return OnboardingProgress.findOne({ teamMember: teamMemberId });
    throw error;
  }
}

const allRequiredSettled = (items: Array<{ required?: boolean; status?: string }>): boolean =>
  items.every(item => !item.required || isItemSettled(item));

function summarise(record: any) {
  const required = record.items.filter((i: any) => i.required);
  const settled = required.filter((i: any) => isItemSettled(i));
  return {
    ...record,
    requiredTotal: required.length,
    requiredSettled: settled.length,
    percentComplete: required.length === 0 ? 100 : Math.round((settled.length / required.length) * 100),
  };
}

function signalProgress(progressId: unknown, joinerUserId: unknown) {
  notify(
    'onboarding:progressChanged',
    { _id: String(progressId) },
    { users: joinerUserId ? [String(joinerUserId)] : [], permissions: [...PROGRESS_AUDIENCE] },
  );
}

function signalTemplate(itemId: unknown) {
  notify('onboarding:templateChanged', { _id: String(itemId) }, { permissions: [...PROGRESS_AUDIENCE] });
}

/** Validates a template body; returns an error message or null. */
function validateTemplateBody(body: Record<string, any>, creating: boolean): string | null {
  if (creating || body.title !== undefined) {
    if (typeof body.title !== 'string' || !body.title.trim()) return 'Title is required';
    body.title = body.title.trim();
  }
  if (body.description !== undefined) {
    body.description = typeof body.description === 'string' ? body.description.trim() : '';
  }
  if (body.owner !== undefined && !(ONBOARDING_OWNERS as readonly string[]).includes(body.owner)) {
    return `Owner must be one of: ${ONBOARDING_OWNERS.join(', ')}`;
  }
  if (body.order !== undefined) {
    const order = Number(body.order);
    if (!Number.isFinite(order)) return 'Order must be a number';
    body.order = order;
  }
  if (body.required !== undefined) body.required = body.required === true;
  if (body.isActive !== undefined) body.isActive = body.isActive === true;
  return null;
}

// ── Template ────────────────────────────────────────────────────────────────

export const getTemplate = async (req: Request, res: Response) => {
  try {
    const filter = req.query.includeInactive === 'true' ? {} : { isActive: true };
    const items = await OnboardingTemplate.find(filter).sort({ order: 1, createdAt: 1 }).lean();
    res.json({ success: true, data: items });
  } catch (error: any) {
    logger.error('Error fetching onboarding template', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error fetching onboarding template' });
  }
};

export const createTemplateItem = async (req: Request, res: Response) => {
  try {
    const body = pickFields(req.body, TEMPLATE_FIELDS);
    const invalid = validateTemplateBody(body, true);
    if (invalid) return res.status(400).json({ success: false, message: invalid });

    const item = await OnboardingTemplate.create(body);
    await recordHRAudit(req, {
      action: 'onboarding_template_item_created',
      entityType: 'onboarding',
      entityId: item._id,
      changes: { fields: Object.keys(body) },
    });
    signalTemplate(item._id);
    res.status(201).json({ success: true, data: item });
  } catch (error: any) {
    logger.error('Error creating onboarding template item', { error: error?.message });
    res.status(400).json({ success: false, message: error.message });
  }
};

export const updateTemplateItem = async (req: Request, res: Response) => {
  try {
    const body = pickFields(req.body, TEMPLATE_FIELDS);
    const invalid = validateTemplateBody(body, false);
    if (invalid) return res.status(400).json({ success: false, message: invalid });

    const item = await OnboardingTemplate.findByIdAndUpdate(req.params.id, { $set: body }, {
      new: true,
      runValidators: true,
    });
    if (!item) return res.status(404).json({ success: false, message: 'Checklist item not found' });
    await recordHRAudit(req, {
      action: 'onboarding_template_item_updated',
      entityType: 'onboarding',
      entityId: item._id,
      changes: { fields: Object.keys(body) },
    });
    signalTemplate(item._id);
    res.json({ success: true, data: item });
  } catch (error: any) {
    logger.error('Error updating onboarding template item', { error: error?.message });
    res.status(400).json({ success: false, message: error.message });
  }
};

/**
 * Retire rather than erase.
 *
 * Joiners already onboarding hold their own copy of this item, so deleting the
 * template row would leave those copies orphaned and the history unreadable.
 * Deactivating stops it reaching anyone new and leaves the record intact.
 */
export const deleteTemplateItem = async (req: Request, res: Response) => {
  try {
    const item = await OnboardingTemplate.findByIdAndUpdate(
      req.params.id,
      { isActive: false },
      { new: true },
    );
    if (!item) return res.status(404).json({ success: false, message: 'Checklist item not found' });
    await recordHRAudit(req, {
      action: 'onboarding_template_item_retired',
      entityType: 'onboarding',
      entityId: item._id,
    });
    signalTemplate(item._id);
    res.json({ success: true, message: 'Checklist item retired; joiners already using it keep theirs' });
  } catch (error: any) {
    logger.error('Error retiring onboarding template item', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error retiring checklist item' });
  }
};

// ── Progress ────────────────────────────────────────────────────────────────

/** Every joiner's progress. The HR view. */
export const getAllProgress = async (req: Request, res: Response) => {
  try {
    const { status } = req.query;
    const filter: any = {};
    if (status === 'complete') filter.completedAt = { $ne: null };
    if (status === 'in_progress') filter.completedAt = null;

    const records = await OnboardingProgress.find(filter)
      .populate('teamMember', 'firstName lastName teamMemberId email department position hireDate userId')
      .populate('items.completedBy', 'name')
      .populate('items.waivedBy', 'name')
      .sort({ createdAt: -1 })
      .limit(MAX_PAGE_SIZE)
      .lean();

    res.json({ success: true, data: records.map(summarise) });
  } catch (error: any) {
    logger.error('Error fetching onboarding progress', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error fetching onboarding progress' });
  }
};

/** The caller's own checklist. Needs no permission — it is theirs. */
export const getMyProgress = async (req: Request, res: Response) => {
  try {
    const memberId = await findLinkedTeamMemberId(req.user as any);
    if (!memberId) {
      return res.status(404).json({
        success: false,
        message: 'No team member record is linked to your account',
      });
    }
    const progress = await OnboardingProgress.findOne({ teamMember: memberId })
      .populate('items.completedBy', 'name')
      .populate('items.waivedBy', 'name')
      .lean();
    res.json({ success: true, data: progress ? summarise(progress) : null });
  } catch (error: any) {
    logger.error('Error fetching own onboarding progress', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error fetching your onboarding' });
  }
};

/** Start (or re-fetch) a joiner's checklist. */
export const startForTeamMember = async (req: Request, res: Response) => {
  try {
    const { teamMember } = req.body ?? {};
    if (typeof teamMember !== 'string' || !mongoose.isValidObjectId(teamMember)) {
      return res.status(400).json({ success: false, message: 'Invalid team member' });
    }
    const member = await TeamMember.findById(teamMember).select('status userId').lean();
    if (!member) return res.status(404).json({ success: false, message: 'Team member not found' });
    if (member.status !== 'active') {
      return res.status(409).json({ success: false, message: 'Onboarding can only be started for an active team member' });
    }
    const progress = await startOnboardingFor(teamMember);
    if (!progress) return res.status(500).json({ success: false, message: 'Error starting onboarding' });
    await recordHRAudit(req, {
      action: 'onboarding_started',
      entityType: 'onboarding',
      entityId: progress._id,
      changes: { teamMember },
    });
    signalProgress(progress._id, member.userId);
    res.status(201).json({ success: true, data: progress });
  } catch (error: any) {
    logger.error('Error starting onboarding', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error starting onboarding' });
  }
};

/** Mark one item. See the table at the top of this file for who may do what. */
export const updateProgressItem = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const index = Number(req.params.index);
    const status = req.body?.status as OnboardingItemStatus;
    const note = req.body?.note;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';

    if (!['pending', 'done', 'skipped', 'waived'].includes(status)) {
      return res.status(400).json({ success: false, message: "status must be 'pending', 'done', 'skipped' or 'waived'" });
    }

    const progress = await OnboardingProgress.findById(id).populate('teamMember', 'userId').lean();
    if (!progress) return res.status(404).json({ success: false, message: 'Onboarding record not found' });
    if (!Number.isInteger(index) || index < 0 || index >= progress.items.length) {
      return res.status(404).json({ success: false, message: 'Checklist item not found' });
    }
    const item = progress.items[index];
    if (item.status === status) {
      return res.status(409).json({ success: false, message: 'The item is already in that state' });
    }

    const user = req.user as any;
    const joinerUserId = (progress.teamMember as any)?.userId?.toString() ?? null;
    const isOwnRecord = !!joinerUserId && joinerUserId === String(user?._id);
    const canManage = holdsAllPermissions(user, ['manage_onboarding']);
    // Root is above the checklist; anyone else never certifies HR, manager or IT
    // work on their own onboarding.
    const mayActOnItem = isRoot(user)
      || (isOwnRecord ? item.owner === 'team_member' : canManage);

    if (status === 'waived') {
      if (!canManage) {
        return res.status(403).json({ success: false, message: 'Only someone who manages onboarding can waive an item' });
      }
      if (isOwnRecord && !isRoot(user)) {
        return res.status(403).json({ success: false, message: 'You cannot waive items on your own onboarding' });
      }
      if (!item.required) {
        return res.status(400).json({ success: false, message: 'This item is optional; mark it not applicable instead' });
      }
      if (reason.length < MIN_WAIVER_REASON) {
        return res.status(400).json({ success: false, message: `Give a reason for the waiver (at least ${MIN_WAIVER_REASON} characters)` });
      }
    } else {
      if (!mayActOnItem) {
        return res.status(403).json({
          success: false,
          message: isOwnRecord
            ? 'This item is for HR, your manager or IT to complete'
            : 'You can only action your own checklist items',
        });
      }
      if (status === 'skipped' && item.required) {
        return res.status(400).json({
          success: false,
          message: 'A required item cannot be marked not applicable. Complete it, or ask HR to waive it.',
        });
      }
      // Reopening a waiver is the waiver-granter's decision, not the joiner's.
      if (status === 'pending' && item.status === 'waived' && !(canManage && (!isOwnRecord || isRoot(user)))) {
        return res.status(403).json({ success: false, message: 'Only someone who manages onboarding can reopen a waived item' });
      }
    }

    const path = `items.${index}`;
    const now = new Date();
    const $set: Record<string, unknown> = { [`${path}.status`]: status };
    const $unset: Record<string, 1> = {};
    if (typeof note === 'string') {
      if (note.trim()) $set[`${path}.note`] = note.trim().slice(0, 1000);
      else $unset[`${path}.note`] = 1;
    }
    if (status === 'pending') {
      Object.assign($unset, {
        [`${path}.completedBy`]: 1, [`${path}.completedAt`]: 1,
        [`${path}.waivedBy`]: 1, [`${path}.waivedAt`]: 1, [`${path}.waiverReason`]: 1,
      });
    } else if (status === 'waived') {
      Object.assign($set, {
        [`${path}.waivedBy`]: user._id, [`${path}.waivedAt`]: now, [`${path}.waiverReason`]: reason.slice(0, 1000),
      });
      Object.assign($unset, { [`${path}.completedBy`]: 1, [`${path}.completedAt`]: 1 });
    } else {
      Object.assign($set, { [`${path}.completedBy`]: user._id, [`${path}.completedAt`]: now });
      Object.assign($unset, { [`${path}.waivedBy`]: 1, [`${path}.waivedAt`]: 1, [`${path}.waiverReason`]: 1 });
    }

    // Conditional on the item still being what it was read as, so two people
    // acting at once cannot overwrite each other.
    const updated = await OnboardingProgress.findOneAndUpdate(
      { _id: progress._id, [`${path}.status`]: item.status, [`${path}.title`]: item.title },
      { $set, ...(Object.keys($unset).length ? { $unset } : {}) },
      { new: true, runValidators: true },
    ).lean();
    if (!updated) {
      return res.status(409).json({ success: false, message: 'This item has just changed — refresh to see it.' });
    }

    const complete = allRequiredSettled(updated.items);
    let final = updated;
    if (complete && !updated.completedAt) {
      final = (await OnboardingProgress.findOneAndUpdate(
        { _id: updated._id, completedAt: null },
        { $set: { completedAt: now } },
        { new: true },
      ).lean()) ?? updated;
      if (final.completedAt) {
        await recordHRAudit(req, { action: 'onboarding_completed', entityType: 'onboarding', entityId: updated._id });
      }
    } else if (!complete && updated.completedAt) {
      final = (await OnboardingProgress.findByIdAndUpdate(updated._id, { $unset: { completedAt: 1 } }, { new: true }).lean()) ?? updated;
    }

    if (status === 'waived' || item.status === 'waived') {
      await recordHRAudit(req, {
        action: status === 'waived' ? 'onboarding_item_waived' : 'onboarding_waiver_reopened',
        entityType: 'onboarding',
        entityId: updated._id,
        changes: { item: item.title, from: item.status, to: status },
      });
    }

    signalProgress(updated._id, joinerUserId);
    res.json({ success: true, data: summarise(final) });
  } catch (error: any) {
    logger.error('Error updating onboarding item', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error updating checklist item' });
  }
};
