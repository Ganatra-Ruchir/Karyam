import { Request, Response } from 'express';
import mongoose from 'mongoose';
import ChampionOfMonth, { LIVE_CHAMPION_STATUSES, ensureChampionIndexes } from '../models/ChampionOfMonth';
import TeamMember from '../models/TeamMember';
import Task from '../models/Task';
import User from '../models/User';
import { holdsAllPermissions, isRoot, refuseSelfDecision } from '../utils/authorization';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import { getCachedResult, invalidateCache } from '../utils/cache';
import { notify } from '../utils/realtime';
import { recordHRAudit } from '../utils/hrAudit';
import { logger } from '../utils/logger';
import { notifyUser } from '../services/notificationService';
import { userIdsHoldingPermission } from '../services/peopleNotifications';
import {
  ScoreWindow,
  attendanceEvidence,
  currentYearMonth,
  monthWindow,
  reviewerRatings,
  taskEvidence,
} from '../services/performanceScoring';

const canManage = (req: Request) => isRoot(req.user as any) || holdsAllPermissions(req.user, ['manage_champion']);
const canView = (req: Request) =>
  isRoot(req.user as any) || holdsAllPermissions(req.user, ['view_champion']) || holdsAllPermissions(req.user, ['manage_champion']);

const MEMBER_SELECT = 'firstName lastName email department position avatarUrl';
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Task priority → weighted points (per the Best Team Member scoring spec).
const PRIORITY_POINTS: Record<string, number> = { low: 1, medium: 2, high: 5, critical: 8 };

// Base score component weights (sum to 1.0).
const WEIGHTS = { consistency: 0.35, quality: 0.25, punctuality: 0.20, regularity: 0.10, taskLoad: 0.10 };

// Eligibility thresholds (gate nomination only; scores are computed for everyone).
const ELIGIBILITY_MIN_REGULARITY = 50;
const ELIGIBILITY_MIN_COMPLETED_POINTS = 1;

// Month-over-month improvement is capped to this band, reported to one decimal.
const IMPROVEMENT_CAP = 5;

const CURRENT_MONTH_TTL_SECONDS = 10 * 60;
const PAST_MONTH_TTL_SECONDS = 7 * 24 * 60 * 60;
const SCORES_CACHE_PREFIX = 'champion:scores:';

const roundTo1dp = (v: number) => Math.round(v * 10) / 10;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * An unmeasured metric is not a failing one: no work due, nobody rating the
 * work, or no working days yet each read as 100 rather than 0. Measured ratios
 * are capped at 100 — completing more than was due is not more than perfect.
 */
const UNMEASURED_SCORE = 100;
const ratioScore = (numerator: number, denominator: number): number =>
  denominator > 0 ? clamp(Math.round((numerator / denominator) * 100), 0, 100) : UNMEASURED_SCORE;

const weightedPoints = (tasks: Array<{ priority?: string }>) =>
  tasks.reduce((sum, t) => sum + (PRIORITY_POINTS[t.priority || ''] ?? 0), 0);

interface PeriodBaseScore {
  userId: string;
  teamMemberId: string;
  consistencyScore: number;
  qualityScore: number;
  punctualityScore: number;
  regularityScore: number;
  taskLoadScore: number;
  baseScore: number;
  completedPoints: number;
  totalTasks: number;
  totalCompleted: number;
  overdueCount: number;
}

/**
 * The people scored for a month: ACTIVE team members (root excluded) with work
 * in play in the month — created, due or completed inside it.
 */
async function population(window: ScoreWindow) {
  const userIds: mongoose.Types.ObjectId[] = await Task.distinct('assignedTo', {
    createdAt: { $lte: window.end },
    $or: [
      { createdAt: { $gte: window.start, $lte: window.end } },
      { completedAt: { $gte: window.start, $lte: window.end } },
      { dueDate: { $gte: window.dayFrom, $lt: window.dayToExclusive } },
    ],
  });
  const rootIds = new Set((await User.find({ role: 'root' }).select('_id').lean()).map((u) => String(u._id)));
  const members = await TeamMember.find({ userId: { $in: userIds }, status: 'active' })
    .select('_id userId hireDate')
    .lean();
  return members.filter((m) => m.userId && !rootIds.has(String(m.userId)));
}

/**
 * Per-member components for one month, from the same evidence the scorecard
 * uses (services/performanceScoring) so the two screens never disagree.
 */
async function computePeriodBaseScores(window: ScoreWindow): Promise<Map<string, PeriodBaseScore>> {
  const members = await population(window);

  const rows = await Promise.all(members.map(async (m): Promise<PeriodBaseScore> => {
    const userId = m.userId as mongoose.Types.ObjectId;
    const evidence = await taskEvidence(userId, window);

    const completedPoints = weightedPoints(evidence.completed);
    const missedPoints = weightedPoints(evidence.missed);
    // Of the work that was due (or done) this month, how much was done.
    const consistencyScore = ratioScore(completedPoints, completedPoints + missedPoints);

    // Only work with a deadline can be late; undated work is never late.
    const datedPoints = weightedPoints(evidence.completedWithDeadline);
    const latePoints = weightedPoints(evidence.late);
    const punctualityScore = ratioScore(datedPoints - latePoints, datedPoints);

    // Quality is the reviewer's completion rating only, never the assignee's own.
    const ratings = await reviewerRatings(userId, evidence.completed);
    const qualityScore = ratings.length > 0
      ? clamp(Math.round((ratings.reduce((s, r) => s + r, 0) / ratings.length / 5) * 100), 0, 100)
      : UNMEASURED_SCORE;

    // Against the working days that passed, so a no-show day counts as absence.
    const attendance = await attendanceEvidence(m._id as mongoose.Types.ObjectId, window, m.hireDate);
    const regularityScore = ratioScore(attendance.present, attendance.expected);

    return {
      userId: String(userId),
      teamMemberId: String(m._id),
      consistencyScore,
      qualityScore,
      punctualityScore,
      regularityScore,
      taskLoadScore: 0,
      baseScore: 0,
      completedPoints,
      totalTasks: evidence.inPlay.length,
      totalCompleted: evidence.completed.length,
      overdueCount: evidence.missed.length,
    };
  }));

  // Task Load is relative to the best performer this period.
  const teamMaxCompleted = rows.reduce((max, r) => Math.max(max, r.completedPoints), 0);
  for (const r of rows) {
    r.taskLoadScore = ratioScore(r.completedPoints, teamMaxCompleted);
    r.baseScore = Math.round(
      WEIGHTS.consistency * r.consistencyScore +
      WEIGHTS.quality * r.qualityScore +
      WEIGHTS.punctuality * r.punctualityScore +
      WEIGHTS.regularity * r.regularityScore +
      WEIGHTS.taskLoad * r.taskLoadScore,
    );
  }
  return new Map(rows.map((r) => [r.userId, r]));
}

export interface ComputedScore {
  userId: string;
  teamMember: { _id: string; firstName?: string; lastName?: string; email?: string; department?: string; position?: string; avatarUrl?: string } | null;
  consistencyScore: number;
  qualityScore: number;
  punctualityScore: number;
  regularityScore: number;
  taskLoadScore: number;
  baseScore: number;
  improvementRate: number;
  compositeScore: number;
  eligible: boolean;
  totalTasks: number;
  totalCompleted: number;
  completedPoints: number;
  overdueCount: number;
}

// Tie-breakers: composite → consistency → punctuality → quality → completed points → fewer overdue.
function compareScores(a: ComputedScore, b: ComputedScore): number {
  return (
    b.compositeScore - a.compositeScore ||
    b.consistencyScore - a.consistencyScore ||
    b.punctualityScore - a.punctualityScore ||
    b.qualityScore - a.qualityScore ||
    b.completedPoints - a.completedPoints ||
    a.overdueCount - b.overdueCount
  );
}

async function computeScoresUncached(year: number, month: number): Promise<ComputedScore[]> {
  const prev = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
  const [current, previous] = await Promise.all([
    computePeriodBaseScores(await monthWindow(year, month)),
    computePeriodBaseScores(await monthWindow(prev.year, prev.month)),
  ]);

  const members = await TeamMember.find({ _id: { $in: [...current.values()].map((c) => c.teamMemberId) } })
    .select(MEMBER_SELECT)
    .lean();
  const memberById = new Map(members.map((m) => [String(m._id), m]));

  const results: ComputedScore[] = [...current.values()].map((cur) => {
    // No prior month → no change, so a first month is never penalised.
    const prevBase = previous.get(cur.userId)?.baseScore ?? cur.baseScore;
    const improvementRate = roundTo1dp(clamp(cur.baseScore - prevBase, -IMPROVEMENT_CAP, IMPROVEMENT_CAP));
    const compositeScore = roundTo1dp(clamp(cur.baseScore + improvementRate, 0, 100));
    const member = memberById.get(cur.teamMemberId);
    return {
      userId: cur.userId,
      teamMember: member
        ? {
            _id: String(member._id),
            firstName: member.firstName,
            lastName: member.lastName,
            email: member.email,
            department: member.department,
            position: member.position,
            avatarUrl: (member as any).avatarUrl,
          }
        : null,
      consistencyScore: cur.consistencyScore,
      qualityScore: cur.qualityScore,
      punctualityScore: cur.punctualityScore,
      regularityScore: cur.regularityScore,
      taskLoadScore: cur.taskLoadScore,
      baseScore: cur.baseScore,
      improvementRate,
      compositeScore,
      eligible: cur.regularityScore >= ELIGIBILITY_MIN_REGULARITY && cur.completedPoints >= ELIGIBILITY_MIN_COMPLETED_POINTS,
      totalTasks: cur.totalTasks,
      totalCompleted: cur.totalCompleted,
      completedPoints: cur.completedPoints,
      overdueCount: cur.overdueCount,
    };
  });

  results.sort(compareScores);
  return results;
}

/**
 * Ranked scores for a month, cached per month. The current month changes as
 * work is done, so it is cached briefly; a finished month is cached for a week.
 */
async function computeScores(year: number, month: number, opts: { fresh?: boolean } = {}): Promise<ComputedScore[]> {
  const key = `${SCORES_CACHE_PREFIX}${year}-${String(month).padStart(2, '0')}`;
  if (opts.fresh) await invalidateCache(key);
  const now = await currentYearMonth();
  const isPast = year < now.year || (year === now.year && month < now.month);
  return getCachedResult(key, () => computeScoresUncached(year, month), isPast ? PAST_MONTH_TTL_SECONDS : CURRENT_MONTH_TTL_SECONDS);
}

/** Month/year from a request, defaulting to the organisation's current month. */
async function readPeriod(source: Record<string, unknown>): Promise<{ year: number; month: number } | null> {
  const now = await currentYearMonth();
  const year = source.year === undefined || source.year === '' ? now.year : Number(source.year);
  const month = source.month === undefined || source.month === '' ? now.month : Number(source.month);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12 || year < 2000 || year > 2200) {
    return null;
  }
  return { year, month };
}

const populateChampion = (q: any) =>
  q.populate('teamMember', MEMBER_SELECT)
    .populate('nominatedBy', 'name email')
    .populate('reviewedBy', 'name email')
    .populate('announcedBy', 'name email');

/** Ids-only change signal to champion reviewers, viewers and the nominee. */
function signalChampionChange(id: unknown, status: string, nomineeUserId?: unknown) {
  notify('champion:updated', { _id: String(id), status }, {
    users: nomineeUserId ? [nomineeUserId as any] : [],
    permissions: ['view_champion', 'manage_champion'],
  });
}

const scoresOf = (s: ComputedScore) => ({
  consistencyScore: s.consistencyScore,
  qualityScore: s.qualityScore,
  punctualityScore: s.punctualityScore,
  regularityScore: s.regularityScore,
  taskLoadScore: s.taskLoadScore,
  baseScore: s.baseScore,
  improvementRate: s.improvementRate,
  compositeScore: s.compositeScore,
});

// POST /champion/nominate  { month, year, teamMember?, note? }
export const nominateChampion = async (req: Request, res: Response) => {
  try {
    if (!canManage(req)) return res.status(403).json({ message: 'Access denied. Required: manage_champion' });
    const period = await readPeriod(req.body ?? {});
    if (!period) return res.status(400).json({ message: 'Invalid month or year' });
    const { year, month } = period;

    await ensureChampionIndexes();
    const live = await ChampionOfMonth.exists({ year, month, status: { $in: LIVE_CHAMPION_STATUSES } });
    if (live) {
      return res.status(409).json({ message: `A champion for ${MONTH_NAMES[month - 1]} ${year} is already nominated` });
    }

    // Nominations use fresh figures, not a cached leaderboard.
    const scored = await computeScores(year, month, { fresh: true });
    if (!scored.length) return res.status(400).json({ message: 'No scored work found for this month' });

    const requested = typeof req.body?.teamMember === 'string' && req.body.teamMember ? req.body.teamMember : null;
    let pick: ComputedScore | undefined;
    if (requested) {
      if (!mongoose.isValidObjectId(requested)) return res.status(400).json({ message: 'Invalid team member' });
      pick = scored.find((s) => s.teamMember && s.teamMember._id === String(requested));
      if (!pick) {
        return res.status(400).json({ message: 'That team member is not active or has no scored work this month' });
      }
    } else {
      pick = scored.find((s) => s.eligible && s.teamMember);
      if (!pick) {
        return res.status(400).json({ message: 'No eligible team member this month (attendance or completed-work threshold not met)' });
      }
    }

    const refusal = await refuseSelfDecision(req.user, { userId: pick.userId });
    if (refusal) return res.status(403).json({ message: 'You cannot nominate yourself' });

    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 1000) : '';
    let champion;
    try {
      champion = await ChampionOfMonth.create({
        teamMember: pick.teamMember!._id,
        userId: pick.userId,
        month,
        year,
        scores: scoresOf(pick),
        status: 'pending',
        manualNomination: !!requested,
        nominationNote: note || undefined,
        nominatedBy: (req.user as any)._id,
        nominatedAt: new Date(),
      });
    } catch (error) {
      if ((error as { code?: number })?.code === 11000) {
        return res.status(409).json({ message: `A champion for ${MONTH_NAMES[month - 1]} ${year} is already nominated` });
      }
      throw error;
    }

    await recordHRAudit(req, {
      action: 'champion_nominated',
      entityType: 'champion',
      entityId: champion._id,
      changes: { year, month, manual: !!requested },
    });

    // Reviewers are whoever holds manage_champion — except the nominee.
    const reviewers = (await userIdsHoldingPermission('manage_champion'))
      .filter((id) => id !== pick!.userId && id !== String((req.user as any)._id));
    const name = `${pick.teamMember!.firstName ?? ''} ${pick.teamMember!.lastName ?? ''}`.trim();
    await Promise.all(reviewers.map((userId) => notifyUser({
      userId,
      type: 'CHAMPION_NOMINATED',
      title: 'Champion of the Month — review required',
      message: `${name} has been nominated as Champion for ${MONTH_NAMES[month - 1]} ${year}. Please review the nomination.`,
    })));

    await invalidateCache(SCORES_CACHE_PREFIX);
    signalChampionChange(champion._id, 'pending', pick.userId);
    res.status(201).json(await populateChampion(ChampionOfMonth.findById(champion._id)).lean());
  } catch (error: any) {
    logger.error(`Champion nomination failed: ${error?.message}`);
    res.status(500).json({ message: 'Could not nominate the champion' });
  }
};

// GET /champion
export const getChampions = async (req: Request, res: Response) => {
  try {
    if (!canView(req)) return res.status(403).json({ message: 'Access denied. Required: view_champion' });
    const champions = await populateChampion(ChampionOfMonth.find()).sort({ year: -1, month: -1, createdAt: -1 }).limit(120).lean();
    res.json(champions);
  } catch (error: any) {
    logger.error(`Champion list failed: ${error?.message}`);
    res.status(500).json({ message: 'Could not load champions' });
  }
};

// GET /champion/announced  (all authenticated users — public display)
export const getAnnouncedChampions = async (_req: Request, res: Response) => {
  try {
    const champions = await ChampionOfMonth.find({ status: 'announced' })
      .populate('teamMember', 'firstName lastName department position avatarUrl')
      .select('teamMember month year scores.compositeScore status announcedAt')
      .sort({ year: -1, month: -1 })
      .limit(12)
      .lean();
    res.json(champions);
  } catch (error: any) {
    logger.error(`Announced champions failed: ${error?.message}`);
    res.status(500).json({ message: 'Could not load champions' });
  }
};

// GET /champion/scores — every scored member's breakdown for a month (view_champion)
export const getAllScores = async (req: Request, res: Response) => {
  try {
    if (!canView(req)) return res.status(403).json({ message: 'Access denied. Required: view_champion' });
    const period = await readPeriod(req.query as Record<string, unknown>);
    if (!period) return res.status(400).json({ message: 'Invalid month or year' });
    const scores = await computeScores(period.year, period.month);
    res.json({ year: period.year, month: period.month, scores });
  } catch (error: any) {
    logger.error(`Champion scores failed: ${error?.message}`);
    res.status(500).json({ message: 'Could not compute scores' });
  }
};

/**
 * GET /champion/leaderboard — ranked standings, open to every authenticated
 * user. Carries rank, name, department and the composite figure only: the
 * component breakdown (attendance, quality) stays on the gated scores endpoint.
 */
export const getLeaderboard = async (req: Request, res: Response) => {
  try {
    const period = await readPeriod(req.query as Record<string, unknown>);
    if (!period) return res.status(400).json({ success: false, message: 'Invalid month or year' });
    const { year, month } = period;

    const requestedLimit = parseInt(req.query.limit as string, 10);
    const limit = Number.isFinite(requestedLimit) ? Math.min(Math.max(requestedLimit, 1), 50) : 10;

    const scores = await computeScores(year, month);
    const callerId = String((req.user as any)?._id ?? '');

    const entries = scores.slice(0, limit).map((score, index) => {
      const tm = score.teamMember;
      const name = tm ? [tm.firstName, tm.lastName].filter(Boolean).join(' ') : '';
      return {
        rank: index + 1,
        userId: score.userId,
        name: name || 'Unknown',
        department: tm?.department ?? null,
        position: tm?.position ?? null,
        avatarUrl: tm?.avatarUrl ?? null,
        score: score.compositeScore,
        tasksCompleted: score.totalCompleted,
        isCurrentUser: !!callerId && score.userId === callerId,
      };
    });

    const ownIndex = callerId ? scores.findIndex((s) => s.userId === callerId) : -1;
    const ownRank = ownIndex >= 0
      ? {
          rank: ownIndex + 1,
          score: scores[ownIndex].compositeScore,
          tasksCompleted: scores[ownIndex].totalCompleted,
          outsideTop: ownIndex >= limit,
        }
      : null;

    res.json({ success: true, data: { year, month, totalRanked: scores.length, entries, ownRank } });
  } catch (error: any) {
    logger.error(`Leaderboard failed: ${error?.message}`);
    res.status(500).json({ success: false, message: 'Error building leaderboard' });
  }
};

// PATCH /champion/:id/review  { action: 'approve' | 'reject', rejectionReason? }
export const reviewChampion = async (req: Request, res: Response) => {
  try {
    if (!canManage(req)) return res.status(403).json({ message: 'Access denied. Required: manage_champion' });
    const { action } = req.body ?? {};
    if (!['approve', 'reject'].includes(action)) return res.status(400).json({ message: 'action must be approve or reject' });
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid champion id' });

    const existing = await ChampionOfMonth.findById(req.params.id).select('userId status').lean();
    if (!existing) return res.status(404).json({ message: 'Champion record not found' });
    const refusal = await refuseSelfDecision(req.user, { userId: existing.userId });
    if (refusal) return res.status(403).json({ message: 'You cannot review your own nomination' });

    const rejectionReason = typeof req.body?.rejectionReason === 'string' ? req.body.rejectionReason.trim() : '';
    if (action === 'reject' && rejectionReason.length < 5) {
      return res.status(400).json({ message: 'Give the reason for rejecting (at least 5 characters)' });
    }

    const updated = await transition(ChampionOfMonth, existing._id, 'pending', {
      $set: {
        status: action === 'approve' ? 'approved' : 'rejected',
        reviewedBy: (req.user as any)._id,
        reviewedAt: new Date(),
        ...(action === 'reject' ? { rejectionReason: rejectionReason.slice(0, 1000) } : {}),
      },
    });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);

    await recordHRAudit(req, {
      action: action === 'approve' ? 'champion_approved' : 'champion_rejected',
      entityType: 'champion',
      entityId: existing._id,
    });
    signalChampionChange(existing._id, action === 'approve' ? 'approved' : 'rejected', existing.userId);
    res.json(await populateChampion(ChampionOfMonth.findById(existing._id)).lean());
  } catch (error: any) {
    logger.error(`Champion review failed: ${error?.message}`);
    res.status(500).json({ message: 'Could not review the nomination' });
  }
};

// PATCH /champion/:id/announce
export const announceChampion = async (req: Request, res: Response) => {
  try {
    if (!canManage(req)) return res.status(403).json({ message: 'Access denied. Required: manage_champion' });
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid champion id' });

    const existing = await ChampionOfMonth.findById(req.params.id)
      .populate<{ teamMember: any }>('teamMember', 'firstName lastName department status')
      .lean();
    if (!existing) return res.status(404).json({ message: 'Champion record not found' });
    if (existing.teamMember?.status && existing.teamMember.status !== 'active') {
      return res.status(409).json({ message: 'The nominee is no longer an active team member' });
    }

    const updated = await transition(ChampionOfMonth, existing._id, 'approved', {
      $set: { status: 'announced', announcedAt: new Date(), announcedBy: (req.user as any)._id },
    });
    if (!updated) return res.status(409).json({ message: 'Only an approved nomination can be announced' });

    // Everyone currently working here hears about it — not every account ever created.
    const activeUsers = (await TeamMember.find({ status: 'active', userId: { $ne: null } }).select('userId').lean())
      .map((m) => String(m.userId));
    const tm = existing.teamMember;
    const monthName = MONTH_NAMES[existing.month - 1];
    const who = `${tm?.firstName ?? ''} ${tm?.lastName ?? ''}`.trim();
    const where = tm?.department ? ` (${tm.department})` : '';
    await Promise.all(activeUsers.map((userId) => notifyUser({
      userId,
      type: 'CHAMPION_ANNOUNCED',
      title: `Champion of ${monthName} ${existing.year}`,
      message: `Congratulations to ${who}${where}, Champion of ${monthName} ${existing.year} with a score of ${existing.scores?.compositeScore ?? 0}%!`,
    })));

    await recordHRAudit(req, { action: 'champion_announced', entityType: 'champion', entityId: existing._id });
    await invalidateCache(SCORES_CACHE_PREFIX);
    signalChampionChange(existing._id, 'announced', existing.userId);
    res.json(await populateChampion(ChampionOfMonth.findById(existing._id)).lean());
  } catch (error: any) {
    logger.error(`Champion announcement failed: ${error?.message}`);
    res.status(500).json({ message: 'Could not announce the champion' });
  }
};
