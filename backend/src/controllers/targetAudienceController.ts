import { Request, Response } from 'express';
import mongoose from 'mongoose';
import TargetAudienceGroup, { ITargetRule, TARGET_RULE_FIELDS, TARGET_RULE_OPERATORS } from '../models/TargetAudienceGroup';
import TeamMember from '../models/TeamMember';
import Policy from '../models/Policy';
import HRAuditLog from '../models/HRAuditLog';
import { logger } from '../utils/logger';
import { pickFields } from '../utils/pickFields';
import { groupMemberFilter, validateTargetRules } from '../services/policyAudienceService';

const userOf = (req: Request): any => (req as any).user;
const MEMBER_FIELDS = '_id firstName lastName email teamMemberId department position';
const PREVIEW_LIMIT = 50;

type GroupDraft = {
  type: 'static' | 'dynamic';
  rules: ITargetRule[];
  staticMembers: string[];
  excludedMembers: string[];
};

const idList = (raw: unknown): string[] | null => {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return null;
  const ids = [...new Set(raw.map((v) => String((v as { _id?: unknown })?._id ?? v)))];
  return ids.every((id) => mongoose.Types.ObjectId.isValid(id)) ? ids : null;
};

/** Validate the membership-defining fields of a group. */
const validateDraft = (body: Record<string, any>, current?: Partial<GroupDraft>): { draft: GroupDraft } | { error: string } => {
  const type = body.type ?? current?.type ?? 'dynamic';
  if (type !== 'static' && type !== 'dynamic') return { error: 'type must be static or dynamic' };

  const ruleResult = body.rules !== undefined ? validateTargetRules(body.rules) : { rules: current?.rules ?? [] };
  if ('error' in ruleResult) return ruleResult;

  const staticMembers = body.staticMembers !== undefined ? idList(body.staticMembers) : current?.staticMembers ?? [];
  const excludedMembers = body.excludedMembers !== undefined ? idList(body.excludedMembers) : current?.excludedMembers ?? [];
  if (!staticMembers || !excludedMembers) return { error: 'Members must be a list of team member ids' };
  if (staticMembers.length > 2000 || excludedMembers.length > 2000) return { error: 'Too many members in one group' };

  if (type === 'dynamic' && ruleResult.rules.length === 0) return { error: 'A dynamic group needs at least one rule' };
  if (type === 'static' && staticMembers.length === 0) return { error: 'A static group needs at least one member' };
  return { draft: { type, rules: ruleResult.rules, staticMembers, excludedMembers } };
};

const countMembers = (draft: GroupDraft) => TeamMember.countDocuments(groupMemberFilter(draft));

const refreshCount = async (groupId: unknown): Promise<number> => {
  const group = await TargetAudienceGroup.findById(groupId).select('type rules staticMembers excludedMembers').lean();
  if (!group) return 0;
  const memberCount = await TeamMember.countDocuments(groupMemberFilter(group as any));
  await TargetAudienceGroup.updateOne({ _id: groupId }, { $set: { memberCount, lastCalculated: new Date() } });
  return memberCount;
};

const audit = (req: Request, action: string, entityId: unknown) =>
  HRAuditLog.create({ action, entityType: 'target_audience_group', entityId, performedBy: userOf(req)._id })
    .catch((err: Error) => logger.warn('Target group audit log failed', { error: err?.message }));

/** The allowlisted rule fields and operators, for the rule builder. */
export const getRuleSchema = (_req: Request, res: Response) => {
  res.json({ fields: TARGET_RULE_FIELDS, operators: TARGET_RULE_OPERATORS });
};

/** Members a draft group would contain, without saving it. */
export const previewTargetGroup = async (req: Request, res: Response) => {
  try {
    const result = validateDraft(pickFields(req.body, ['type', 'rules', 'staticMembers', 'excludedMembers']));
    if ('error' in result) return res.status(400).json({ message: result.error });
    const filter = groupMemberFilter(result.draft);
    const [count, members] = await Promise.all([
      TeamMember.countDocuments(filter),
      TeamMember.find(filter).select(MEMBER_FIELDS).sort({ firstName: 1, lastName: 1 }).limit(PREVIEW_LIMIT).lean(),
    ]);
    res.json({ count, members });
  } catch (error) {
    logger.error('Error previewing target group', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error previewing target group' });
  }
};

export const createTargetGroup = async (req: Request, res: Response) => {
  try {
    const body = pickFields(req.body, ['name', 'description', 'type', 'rules', 'staticMembers', 'excludedMembers', 'autoUpdate', 'tags']);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) return res.status(400).json({ message: 'Group name is required' });
    const result = validateDraft(body);
    if ('error' in result) return res.status(400).json({ message: result.error });

    const group = await TargetAudienceGroup.create({
      name,
      description: typeof body.description === 'string' ? body.description.trim() : '',
      ...result.draft,
      autoUpdate: body.autoUpdate !== false,
      tags: Array.isArray(body.tags) ? body.tags.map((t: unknown) => String(t).trim()).filter(Boolean).slice(0, 20) : [],
      memberCount: await countMembers(result.draft),
      lastCalculated: new Date(),
      createdBy: userOf(req)._id,
    });
    await audit(req, 'target_group_created', group._id);
    res.status(201).json(group);
  } catch (error: any) {
    if (error?.code === 11000) return res.status(409).json({ message: 'A group with this name already exists' });
    res.status(400).json({ message: error?.name === 'ValidationError' ? error.message : 'Error creating target group' });
  }
};

export const getAllTargetGroups = async (req: Request, res: Response) => {
  try {
    const { type, isActive } = req.query;
    const filter: Record<string, unknown> = {};
    if (type === 'static' || type === 'dynamic') filter.type = type;
    if (isActive !== undefined) filter.isActive = isActive === 'true';

    const groups = await TargetAudienceGroup.find(filter)
      .populate('createdBy', 'name email')
      .sort({ createdAt: -1 })
      .lean();
    res.json(groups);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching target groups' });
  }
};

export const getTargetGroupById = async (req: Request, res: Response) => {
  try {
    const group = await TargetAudienceGroup.findById(req.params.id)
      .populate('createdBy', 'name email')
      .populate('staticMembers', MEMBER_FIELDS)
      .populate('excludedMembers', MEMBER_FIELDS);
    if (!group) return res.status(404).json({ message: 'Target group not found' });
    res.json(group);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching target group' });
  }
};

export const updateTargetGroup = async (req: Request, res: Response) => {
  try {
    const current = await TargetAudienceGroup.findById(req.params.id).lean();
    if (!current) return res.status(404).json({ message: 'Target group not found' });

    const body = pickFields(req.body, ['name', 'description', 'type', 'rules', 'staticMembers', 'excludedMembers', 'autoUpdate', 'tags', 'isActive']);
    const result = validateDraft(body, {
      type: current.type,
      rules: current.rules,
      staticMembers: (current.staticMembers ?? []).map(String),
      excludedMembers: (current.excludedMembers ?? []).map(String),
    });
    if ('error' in result) return res.status(400).json({ message: result.error });

    const set: Record<string, unknown> = { ...result.draft };
    if (body.name !== undefined) {
      const name = String(body.name).trim();
      if (!name) return res.status(400).json({ message: 'Group name is required' });
      set.name = name;
    }
    if (body.description !== undefined) set.description = String(body.description ?? '').trim();
    if (body.autoUpdate !== undefined) set.autoUpdate = body.autoUpdate !== false;
    if (body.isActive !== undefined) set.isActive = body.isActive === true || body.isActive === 'true';
    if (Array.isArray(body.tags)) set.tags = body.tags.map((t: unknown) => String(t).trim()).filter(Boolean).slice(0, 20);
    set.memberCount = await countMembers(result.draft);
    set.lastCalculated = new Date();

    const group = await TargetAudienceGroup.findByIdAndUpdate(current._id, { $set: set }, { new: true, runValidators: true });
    await audit(req, 'target_group_updated', current._id);
    res.json(group);
  } catch (error: any) {
    if (error?.code === 11000) return res.status(409).json({ message: 'A group with this name already exists' });
    res.status(400).json({ message: error?.name === 'ValidationError' ? error.message : 'Error updating target group' });
  }
};

export const deleteTargetGroup = async (req: Request, res: Response) => {
  try {
    const group = await TargetAudienceGroup.findById(req.params.id).select('_id');
    if (!group) return res.status(404).json({ message: 'Target group not found' });

    const inUse = await Policy.countDocuments({ 'targetAudience.groups': group._id, status: { $ne: 'archived' } });
    if (inUse > 0) {
      return res.status(409).json({ message: `This group targets ${inUse} active polic${inUse === 1 ? 'y' : 'ies'}. Change their audience or deactivate the group instead.` });
    }

    await group.deleteOne();
    await audit(req, 'target_group_deleted', group._id);
    res.json({ message: 'Target group deleted successfully' });
  } catch (error: any) {
    res.status(500).json({ message: 'Error deleting target group' });
  }
};

export const getGroupMembers = async (req: Request, res: Response) => {
  try {
    const group = await TargetAudienceGroup.findById(req.params.id).select('type rules staticMembers excludedMembers').lean();
    if (!group) return res.status(404).json({ message: 'Target group not found' });
    const members = await TeamMember.find(groupMemberFilter(group as any))
      .select(MEMBER_FIELDS)
      .sort({ firstName: 1, lastName: 1 })
      .lean();
    await TargetAudienceGroup.updateOne({ _id: group._id }, { $set: { memberCount: members.length, lastCalculated: new Date() } });
    res.json(members);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching group members' });
  }
};

export const recalculateAllGroups = async (_req: Request, res: Response) => {
  try {
    const groups = await TargetAudienceGroup.find({ isActive: true }).select('_id').lean();
    for (const group of groups) await refreshCount(group._id);
    res.json({ message: `Recalculated ${groups.length} groups` });
  } catch (error) {
    res.status(500).json({ message: 'Error recalculating groups' });
  }
};
