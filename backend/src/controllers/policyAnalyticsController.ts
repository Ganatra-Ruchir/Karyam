import { Request, Response } from 'express';
import Policy from '../models/Policy';
import PolicyAcknowledgment from '../models/PolicyAcknowledgment';
import PolicyAnalytics from '../models/PolicyAnalytics';
import TeamMember from '../models/TeamMember';
import { logger } from '../utils/logger';
import {
  ACTIVE_MEMBER_FILTER,
  acknowledgmentCycleStart,
  acknowledgmentDeadline,
  countingAcknowledgmentFilter,
  findTargetedMembers,
} from '../services/policyAudienceService';

let overallAnalyticsCache: { data: any; cachedAt: number } | null = null;
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

// Per-policy rows calculated before this instant are stale.
let lastInvalidatedAt = Date.now();

export const invalidateOverallAnalyticsCache = () => {
  overallAnalyticsCache = null;
  lastInvalidatedAt = Date.now();
};

const HOUR_MS = 60 * 60 * 1000;

/**
 * Per-policy figures over ACTIVE targeted members and the current
 * acknowledgment cycle only — a signature on an older version that required
 * re-acknowledgment does not count.
 */
export const calculatePolicyAnalytics = async (policyId: string) => {
  try {
    const policy = await Policy.findById(policyId);
    if (!policy) return null;

    const [targeted, acknowledgments] = await Promise.all([
      findTargetedMembers(policy, '_id department position'),
      PolicyAcknowledgment.find(countingAcknowledgmentFilter(policy)).select('teamMemberId acknowledgedAt').lean(),
    ]);
    const targetedIds = new Set(targeted.map((m) => String(m._id)));
    const counted = acknowledgments.filter((a) => targetedIds.has(String(a.teamMemberId)));
    const ackedIds = new Set(counted.map((a) => String(a.teamMemberId)));

    const totalTargeted = targeted.length;
    const totalAcknowledged = ackedIds.size;
    const totalPending = totalTargeted - totalAcknowledged;
    const deadline = acknowledgmentDeadline(policy);
    const totalOverdue = policy.acknowledgmentType === 'mandatory_grace' && deadline && Date.now() > deadline.getTime()
      ? totalPending
      : 0;

    const cycleStart = acknowledgmentCycleStart(policy).getTime();
    const averageTimeToAcknowledge = counted.length
      ? counted.reduce((sum, a) => sum + Math.max(0, new Date(a.acknowledgedAt).getTime() - cycleStart) / HOUR_MS, 0) / counted.length
      : 0;

    const tally = (key: 'department' | 'position') => {
      const map = new Map<string, { targeted: number; acknowledged: number }>();
      for (const member of targeted) {
        const label = String((member as any)[key] || 'Unassigned');
        const stats = map.get(label) ?? { targeted: 0, acknowledged: 0 };
        stats.targeted++;
        if (ackedIds.has(String(member._id))) stats.acknowledged++;
        map.set(label, stats);
      }
      return [...map.entries()];
    };

    return await PolicyAnalytics.findOneAndUpdate(
      { policyId },
      {
        totalTargetedTeamMembers: totalTargeted,
        totalAcknowledged,
        totalPending,
        totalOverdue,
        acknowledgmentRate: totalTargeted > 0 ? (totalAcknowledged / totalTargeted) * 100 : 0,
        averageTimeToAcknowledge,
        departmentStats: tally('department').map(([department, s]) => ({ department, ...s, pending: s.targeted - s.acknowledged })),
        roleStats: tally('position').map(([role, s]) => ({ role, ...s, pending: s.targeted - s.acknowledged })),
        lastCalculated: new Date(),
      },
      { upsert: true, new: true },
    );
  } catch (error) {
    logger.error('Error calculating policy analytics', { error: (error as Error)?.message });
    return null;
  }
};

export const getPolicyAnalytics = async (req: Request, res: Response) => {
  try {
    const { policyId } = req.params;
    let analytics = await PolicyAnalytics.findOne({ policyId }).populate('policyId', 'title category version');
    const calculatedAt = analytics ? new Date(analytics.lastCalculated).getTime() : 0;
    if (!analytics || calculatedAt < lastInvalidatedAt || Date.now() - calculatedAt > HOUR_MS) {
      analytics = await calculatePolicyAnalytics(policyId);
    }
    if (!analytics) return res.status(404).json({ message: 'Analytics not found' });
    res.json(analytics);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching policy analytics' });
  }
};

export const getOverallAnalytics = async (_req: Request, res: Response) => {
  try {
    if (overallAnalyticsCache && Date.now() - overallAnalyticsCache.cachedAt < CACHE_TTL_MS) {
      return res.json(overallAnalyticsCache.data);
    }

    const [policies, activeMembers] = await Promise.all([
      Policy.find({ status: 'published' }),
      TeamMember.countDocuments(ACTIVE_MEMBER_FILTER),
    ]);

    let totalTargeted = 0, totalAcknowledged = 0, totalPending = 0, totalOverdue = 0;
    const categoryStats = new Map<string, { total: number; acknowledged: number; pending: number }>();
    const acknowledgmentTypeStats: Record<string, { total: number; acknowledged: number; pending: number; overdue?: number }> = {
      mandatory_immediate: { total: 0, acknowledged: 0, pending: 0 },
      mandatory_grace: { total: 0, acknowledged: 0, pending: 0, overdue: 0 },
      optional: { total: 0, acknowledged: 0, pending: 0 },
    };

    for (const policy of policies) {
      const [targeted, ackIds] = await Promise.all([
        findTargetedMembers(policy, '_id'),
        PolicyAcknowledgment.distinct('teamMemberId', countingAcknowledgmentFilter(policy)),
      ]);
      const acked = new Set(ackIds.map((id: unknown) => String(id)));
      const t = targeted.length;
      const a = targeted.filter((m) => acked.has(String(m._id))).length;
      const p = t - a;
      const deadline = acknowledgmentDeadline(policy);
      const overdue = policy.acknowledgmentType === 'mandatory_grace' && deadline && Date.now() > deadline.getTime() ? p : 0;

      totalTargeted += t; totalAcknowledged += a; totalPending += p; totalOverdue += overdue;

      const cs = categoryStats.get(policy.category) ?? { total: 0, acknowledged: 0, pending: 0 };
      cs.total += t; cs.acknowledged += a; cs.pending += p;
      categoryStats.set(policy.category, cs);

      const ts = acknowledgmentTypeStats[policy.acknowledgmentType];
      if (ts) {
        ts.total += t; ts.acknowledged += a; ts.pending += p;
        if (ts.overdue !== undefined) ts.overdue += overdue;
      }
    }

    const result = {
      summary: {
        totalPolicies: policies.length, totalTargeted, totalAcknowledged, totalPending, totalOverdue,
        overallAcknowledgmentRate: totalTargeted > 0 ? (totalAcknowledged / totalTargeted) * 100 : 0,
      },
      categoryStats: [...categoryStats.entries()].map(([category, s]) => ({
        category, ...s, rate: s.total > 0 ? (s.acknowledged / s.total) * 100 : 0,
      })),
      acknowledgmentTypeStats,
      totalTeamMembers: activeMembers,
    };

    overallAnalyticsCache = { data: result, cachedAt: Date.now() };
    res.json(result);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching overall analytics' });
  }
};

export const getDepartmentAnalytics = async (req: Request, res: Response) => {
  try {
    const department = String(req.params.department ?? '');
    const members = await TeamMember.find({ ...ACTIVE_MEMBER_FILTER, department }).select('_id').lean();
    const memberIds = new Set(members.map((m) => String(m._id)));
    const policies = await Policy.find({ status: 'published' });

    let totalPolicies = 0, totalAcknowledged = 0, totalPending = 0;
    for (const policy of policies) {
      const targeted = (await findTargetedMembers(policy, '_id')).filter((m) => memberIds.has(String(m._id)));
      if (targeted.length === 0) continue;
      totalPolicies++;
      const acked = new Set((await PolicyAcknowledgment.distinct('teamMemberId', {
        ...countingAcknowledgmentFilter(policy),
        teamMemberId: { $in: targeted.map((m) => m._id) },
      })).map((id: unknown) => String(id)));
      totalAcknowledged += acked.size;
      totalPending += targeted.length - acked.size;
    }

    const total = totalAcknowledged + totalPending;
    res.json({
      department,
      totalTeamMembers: members.length,
      totalPolicies,
      totalAcknowledged,
      totalPending,
      acknowledgmentRate: total > 0 ? (totalAcknowledged / total) * 100 : 0,
    });
  } catch (error) {
    res.status(500).json({ message: 'Error fetching department analytics' });
  }
};
