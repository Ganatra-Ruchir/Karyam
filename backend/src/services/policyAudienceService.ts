/**
 * Who a policy is for, whether it is in force, and whether someone has
 * acknowledged the current cycle.
 *
 * Every policy read, acknowledgment, notification, reminder and analytics
 * figure goes through here, so they cannot disagree about who is targeted.
 * Only ACTIVE team members are ever targeted: inactive and terminated people
 * are not emailed, not counted as pending, and cannot sign.
 */
import mongoose, { FilterQuery } from 'mongoose';
import type { IPolicy } from '../models/Policy';
import TeamMember, { ITeamMember } from '../models/TeamMember';
import Department from '../models/Department';
import TargetAudienceGroup, {
  ITargetRule,
  TARGET_RULE_FIELDS,
  TARGET_RULE_OPERATORS,
  TargetRuleField,
} from '../models/TargetAudienceGroup';
import PolicyAcknowledgment from '../models/PolicyAcknowledgment';
import { escapeRegex } from '../utils/textSafety';
import { NAME_COLLATION } from './orgStructureService';

export const ACTIVE_MEMBER_FILTER = { status: 'active' } as const;

type PolicyLike = Pick<IPolicy, 'targetAudience' | 'status' | 'effectiveDate' | 'expiryDate'
  | 'acknowledgmentType' | 'gracePeriodDays' | 'publishedAt' | 'acknowledgmentCycleStartedAt'> & { _id?: unknown };

const DAY_MS = 24 * 60 * 60 * 1000;

/** Mongo filter for policies that are published and currently in force. */
export const inEffectPolicyFilter = (now: Date = new Date()): FilterQuery<IPolicy> => ({
  status: 'published',
  effectiveDate: { $lte: now },
  $or: [{ expiryDate: { $exists: false } }, { expiryDate: null }, { expiryDate: { $gte: now } }],
});

export const isPolicyInEffect = (policy: Pick<IPolicy, 'status' | 'effectiveDate' | 'expiryDate'>, now: Date = new Date()): boolean =>
  policy.status === 'published'
  && new Date(policy.effectiveDate).getTime() <= now.getTime()
  && (!policy.expiryDate || new Date(policy.expiryDate).getTime() >= now.getTime());

/** When the current acknowledgment cycle began (first publish, or the last re-acknowledgment version). */
export const acknowledgmentCycleStart = (policy: PolicyLike): Date =>
  new Date(policy.acknowledgmentCycleStartedAt ?? policy.publishedAt ?? policy.effectiveDate);

/** The date by which a mandatory policy must be acknowledged, or null when there is none. */
export const acknowledgmentDeadline = (policy: PolicyLike): Date | null => {
  if (policy.acknowledgmentType === 'mandatory_immediate') return acknowledgmentCycleStart(policy);
  if (policy.acknowledgmentType === 'mandatory_grace' && policy.gracePeriodDays) {
    return new Date(acknowledgmentCycleStart(policy).getTime() + policy.gracePeriodDays * DAY_MS);
  }
  return null;
};

/** Filter for acknowledgments that count towards the policy's CURRENT cycle. */
export const countingAcknowledgmentFilter = (policy: PolicyLike): FilterQuery<any> => {
  const filter: FilterQuery<any> = { policyId: policy._id, isValid: true };
  if (policy.acknowledgmentCycleStartedAt) filter.acknowledgedAt = { $gte: policy.acknowledgmentCycleStartedAt };
  return filter;
};

export const acknowledgedMemberIds = async (policy: PolicyLike): Promise<Set<string>> => {
  const ids = await PolicyAcknowledgment.distinct('teamMemberId', countingAcknowledgmentFilter(policy));
  return new Set(ids.map((id: unknown) => String(id)));
};

export const hasAcknowledgedCurrentCycle = async (policy: PolicyLike, teamMemberId: unknown): Promise<boolean> =>
  !!(await PolicyAcknowledgment.exists({ ...countingAcknowledgmentFilter(policy), teamMemberId }));

// ── Target-audience group rules ─────────────────────────────────────────────

const STRING_FIELDS = new Set<TargetRuleField>(['department', 'position', 'address.city', 'address.state', 'address.country']);
const MAX_RULES = 20;
const MAX_LIST_VALUES = 100;
const MAX_VALUE_LENGTH = 200;

/**
 * Normalise and validate client-supplied rules against the fixed field and
 * operator lists. Returns the clean rules or a message explaining the first
 * problem.
 */
export const validateTargetRules = (raw: unknown): { rules: ITargetRule[] } | { error: string } => {
  if (raw === undefined || raw === null) return { rules: [] };
  if (!Array.isArray(raw)) return { error: 'rules must be a list' };
  if (raw.length > MAX_RULES) return { error: `A group can have at most ${MAX_RULES} rules` };

  const rules: ITargetRule[] = [];
  for (const [index, item] of raw.entries()) {
    const n = index + 1;
    const field = item?.field;
    const operator = item?.operator;
    if (!TARGET_RULE_FIELDS.includes(field)) return { error: `Rule ${n}: field must be one of ${TARGET_RULE_FIELDS.join(', ')}` };
    if (!TARGET_RULE_OPERATORS.includes(operator)) return { error: `Rule ${n}: unknown operator` };
    const logicalOperator = item?.logicalOperator === 'OR' ? 'OR' : 'AND';

    const isList = operator === 'in' || operator === 'notIn';
    let value: string | string[];
    if (isList) {
      const list = Array.isArray(item.value)
        ? item.value
        : typeof item.value === 'string' ? item.value.split(',') : null;
      if (!list) return { error: `Rule ${n}: value must be a list` };
      const cleaned = list.map((v: unknown) => String(v ?? '').trim()).filter(Boolean);
      if (cleaned.length === 0) return { error: `Rule ${n}: list is empty` };
      if (cleaned.length > MAX_LIST_VALUES) return { error: `Rule ${n}: at most ${MAX_LIST_VALUES} values` };
      if (cleaned.some((v: string) => v.length > MAX_VALUE_LENGTH)) return { error: `Rule ${n}: value too long` };
      value = cleaned;
    } else {
      if (typeof item.value !== 'string' && typeof item.value !== 'number') return { error: `Rule ${n}: value is required` };
      value = String(item.value).trim();
      if (!value) return { error: `Rule ${n}: value is required` };
      if (value.length > MAX_VALUE_LENGTH) return { error: `Rule ${n}: value too long` };
    }

    if ((operator === 'greaterThan' || operator === 'lessThan') && field !== 'hireDate') {
      return { error: `Rule ${n}: "${operator}" only applies to hireDate` };
    }
    if (operator === 'contains' && !STRING_FIELDS.has(field)) {
      return { error: `Rule ${n}: "contains" only applies to text fields` };
    }
    if (field === 'hireDate') {
      const values = Array.isArray(value) ? value : [value];
      if (values.some((v) => Number.isNaN(new Date(v).getTime()))) return { error: `Rule ${n}: hireDate needs a valid date` };
    }
    if (field === 'manager') {
      const values = Array.isArray(value) ? value : [value];
      if (values.some((v) => !mongoose.Types.ObjectId.isValid(v))) return { error: `Rule ${n}: manager must be a team member id` };
    }
    rules.push({ field, operator, value, logicalOperator });
  }
  return { rules };
};

const castValue = (field: TargetRuleField, value: string): unknown => {
  if (field === 'hireDate') return new Date(value);
  if (field === 'manager') return new mongoose.Types.ObjectId(value);
  return value;
};

const ruleCondition = (rule: ITargetRule): FilterQuery<ITeamMember> => {
  const { field, operator } = rule;
  const values = (Array.isArray(rule.value) ? rule.value : [rule.value]).map((v) => castValue(field, String(v)));
  const single = values[0];
  switch (operator) {
    case 'equals':
      return field === 'hireDate'
        ? { [field]: { $gte: single, $lt: new Date((single as Date).getTime() + DAY_MS) } }
        : { [field]: single };
    case 'notEquals':
      return { [field]: { $ne: single } };
    case 'contains':
      return { [field]: { $regex: escapeRegex(String(single)), $options: 'i' } };
    case 'greaterThan':
      return { [field]: { $gt: single } };
    case 'lessThan':
      return { [field]: { $lt: single } };
    case 'in':
      return { [field]: { $in: values } };
    case 'notIn':
      return { [field]: { $nin: values } };
    default:
      return { _id: null };
  }
};

/**
 * Rules combine left to right: each rule's `logicalOperator` joins it to the
 * NEXT rule, which is how the builder presents them ("A and B or C" = (A and B) or C).
 */
export const rulesToFilter = (rules: ITargetRule[]): FilterQuery<ITeamMember> => {
  if (!rules.length) return {};
  let expr: FilterQuery<ITeamMember> = ruleCondition(rules[0]);
  for (let i = 1; i < rules.length; i++) {
    const joiner = rules[i - 1].logicalOperator === 'OR' ? '$or' : '$and';
    expr = { [joiner]: [expr, ruleCondition(rules[i])] };
  }
  return expr;
};

type GroupShape = {
  type: 'static' | 'dynamic';
  rules?: ITargetRule[];
  staticMembers?: unknown[];
  excludedMembers?: unknown[];
};

/** Mongo filter selecting the ACTIVE members of a group definition. */
export const groupMemberFilter = (group: GroupShape): FilterQuery<ITeamMember> => {
  const excluded = (group.excludedMembers ?? []).map((id) => String(id));
  const membership: FilterQuery<ITeamMember> = group.type === 'static'
    ? { _id: { $in: (group.staticMembers ?? []).map((id) => String(id)), $nin: excluded } }
    : { $and: [rulesToFilter(group.rules ?? []), excluded.length ? { _id: { $nin: excluded } } : {}] };
  return { $and: [ACTIVE_MEMBER_FILTER, membership] };
};

const groupsMemberIds = async (groupIds: unknown[]): Promise<string[]> => {
  if (!groupIds.length) return [];
  const groups = await TargetAudienceGroup.find({ _id: { $in: groupIds }, isActive: true })
    .select('type rules staticMembers excludedMembers').lean();
  const ids = new Set<string>();
  for (const group of groups) {
    const members = await TeamMember.find(groupMemberFilter(group as GroupShape)).select('_id').lean();
    members.forEach((m) => ids.add(String(m._id)));
  }
  return [...ids];
};

// ── Department audiences ────────────────────────────────────────────────────

const OBJECT_ID = /^[0-9a-f]{24}$/i;
const sameName = (a: string, b: string) => a.localeCompare(b, 'en', { sensitivity: 'accent' }) === 0;

/**
 * A department audience stores Department ids. Policies saved before that
 * store department NAMES, so each value is read as an id when it looks like
 * one and as a name otherwise.
 */
const resolveDepartmentValues = async (values: string[]) => {
  const idValues = values.filter((v) => OBJECT_ID.test(v));
  const nameValues = values.filter((v) => !OBJECT_ID.test(v));
  const departments = idValues.length || nameValues.length
    ? await Department.find({ $or: [{ _id: { $in: idValues } }, { name: { $in: nameValues } }] })
      .collation(NAME_COLLATION)
      .select('_id name')
      .lean()
    : [];
  const unresolvedNames = nameValues.filter((n) => !departments.some((d) => sameName(d.name, n)));
  return { departments, unresolvedNames };
};

/**
 * Members of the chosen departments. Linked members match by `departmentId`,
 * so a renamed department keeps its audience; members not yet linked match by
 * the department's name; and a legacy name that no Department carries matches
 * on the name alone.
 */
const departmentAudienceFilter = async (values: string[]): Promise<FilterQuery<ITeamMember>> => {
  const { departments, unresolvedNames } = await resolveDepartmentValues(values);
  const or: FilterQuery<ITeamMember>[] = [];
  if (departments.length) {
    or.push({ departmentId: { $in: departments.map((d) => d._id) } });
    or.push({ departmentId: { $in: [null, undefined] }, department: { $in: departments.map((d) => d.name) } } as FilterQuery<ITeamMember>);
  }
  if (unresolvedNames.length) or.push({ department: { $in: unresolvedNames } });
  return or.length ? { $or: or } : { _id: null };
};

/** Display names for stored department values (ids or legacy names), in order. */
export const departmentAudienceLabels = async (values: string[]): Promise<string[]> => {
  const { departments } = await resolveDepartmentValues(values);
  return values.map((v) => {
    const match = OBJECT_ID.test(v)
      ? departments.find((d) => String(d._id) === v)
      : departments.find((d) => sameName(d.name, v));
    return match?.name ?? (OBJECT_ID.test(v) ? 'Removed department' : v);
  });
};

/** Mongo filter selecting every ACTIVE team member the policy is aimed at. */
export const targetedMemberFilter = async (policy: Pick<IPolicy, 'targetAudience'>): Promise<FilterQuery<ITeamMember>> => {
  const audience = policy.targetAudience ?? { type: 'all' };
  switch (audience.type) {
    case 'all':
      return { ...ACTIVE_MEMBER_FILTER };
    case 'department':
      return { $and: [ACTIVE_MEMBER_FILTER, await departmentAudienceFilter(audience.departments ?? [])] };
    case 'role':
      return { ...ACTIVE_MEMBER_FILTER, position: { $in: audience.roles ?? [] } };
    case 'specific':
      return { ...ACTIVE_MEMBER_FILTER, _id: { $in: audience.teamMembers ?? [] } };
    case 'group':
      return { ...ACTIVE_MEMBER_FILTER, _id: { $in: await groupsMemberIds(audience.groups ?? []) } };
    default:
      return { _id: null };
  }
};

export const findTargetedMembers = async (
  policy: Pick<IPolicy, 'targetAudience'>,
  select = '_id firstName lastName email teamMemberId department position userId',
) => TeamMember.find(await targetedMemberFilter(policy)).select(select).lean();

/** Is this member (by id) among the active people the policy targets? */
export const isMemberTargeted = async (policy: Pick<IPolicy, 'targetAudience'>, teamMemberId: unknown): Promise<boolean> => {
  if (!teamMemberId) return false;
  const filter = await targetedMemberFilter(policy);
  return !!(await TeamMember.exists({ $and: [filter, { _id: teamMemberId }] }));
};

/**
 * Validate a client-supplied target audience. Ids are checked to exist so a
 * policy cannot silently reach nobody.
 */
export const normalizeTargetAudience = async (raw: unknown): Promise<{ audience: IPolicy['targetAudience'] } | { error: string }> => {
  let value: any = raw;
  if (typeof raw === 'string') {
    try { value = JSON.parse(raw); } catch { return { error: 'Invalid target audience' }; }
  }
  if (value === undefined || value === null || value === '') return { audience: { type: 'all' } };
  const type = value?.type;
  const strings = (list: unknown): string[] =>
    Array.isArray(list) ? [...new Set(list.map((v) => String(v ?? '').trim()).filter(Boolean))].slice(0, 200) : [];
  const ids = (list: unknown): string[] => strings(list).filter((v) => mongoose.Types.ObjectId.isValid(v));

  switch (type) {
    case 'all':
      return { audience: { type: 'all' } };
    case 'department': {
      const values = strings(value.departments);
      if (!values.length) return { error: 'Choose at least one department' };
      // Stored as ids; a legacy name that matches a Department is upgraded to
      // its id, and one that matches none is kept as a name.
      const { departments } = await resolveDepartmentValues(values);
      const missingIds = values.filter((v) => OBJECT_ID.test(v) && !departments.some((d) => String(d._id) === v));
      if (missingIds.length) return { error: 'Some selected departments no longer exist' };
      const stored = values.map((v) => {
        if (OBJECT_ID.test(v)) return v;
        const match = departments.find((d) => sameName(d.name, v));
        return match ? String(match._id) : v;
      });
      return { audience: { type, departments: [...new Set(stored)] } };
    }
    case 'role': {
      const roles = strings(value.roles);
      if (!roles.length) return { error: 'Choose at least one role' };
      return { audience: { type, roles } };
    }
    case 'specific': {
      const memberIds = ids(value.teamMembers);
      if (!memberIds.length) return { error: 'Choose at least one team member' };
      const found = await TeamMember.countDocuments({ _id: { $in: memberIds } });
      if (found !== memberIds.length) return { error: 'Some selected team members no longer exist' };
      return { audience: { type, teamMembers: memberIds.map((id) => new mongoose.Types.ObjectId(id)) } };
    }
    case 'group': {
      // The upload form used to send a single `groupId`.
      const groupIds = ids(value.groups ?? (value.groupId ? [value.groupId] : []));
      if (!groupIds.length) return { error: 'Choose at least one target group' };
      const found = await TargetAudienceGroup.countDocuments({ _id: { $in: groupIds }, isActive: true });
      if (found !== groupIds.length) return { error: 'Some selected target groups are missing or inactive' };
      return { audience: { type, groups: groupIds.map((id) => new mongoose.Types.ObjectId(id)) } };
    }
    default:
      return { error: 'Invalid target audience type' };
  }
};
