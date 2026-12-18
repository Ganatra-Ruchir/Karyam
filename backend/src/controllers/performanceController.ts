// path: backend/src/controllers/performanceController.ts

import { Request, Response } from 'express';
import mongoose from 'mongoose';
import PerformanceReview from '../models/PerformanceReview';
import Goal from '../models/Goal';
import PerformanceFeedback from '../models/PerformanceFeedback';
import PerformanceImprovement from '../models/PerformanceImprovement';
import { AnalyticsService } from '../services/analyticsService';
import Task from '../models/Task';
import TeamMember from '../models/TeamMember';
import User from '../models/User';
import {
  scoreFromAttendance,
  scoreFromFailures,
  scoreFromRatings,
} from '../constants/performanceScores';
import { pickFields } from '../utils/pickFields';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import { refuseSelfDecision, isRoot } from '../utils/authorization';
import { recordHRAudit } from '../utils/hrAudit';
import { notify } from '../utils/realtime';
import { notifyPeople } from '../services/peopleNotifications';
import { logger } from '../utils/logger';
import {
  performanceScope,
  visibleMemberIds,
  canSeeMember,
  canManageMember,
  canViewOrgPerformance,
  isObjectId,
  PerformanceScope,
} from '../services/performanceAccess';
import {
  ScoreWindow,
  monthWindow,
  yearWindow,
  windowForRange,
  currentYearMonth,
  taskEvidence,
  reviewerRatings,
  attendanceEvidence,
} from '../services/performanceScoring';

const MEMBER_SELECT = 'firstName lastName teamMemberId position department avatarUrl userId';
const USER_SELECT = 'name email';

const fail = (res: Response, error: unknown, status = 500, fallback = 'Something went wrong') => {
  const message = (error as Error)?.message;
  if (status >= 500) logger.error(`Performance: ${message}`);
  return res.status(status).json({ message: status >= 500 ? fallback : (message || fallback) });
};

/** Signal (ids only) that a performance record changed, to the subject and org-wide viewers. */
async function signalChange(kind: string, id: unknown, subjectTeamMemberId: unknown, extraUsers: unknown[] = []) {
  try {
    const subject = subjectTeamMemberId
      ? await TeamMember.findById(subjectTeamMemberId).select('userId manager').lean()
      : null;
    let managerUser: unknown = null;
    if (subject?.manager) {
      managerUser = (await TeamMember.findById(subject.manager).select('userId').lean())?.userId ?? null;
    }
    notify(
      'performance:updated',
      { kind, _id: String(id) },
      { users: [subject?.userId as any, managerUser as any, ...(extraUsers as any[])], permissions: ['view_team_performance'] },
    );
  } catch (error) {
    logger.warn(`Performance realtime signal failed: ${(error as Error)?.message}`);
  }
  AnalyticsService.notifyChange('performance');
}

async function activeMember(id: unknown) {
  if (!isObjectId(id)) return null;
  return TeamMember.findOne({ _id: id, status: 'active' }).select('_id userId firstName lastName').lean();
}

const memberFilter = (scope: PerformanceScope, extra: Record<string, unknown> = {}, alsoField?: string) => {
  const ids = visibleMemberIds(scope);
  if (!ids) return { ...extra };
  const or: Record<string, unknown>[] = [{ teamMember: { $in: ids } }];
  if (alsoField && scope.self) or.push({ [alsoField]: scope.self });
  return { ...extra, $or: or };
};

const readQueryString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

const validRatings = (ratings: unknown): string | null => {
  if (!Array.isArray(ratings) || ratings.length === 0) return 'At least one competency rating is required';
  for (const r of ratings as Array<Record<string, unknown>>) {
    if (!r || typeof r.competency !== 'string' || !r.competency.trim()) return 'Each rating needs a competency';
    if (typeof r.rating !== 'number' || r.rating < 1 || r.rating > 5) return `Rating for ${r.competency} must be 1–5`;
  }
  return null;
};

const averageRating = (ratings: Array<{ rating: number }>): number =>
  Math.round((ratings.reduce((s, r) => s + r.rating, 0) / ratings.length) * 10) / 10;

const cleanList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && !!v.trim()).map((v) => v.trim()) : [];

// ────────────────────────────────────────────────────────────────────────────
// PERFORMANCE REVIEWS
// ────────────────────────────────────────────────────────────────────────────

const REVIEW_CONTENT_FIELDS = [
  'reviewCycle', 'reviewPeriod', 'reviewType', 'ratings', 'strengths',
  'areasForImprovement', 'achievements', 'goals', 'reviewerComments', 'dueDate',
] as const;
const OPEN_REVIEW_STATES = ['draft', 'pending', 'in_progress'] as const;

const populateReview = (query: any) =>
  query.populate('teamMember', MEMBER_SELECT).populate('reviewer', MEMBER_SELECT);

const normaliseReviewContent = (body: Record<string, any>): Record<string, any> | string => {
  const content = pickFields(body, REVIEW_CONTENT_FIELDS);
  if ('ratings' in content) {
    const err = validRatings(content.ratings);
    if (err) return err;
    content.ratings = (content.ratings as any[]).map((r) => ({
      competency: String(r.competency).trim(),
      rating: r.rating,
      comments: typeof r.comments === 'string' ? r.comments.trim() : undefined,
    }));
    content.overallRating = averageRating(content.ratings);
  }
  for (const key of ['strengths', 'areasForImprovement', 'achievements', 'goals']) {
    if (key in content) content[key] = cleanList(content[key]);
  }
  if ('reviewPeriod' in content) {
    const p = content.reviewPeriod ?? {};
    const startDate = new Date(p.startDate);
    const endDate = new Date(p.endDate);
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) return 'Review period needs a start and an end date';
    if (endDate < startDate) return 'Review period cannot end before it starts';
    content.reviewPeriod = { startDate, endDate };
  }
  if ('reviewType' in content && !['annual', 'quarterly', 'probation', 'project', 'custom'].includes(content.reviewType)) {
    return 'Unknown review type';
  }
  return content;
};

export const getReviews = async (req: Request, res: Response) => {
  try {
    const scope = await performanceScope(req.user);
    const extra: Record<string, unknown> = {};
    const teamMember = readQueryString(req.query.teamMember);
    if (teamMember) {
      if (!isObjectId(teamMember) || !canSeeMember(scope, teamMember)) return res.json([]);
      extra.teamMember = teamMember;
    }
    const status = readQueryString(req.query.status);
    if (status) extra.status = status;
    const reviewType = readQueryString(req.query.reviewType);
    if (reviewType) extra.reviewType = reviewType;

    const reviews = await populateReview(PerformanceReview.find(memberFilter(scope, extra, 'reviewer')))
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();
    res.json(reviews);
  } catch (error) {
    fail(res, error, 500, 'Could not load reviews');
  }
};

async function loadVisibleReview(req: Request) {
  if (!isObjectId(req.params.id)) return { status: 400 as const, message: 'Invalid review id' };
  const review = await PerformanceReview.findById(req.params.id).lean();
  if (!review) return { status: 404 as const, message: 'Review not found' };
  const scope = await performanceScope(req.user);
  const isReviewer = !!scope.self && String(review.reviewer) === String(scope.self);
  if (!isReviewer && !canSeeMember(scope, review.teamMember)) return { status: 404 as const, message: 'Review not found' };
  return { review, scope, isReviewer };
}

export const getReviewById = async (req: Request, res: Response) => {
  try {
    const found = await loadVisibleReview(req);
    if (!('review' in found)) return res.status(found.status).json({ message: found.message });
    const review = await populateReview(PerformanceReview.findById(req.params.id)).lean();
    res.json(review);
  } catch (error) {
    fail(res, error, 500, 'Could not load the review');
  }
};

export const createReview = async (req: Request, res: Response) => {
  try {
    const scope = await performanceScope(req.user);
    const subject = await activeMember(req.body?.teamMember);
    if (!subject) return res.status(400).json({ message: 'Choose an active team member to review' });
    if (!canManageMember(scope, subject._id)) {
      return res.status(403).json({ message: 'You can review only the people who report to you' });
    }
    const refusal = await refuseSelfDecision(req.user, { teamMemberId: subject._id });
    if (refusal) return res.status(403).json({ message: 'You cannot review yourself' });

    // The reviewer is the caller unless an organisation-wide reviewer assigns someone.
    let reviewerId = scope.self;
    if (scope.all && req.body?.reviewer) {
      const reviewer = await activeMember(req.body.reviewer);
      if (!reviewer) return res.status(400).json({ message: 'Choose an active team member as reviewer' });
      reviewerId = reviewer._id as mongoose.Types.ObjectId;
    }
    if (!reviewerId) return res.status(400).json({ message: 'Your account has no team member record to review as' });
    if (String(reviewerId) === String(subject._id)) {
      return res.status(400).json({ message: 'A team member cannot be their own reviewer' });
    }

    const content = normaliseReviewContent(req.body ?? {});
    if (typeof content === 'string') return res.status(400).json({ message: content });
    if (!content.ratings) return res.status(400).json({ message: 'At least one competency rating is required' });
    if (!content.reviewPeriod) return res.status(400).json({ message: 'Review period needs a start and an end date' });
    if (typeof content.reviewCycle !== 'string' || !content.reviewCycle.trim()) {
      return res.status(400).json({ message: 'Review cycle is required' });
    }
    if (typeof content.reviewerComments !== 'string' || !content.reviewerComments.trim()) {
      return res.status(400).json({ message: 'Reviewer comments are required' });
    }
    const dueDate = new Date(content.dueDate);
    if (Number.isNaN(dueDate.getTime())) return res.status(400).json({ message: 'Due date is required' });

    const submit = req.body?.submit === true;
    const review = await PerformanceReview.create({
      ...content,
      dueDate,
      teamMember: subject._id,
      reviewer: reviewerId,
      status: submit ? 'completed' : 'draft',
      completedAt: submit ? new Date() : undefined,
    });

    await recordHRAudit(req, {
      action: submit ? 'performance_review_completed' : 'performance_review_drafted',
      entityType: 'performance',
      entityId: review._id,
      changes: { teamMember: String(subject._id), reviewCycle: content.reviewCycle, status: review.status },
    });
    if (submit) {
      await notifyPeople({
        type: 'PERFORMANCE',
        title: 'Your performance review is ready',
        message: `Your ${content.reviewCycle} review has been completed. Open Performance to read and acknowledge it.`,
        teamMembers: [subject._id],
        exclude: [req.user?._id],
      });
    }
    await signalChange('review', review._id, subject._id);
    res.status(201).json(await populateReview(PerformanceReview.findById(review._id)).lean());
  } catch (error) {
    fail(res, error, 500, 'Could not create the review');
  }
};

export const updateReview = async (req: Request, res: Response) => {
  try {
    const found = await loadVisibleReview(req);
    if (!('review' in found)) return res.status(found.status).json({ message: found.message });
    const { review, scope, isReviewer } = found;
    if (!isReviewer && !(scope.all && canManageMember(scope, review.teamMember))) {
      return res.status(403).json({ message: 'Only the reviewer can edit this review' });
    }
    if (!OPEN_REVIEW_STATES.includes(review.status as any)) {
      return res.status(409).json({ message: 'A completed review can no longer be edited' });
    }

    const content = normaliseReviewContent(req.body ?? {});
    if (typeof content === 'string') return res.status(400).json({ message: content });
    if ('dueDate' in content) {
      const d = new Date(content.dueDate);
      if (Number.isNaN(d.getTime())) return res.status(400).json({ message: 'Invalid due date' });
      content.dueDate = d;
    }
    if (scope.all && req.body?.reviewer) {
      const reviewer = await activeMember(req.body.reviewer);
      if (!reviewer) return res.status(400).json({ message: 'Choose an active team member as reviewer' });
      if (String(reviewer._id) === String(review.teamMember)) {
        return res.status(400).json({ message: 'A team member cannot be their own reviewer' });
      }
      content.reviewer = reviewer._id;
    }

    const submit = req.body?.submit === true;
    if (submit) {
      const refusal = await refuseSelfDecision(req.user, { teamMemberId: review.teamMember });
      if (refusal) return res.status(403).json({ message: 'You cannot complete your own review' });
    }

    const updated = await transition(
      PerformanceReview,
      review._id,
      OPEN_REVIEW_STATES,
      { $set: { ...content, ...(submit ? { status: 'completed', completedAt: new Date() } : {}) } },
    );
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);

    await recordHRAudit(req, {
      action: submit ? 'performance_review_completed' : 'performance_review_updated',
      entityType: 'performance',
      entityId: review._id,
      changes: { fields: Object.keys(content) },
    });
    if (submit) {
      await notifyPeople({
        type: 'PERFORMANCE',
        title: 'Your performance review is ready',
        message: 'Your performance review has been completed. Open Performance to read and acknowledge it.',
        teamMembers: [review.teamMember],
        exclude: [req.user?._id],
      });
    }
    await signalChange('review', review._id, review.teamMember);
    res.json(await populateReview(PerformanceReview.findById(review._id)).lean());
  } catch (error) {
    fail(res, error, 500, 'Could not update the review');
  }
};

/** The subject confirms they have read a completed review, optionally adding their comments. */
export const acknowledgeReview = async (req: Request, res: Response) => {
  try {
    const found = await loadVisibleReview(req);
    if (!('review' in found)) return res.status(found.status).json({ message: found.message });
    const { review, scope } = found;
    if (!scope.self || String(scope.self) !== String(review.teamMember)) {
      return res.status(403).json({ message: 'Only the reviewed team member can acknowledge this review' });
    }
    const comments = typeof req.body?.teamMemberComments === 'string' ? req.body.teamMemberComments.trim().slice(0, 4000) : '';
    const updated = await transition(PerformanceReview, review._id, 'completed', {
      $set: { status: 'acknowledged', acknowledgedAt: new Date(), ...(comments ? { teamMemberComments: comments } : {}) },
    });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);

    const reviewer = await TeamMember.findById(review.reviewer).select('userId').lean();
    await notifyPeople({
      type: 'PERFORMANCE',
      title: 'Review acknowledged',
      message: 'A performance review you completed has been acknowledged by the team member.',
      users: [reviewer?.userId],
      exclude: [req.user?._id],
    });
    await recordHRAudit(req, { action: 'performance_review_acknowledged', entityType: 'performance', entityId: review._id });
    await signalChange('review', review._id, review.teamMember, [reviewer?.userId]);
    res.json(await populateReview(PerformanceReview.findById(review._id)).lean());
  } catch (error) {
    fail(res, error, 500, 'Could not acknowledge the review');
  }
};

export const deleteReview = async (req: Request, res: Response) => {
  try {
    const found = await loadVisibleReview(req);
    if (!('review' in found)) return res.status(found.status).json({ message: found.message });
    const { review, scope, isReviewer } = found;
    const open = OPEN_REVIEW_STATES.includes(review.status as any);
    if (!(scope.all || (isReviewer && open))) {
      return res.status(403).json({ message: 'Only a draft review can be withdrawn by its reviewer' });
    }
    await PerformanceReview.deleteOne({ _id: review._id });
    await recordHRAudit(req, { action: 'performance_review_deleted', entityType: 'performance', entityId: review._id });
    await signalChange('review', review._id, review.teamMember);
    res.json({ message: 'Review deleted successfully' });
  } catch (error) {
    fail(res, error, 500, 'Could not delete the review');
  }
};

// ────────────────────────────────────────────────────────────────────────────
// GOALS
// ────────────────────────────────────────────────────────────────────────────

const GOAL_FIELDS = [
  'title', 'description', 'type', 'category', 'priority', 'status', 'progress',
  'targetValue', 'currentValue', 'unit', 'startDate', 'dueDate', 'keyResults', 'milestones', 'notes',
] as const;

const populateGoal = (query: any) =>
  query.populate('teamMember', MEMBER_SELECT).populate('assignedBy', MEMBER_SELECT);

export const getGoals = async (req: Request, res: Response) => {
  try {
    const scope = await performanceScope(req.user);
    const extra: Record<string, unknown> = {};
    const teamMember = readQueryString(req.query.teamMember);
    if (teamMember) {
      if (!isObjectId(teamMember) || !canSeeMember(scope, teamMember)) return res.json([]);
      extra.teamMember = teamMember;
    }
    const status = readQueryString(req.query.status);
    if (status) extra.status = status;
    const type = readQueryString(req.query.type);
    if (type) extra.type = type;
    const goals = await populateGoal(Goal.find(memberFilter(scope, extra))).sort({ dueDate: 1 }).limit(500).lean();
    res.json(goals);
  } catch (error) {
    fail(res, error, 500, 'Could not load goals');
  }
};

async function loadVisibleGoal(req: Request) {
  if (!isObjectId(req.params.id)) return { status: 400 as const, message: 'Invalid goal id' };
  const goal = await Goal.findById(req.params.id).lean();
  if (!goal) return { status: 404 as const, message: 'Goal not found' };
  const scope = await performanceScope(req.user);
  if (!canSeeMember(scope, goal.teamMember)) return { status: 404 as const, message: 'Goal not found' };
  return { goal, scope };
}

export const getGoalById = async (req: Request, res: Response) => {
  try {
    const found = await loadVisibleGoal(req);
    if (!('goal' in found)) return res.status(found.status).json({ message: found.message });
    res.json(await populateGoal(Goal.findById(req.params.id)).lean());
  } catch (error) {
    fail(res, error, 500, 'Could not load the goal');
  }
};

export const createGoal = async (req: Request, res: Response) => {
  try {
    const scope = await performanceScope(req.user);
    const subjectId = req.body?.teamMember || scope.self;
    const subject = await activeMember(String(subjectId ?? ''));
    if (!subject) return res.status(400).json({ message: 'Choose an active team member for this goal' });
    const isOwn = !!scope.self && String(scope.self) === String(subject._id);
    if (!isOwn && !canManageMember(scope, subject._id)) {
      return res.status(403).json({ message: 'You can set goals only for yourself and the people who report to you' });
    }
    const data = pickFields(req.body, GOAL_FIELDS);
    const goal = await Goal.create({ ...data, teamMember: subject._id, assignedBy: scope.self ?? undefined });
    await signalChange('goal', goal._id, subject._id);
    res.status(201).json(await populateGoal(Goal.findById(goal._id)).lean());
  } catch (error) {
    fail(res, error, error instanceof mongoose.Error.ValidationError ? 400 : 500, 'Could not create the goal');
  }
};

export const updateGoal = async (req: Request, res: Response) => {
  try {
    const found = await loadVisibleGoal(req);
    if (!('goal' in found)) return res.status(found.status).json({ message: found.message });
    const data = pickFields(req.body, GOAL_FIELDS);
    if (data.status === 'completed') data.completedAt = new Date();
    const goal = await Goal.findByIdAndUpdate(found.goal._id, { $set: data }, { new: true, runValidators: true });
    if (!goal) return res.status(404).json({ message: 'Goal not found' });
    await signalChange('goal', goal._id, goal.teamMember);
    res.json(await populateGoal(Goal.findById(goal._id)).lean());
  } catch (error) {
    fail(res, error, error instanceof mongoose.Error.ValidationError ? 400 : 500, 'Could not update the goal');
  }
};

export const deleteGoal = async (req: Request, res: Response) => {
  try {
    const found = await loadVisibleGoal(req);
    if (!('goal' in found)) return res.status(found.status).json({ message: found.message });
    const { goal, scope } = found;
    const setByCaller = !!scope.self && String(goal.assignedBy) === String(scope.self);
    if (!(scope.all || setByCaller || canManageMember(scope, goal.teamMember))) {
      return res.status(403).json({ message: 'Only whoever set this goal can delete it' });
    }
    await Goal.deleteOne({ _id: goal._id });
    await signalChange('goal', goal._id, goal.teamMember);
    res.json({ message: 'Goal deleted successfully' });
  } catch (error) {
    fail(res, error, 500, 'Could not delete the goal');
  }
};

// ────────────────────────────────────────────────────────────────────────────
// 360° PERFORMANCE FEEDBACK
// ────────────────────────────────────────────────────────────────────────────

const FEEDBACK_FIELDS = [
  'teamMember', 'feedbackType', 'linkedReview', 'ratings', 'strengths', 'improvements', 'generalComments', 'isAnonymous',
] as const;
const FEEDBACK_EDIT_FIELDS = ['ratings', 'strengths', 'improvements', 'generalComments', 'isAnonymous'] as const;
const FEEDBACK_TYPES = ['self', 'manager', 'peer', 'subordinate', 'customer'];

const populateFeedback = (query: any) =>
  query.populate('teamMember', MEMBER_SELECT).populate('provider', USER_SELECT);

/** The provider of anonymous feedback is shown only to themselves and to organisation-wide viewers. */
function maskFeedback(f: any, req: Request) {
  const callerId = String(req.user?._id ?? '');
  const providerId = String(f.provider?._id ?? f.provider ?? '');
  const out = { ...f, isOwn: providerId === callerId };
  if (f.isAnonymous && providerId !== callerId && !canViewOrgPerformance(req.user)) out.provider = null;
  return out;
}

export const getFeedback = async (req: Request, res: Response) => {
  try {
    const scope = await performanceScope(req.user);
    const extra: Record<string, unknown> = {};
    const teamMember = readQueryString(req.query.teamMember);
    if (teamMember && isObjectId(teamMember)) extra.teamMember = teamMember;
    const feedbackType = readQueryString(req.query.feedbackType);
    if (feedbackType) extra.feedbackType = feedbackType;
    const linkedReview = readQueryString(req.query.linkedReview);
    if (linkedReview && isObjectId(linkedReview)) extra.linkedReview = linkedReview;
    const status = readQueryString(req.query.status);
    if (status) extra.status = status;

    const ids = visibleMemberIds(scope);
    const filter: Record<string, unknown> = ids
      ? { ...extra, $or: [{ teamMember: { $in: ids } }, { provider: req.user?._id }] }
      : extra;

    const feedback = await populateFeedback(PerformanceFeedback.find(filter)).sort({ createdAt: -1 }).limit(500).lean();
    res.json(feedback.map((f: any) => maskFeedback(f, req)));
  } catch (error) {
    fail(res, error, 500, 'Could not load feedback');
  }
};

export const getFeedbackById = async (req: Request, res: Response) => {
  try {
    if (!isObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid feedback id' });
    const feedback = await populateFeedback(PerformanceFeedback.findById(req.params.id)).lean();
    if (!feedback) return res.status(404).json({ message: 'Feedback not found' });

    const scope = await performanceScope(req.user);
    const isProvider = String(feedback.provider?._id ?? feedback.provider ?? '') === String(req.user?._id ?? '');
    if (!isProvider && !canSeeMember(scope, feedback.teamMember?._id ?? feedback.teamMember)) {
      return res.status(404).json({ message: 'Feedback not found' });
    }
    res.json(maskFeedback(feedback, req));
  } catch (error) {
    fail(res, error, 500, 'Could not load the feedback');
  }
};

export const createFeedback = async (req: Request, res: Response) => {
  try {
    const data = pickFields(req.body, FEEDBACK_FIELDS);
    const subject = await activeMember(data.teamMember);
    if (!subject) return res.status(400).json({ message: 'Choose an active team member to give feedback to' });
    if (!FEEDBACK_TYPES.includes(data.feedbackType)) return res.status(400).json({ message: 'Feedback type is required' });
    if (typeof data.generalComments !== 'string' || !data.generalComments.trim()) {
      return res.status(400).json({ message: 'General comments are required' });
    }
    const ratingsError = validRatings(data.ratings);
    if (ratingsError) return res.status(400).json({ message: ratingsError });

    const isAboutSelf = !!subject.userId && String(subject.userId) === String(req.user?._id);
    if (data.feedbackType === 'self' && !isAboutSelf) {
      return res.status(400).json({ message: 'Self feedback can only be about yourself' });
    }
    if (data.feedbackType !== 'self' && isAboutSelf) {
      return res.status(400).json({ message: 'Feedback about yourself is self feedback' });
    }
    if (data.linkedReview && !isObjectId(data.linkedReview)) delete data.linkedReview;

    const feedback = await PerformanceFeedback.create({
      ...data,
      teamMember: subject._id,
      generalComments: data.generalComments.trim(),
      strengths: cleanList(data.strengths),
      improvements: cleanList(data.improvements),
      isAnonymous: data.isAnonymous === true,
      provider: req.user?._id,
      status: 'submitted',
      submittedAt: new Date(),
    });

    if (!isAboutSelf) {
      await notifyPeople({
        type: 'PERFORMANCE',
        title: 'New 360° feedback',
        message: 'You have received new 360° feedback. Open Performance to read it.',
        teamMembers: [subject._id],
        exclude: [req.user?._id],
      });
    }
    await signalChange('feedback', feedback._id, subject._id, [req.user?._id]);
    const created = await populateFeedback(PerformanceFeedback.findById(feedback._id)).lean();
    res.status(201).json(maskFeedback(created, req));
  } catch (error) {
    fail(res, error, error instanceof mongoose.Error.ValidationError ? 400 : 500, 'Could not submit feedback');
  }
};

export const updateFeedback = async (req: Request, res: Response) => {
  try {
    if (!isObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid feedback id' });
    const existing = await PerformanceFeedback.findById(req.params.id).lean();
    if (!existing) return res.status(404).json({ message: 'Feedback not found' });
    const isProvider = String(existing.provider) === String(req.user?._id ?? '');
    if (!isProvider && !isRoot(req.user as any)) {
      return res.status(403).json({ message: 'Only the feedback provider can update their feedback' });
    }
    const data = pickFields(req.body, FEEDBACK_EDIT_FIELDS);
    if ('ratings' in data) {
      const err = validRatings(data.ratings);
      if (err) return res.status(400).json({ message: err });
    }
    if ('strengths' in data) data.strengths = cleanList(data.strengths);
    if ('improvements' in data) data.improvements = cleanList(data.improvements);
    if ('isAnonymous' in data) data.isAnonymous = data.isAnonymous === true;
    if ('generalComments' in data && (typeof data.generalComments !== 'string' || !data.generalComments.trim())) {
      return res.status(400).json({ message: 'General comments are required' });
    }

    await PerformanceFeedback.updateOne({ _id: existing._id }, { $set: data }, { runValidators: true });
    await signalChange('feedback', existing._id, existing.teamMember, [existing.provider]);
    const feedback = await populateFeedback(PerformanceFeedback.findById(existing._id)).lean();
    res.json(maskFeedback(feedback, req));
  } catch (error) {
    fail(res, error, 500, 'Could not update the feedback');
  }
};

export const deleteFeedback = async (req: Request, res: Response) => {
  try {
    if (!isObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid feedback id' });
    const existing = await PerformanceFeedback.findById(req.params.id).lean();
    if (!existing) return res.status(404).json({ message: 'Feedback not found' });
    const isProvider = String(existing.provider) === String(req.user?._id ?? '');
    if (!isProvider && !isRoot(req.user as any)) {
      return res.status(403).json({ message: 'Only the feedback provider can delete their feedback' });
    }
    await PerformanceFeedback.deleteOne({ _id: existing._id });
    await signalChange('feedback', existing._id, existing.teamMember, [existing.provider]);
    res.json({ message: 'Feedback deleted successfully' });
  } catch (error) {
    fail(res, error, 500, 'Could not delete the feedback');
  }
};

// ────────────────────────────────────────────────────────────────────────────
// PERFORMANCE IMPROVEMENT PLANS
// ────────────────────────────────────────────────────────────────────────────

const PIP_FIELDS = ['title', 'reason', 'startDate', 'endDate', 'reviewDate', 'areasOfConcern', 'goals', 'supportProvided'] as const;
const PIP_EDIT_FIELDS = ['title', 'reason', 'endDate', 'reviewDate', 'areasOfConcern', 'goals', 'supportProvided'] as const;
const PIP_CLOSE_RESULTS: Record<string, 'successful' | 'unsuccessful' | undefined> = {
  completed: 'successful',
  failed: 'unsuccessful',
  cancelled: undefined,
};

const populatePIP = (query: any) =>
  query
    .populate('teamMember', MEMBER_SELECT)
    .populate('manager', MEMBER_SELECT)
    .populate('checkIns.conductedBy', MEMBER_SELECT);

export const getPIPs = async (req: Request, res: Response) => {
  try {
    const scope = await performanceScope(req.user);
    const extra: Record<string, unknown> = {};
    const teamMember = readQueryString(req.query.teamMember);
    if (teamMember) {
      if (!isObjectId(teamMember) || !canSeeMember(scope, teamMember)) return res.json([]);
      extra.teamMember = teamMember;
    }
    const status = readQueryString(req.query.status);
    if (status) extra.status = status;
    const pips = await populatePIP(PerformanceImprovement.find(memberFilter(scope, extra, 'manager')))
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();
    res.json(pips);
  } catch (error) {
    fail(res, error, 500, 'Could not load improvement plans');
  }
};

async function loadVisiblePIP(req: Request) {
  if (!isObjectId(req.params.id)) return { status: 400 as const, message: 'Invalid plan id' };
  const pip = await PerformanceImprovement.findById(req.params.id).lean();
  if (!pip) return { status: 404 as const, message: 'Plan not found' };
  const scope = await performanceScope(req.user);
  const isManager = !!scope.self && String(pip.manager) === String(scope.self);
  if (!isManager && !canSeeMember(scope, pip.teamMember)) return { status: 404 as const, message: 'Plan not found' };
  const mayAct = (isManager || canManageMember(scope, pip.teamMember)) && String(scope.self) !== String(pip.teamMember);
  return { pip, scope, mayAct };
}

export const getPIPById = async (req: Request, res: Response) => {
  try {
    const found = await loadVisiblePIP(req);
    if (!('pip' in found)) return res.status(found.status).json({ message: found.message });
    res.json(await populatePIP(PerformanceImprovement.findById(req.params.id)).lean());
  } catch (error) {
    fail(res, error, 500, 'Could not load the plan');
  }
};

export const createPIP = async (req: Request, res: Response) => {
  try {
    const scope = await performanceScope(req.user);
    const subject = await activeMember(req.body?.teamMember);
    if (!subject) return res.status(400).json({ message: 'Choose an active team member for this plan' });
    if (!canManageMember(scope, subject._id)) {
      return res.status(403).json({ message: 'You can open a plan only for the people who report to you' });
    }
    const refusal = await refuseSelfDecision(req.user, { teamMemberId: subject._id });
    if (refusal) return res.status(403).json({ message: 'You cannot open a plan for yourself' });

    let managerId = scope.self;
    if (scope.all && req.body?.manager) {
      const manager = await activeMember(req.body.manager);
      if (!manager) return res.status(400).json({ message: 'Choose an active team member as manager' });
      managerId = manager._id as mongoose.Types.ObjectId;
    }
    if (!managerId) return res.status(400).json({ message: 'Your account has no team member record to manage the plan as' });
    if (String(managerId) === String(subject._id)) {
      return res.status(400).json({ message: 'A team member cannot manage their own plan' });
    }

    const data = pickFields(req.body, PIP_FIELDS);
    const startDate = new Date(data.startDate);
    const endDate = new Date(data.endDate);
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
      return res.status(400).json({ message: 'The plan needs a start and an end date' });
    }
    if (endDate <= startDate) return res.status(400).json({ message: 'The plan must end after it starts' });

    const open = await PerformanceImprovement.exists({ teamMember: subject._id, status: 'active' });
    if (open) return res.status(409).json({ message: 'This team member already has an active improvement plan' });

    const pip = await PerformanceImprovement.create({
      ...data,
      startDate,
      endDate,
      supportProvided: cleanList(data.supportProvided),
      teamMember: subject._id,
      manager: managerId,
      status: 'active',
      checkIns: [],
    });
    await recordHRAudit(req, {
      action: 'pip_opened',
      entityType: 'performance',
      entityId: pip._id,
      changes: { teamMember: String(subject._id) },
    });
    await notifyPeople({
      type: 'PERFORMANCE',
      title: 'Performance improvement plan opened',
      message: `An improvement plan "${pip.title}" has been opened for you. Open Performance to see its goals and dates.`,
      teamMembers: [subject._id],
      exclude: [req.user?._id],
    });
    await signalChange('pip', pip._id, subject._id);
    res.status(201).json(await populatePIP(PerformanceImprovement.findById(pip._id)).lean());
  } catch (error) {
    fail(res, error, error instanceof mongoose.Error.ValidationError ? 400 : 500, 'Could not create the plan');
  }
};

export const updatePIP = async (req: Request, res: Response) => {
  try {
    const found = await loadVisiblePIP(req);
    if (!('pip' in found)) return res.status(found.status).json({ message: found.message });
    if (!found.mayAct) return res.status(403).json({ message: 'Only the plan manager can change this plan' });
    const data = pickFields(req.body, PIP_EDIT_FIELDS);
    if ('supportProvided' in data) data.supportProvided = cleanList(data.supportProvided);
    const updated = await transition(PerformanceImprovement, found.pip._id, 'active', { $set: data });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);
    await recordHRAudit(req, { action: 'pip_updated', entityType: 'performance', entityId: found.pip._id, changes: { fields: Object.keys(data) } });
    await signalChange('pip', found.pip._id, found.pip.teamMember);
    res.json(await populatePIP(PerformanceImprovement.findById(found.pip._id)).lean());
  } catch (error) {
    fail(res, error, error instanceof mongoose.Error.ValidationError ? 400 : 500, 'Could not update the plan');
  }
};

export const addPIPCheckIn = async (req: Request, res: Response) => {
  try {
    const found = await loadVisiblePIP(req);
    if (!('pip' in found)) return res.status(found.status).json({ message: found.message });
    if (!found.mayAct || !found.scope.self) return res.status(403).json({ message: 'Only the plan manager can record a check-in' });
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';
    const progress = typeof req.body?.progress === 'string' ? req.body.progress.trim() : '';
    if (!notes || !progress) return res.status(400).json({ message: 'Check-in notes and progress are required' });
    const updated = await transition(PerformanceImprovement, found.pip._id, 'active', {
      $push: { checkIns: { date: new Date(), notes, progress, conductedBy: found.scope.self } },
    });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);
    await signalChange('pip', found.pip._id, found.pip.teamMember);
    res.json(await populatePIP(PerformanceImprovement.findById(found.pip._id)).lean());
  } catch (error) {
    fail(res, error, 500, 'Could not record the check-in');
  }
};

/** Close an active plan: completed (successful), failed (unsuccessful) or cancelled. */
export const closePIP = async (req: Request, res: Response) => {
  try {
    const found = await loadVisiblePIP(req);
    if (!('pip' in found)) return res.status(found.status).json({ message: found.message });
    if (!found.mayAct) return res.status(403).json({ message: 'Only the plan manager can close this plan' });
    const status = String(req.body?.status ?? '');
    if (!(status in PIP_CLOSE_RESULTS)) return res.status(400).json({ message: 'Status must be completed, failed or cancelled' });
    const comments = typeof req.body?.comments === 'string' ? req.body.comments.trim() : '';
    if (comments.length < 5) return res.status(400).json({ message: 'Give the outcome in a few words' });
    const refusal = await refuseSelfDecision(req.user, { teamMemberId: found.pip.teamMember });
    if (refusal) return res.status(403).json({ message: refusal });

    const result = PIP_CLOSE_RESULTS[status];
    const nextSteps = typeof req.body?.nextSteps === 'string' ? req.body.nextSteps.trim() : undefined;
    const updated = await transition(PerformanceImprovement, found.pip._id, 'active', {
      $set: {
        status,
        outcome: comments,
        finalReview: { date: new Date(), result, comments, nextSteps },
      },
    });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);
    await recordHRAudit(req, { action: `pip_${status}`, entityType: 'performance', entityId: found.pip._id });
    await notifyPeople({
      type: 'PERFORMANCE',
      title: 'Improvement plan closed',
      message: `Your improvement plan has been closed as ${status}.`,
      teamMembers: [found.pip.teamMember],
      exclude: [req.user?._id],
    });
    await signalChange('pip', found.pip._id, found.pip.teamMember);
    res.json(await populatePIP(PerformanceImprovement.findById(found.pip._id)).lean());
  } catch (error) {
    fail(res, error, 500, 'Could not close the plan');
  }
};

export const deletePIP = async (req: Request, res: Response) => {
  try {
    const found = await loadVisiblePIP(req);
    if (!('pip' in found)) return res.status(found.status).json({ message: found.message });
    if (!found.scope.all) return res.status(403).json({ message: 'Close the plan instead of deleting it' });
    await PerformanceImprovement.deleteOne({ _id: found.pip._id });
    await recordHRAudit(req, { action: 'pip_deleted', entityType: 'performance', entityId: found.pip._id });
    await signalChange('pip', found.pip._id, found.pip.teamMember);
    res.json({ message: 'PIP deleted successfully' });
  } catch (error) {
    fail(res, error, 500, 'Could not delete the plan');
  }
};

// ────────────────────────────────────────────────────────────────────────────
// USER SCORECARD
// ────────────────────────────────────────────────────────────────────────────

export interface RangeScores {
  consistencyScore: number;
  punctualityScore: number;
  qualityScore: number;
  regularityScore: number;
  totalTasks: number;
  totalCompleted: number;
  feedbackCount: number;
}

async function scoresForWindow(
  userId: mongoose.Types.ObjectId,
  teamMemberId: mongoose.Types.ObjectId | null,
  window: ScoreWindow,
  hireDate?: Date | null,
): Promise<RangeScores> {
  const evidence = await taskEvidence(userId, window);
  // Consistency: work due in the period that was not done by its deadline.
  const consistencyScore = scoreFromFailures(evidence.missed.length, evidence.completed.length + evidence.missed.length);
  // Punctuality: delivered after the deadline. Work with no deadline is never late.
  const punctualityScore = scoreFromFailures(evidence.late.length, evidence.completedWithDeadline.length);
  // Quality: the reviewer's completion rating only — never the assignee's own.
  const ratings = await reviewerRatings(userId, evidence.completed);
  const qualityScore = scoreFromRatings(ratings);

  let regularityScore = scoreFromAttendance(0, 0);
  if (teamMemberId) {
    const att = await attendanceEvidence(teamMemberId, window, hireDate);
    regularityScore = scoreFromAttendance(att.present, att.expected);
  }

  return {
    consistencyScore,
    punctualityScore,
    qualityScore,
    regularityScore,
    totalTasks: evidence.inPlay.length,
    totalCompleted: evidence.completed.length,
    feedbackCount: ratings.length,
  };
}

/**
 * Scores for an instant range. Kept for callers outside this module (the teams
 * overview); the range is widened to whole days in the organisation's zone.
 */
export async function computeScoreForRange(
  userId: mongoose.Types.ObjectId,
  teamMemberId: mongoose.Types.ObjectId | null,
  start: Date,
  end: Date,
): Promise<RangeScores> {
  const window = await windowForRange(start, end);
  const hireDate = teamMemberId
    ? ((await TeamMember.findById(teamMemberId).select('hireDate').lean())?.hireDate ?? null)
    : null;
  return scoresForWindow(userId, teamMemberId, window, hireDate);
}

const periodWindow = (period: 'monthly' | 'yearly', year: number, month: number) =>
  period === 'monthly' ? monthWindow(year, month) : yearWindow(year);

async function readPeriod(req: Request) {
  const now = await currentYearMonth();
  const period: 'monthly' | 'yearly' = req.query.period === 'yearly' ? 'yearly' : 'monthly';
  const rawYear = parseInt(req.query.year as string, 10);
  const rawMonth = parseInt(req.query.month as string, 10);
  const year = Number.isFinite(rawYear) && rawYear >= 2000 && rawYear <= 2200 ? rawYear : now.year;
  const month = Number.isFinite(rawMonth) && rawMonth >= 1 && rawMonth <= 12 ? rawMonth : now.month;
  return { period, year, month };
}

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const getUserScorecard = async (req: Request, res: Response) => {
  try {
    const targetUserId = req.params.userId;
    if (!isObjectId(targetUserId)) return res.status(400).json({ message: 'Invalid user id' });
    const isSelf = String(req.user?._id ?? '') === targetUserId;
    if (!isSelf && !canViewOrgPerformance(req.user)) {
      return res.status(403).json({ message: 'You can see only your own scorecard' });
    }

    const { period, year, month } = await readPeriod(req);
    const userId = new mongoose.Types.ObjectId(targetUserId);
    const teamMember = await TeamMember.findOne({ userId }).select('_id hireDate').lean();
    const teamMemberId = (teamMember?._id as mongoose.Types.ObjectId) ?? null;
    const hireDate = teamMember?.hireDate ?? null;

    const current = await scoresForWindow(userId, teamMemberId, await periodWindow(period, year, month), hireDate);

    const prev = period === 'monthly'
      ? { year: month === 1 ? year - 1 : year, month: month === 1 ? 12 : month - 1 }
      : { year: year - 1, month };
    const previous = await scoresForWindow(userId, teamMemberId, await periodWindow(period, prev.year, prev.month), hireDate);
    const improvementRate = current.consistencyScore - previous.consistencyScore;

    // Last 12 months, oldest first.
    const monthlyBreakdown = [];
    for (let i = 11; i >= 0; i -= 1) {
      const index = year * 12 + (month - 1) - i;
      const y = Math.floor(index / 12);
      const m = (index % 12) + 1;
      const scores = await scoresForWindow(userId, teamMemberId, await monthWindow(y, m), hireDate);
      monthlyBreakdown.push({ month: MONTH_LABELS[m - 1], year: y, ...scores });
    }

    res.json({
      userId: targetUserId,
      period,
      year,
      month: period === 'monthly' ? month : undefined,
      current: { ...current, improvementRate },
      previous,
      monthlyBreakdown,
    });
  } catch (error) {
    fail(res, error, 500, 'Could not build the scorecard');
  }
};

export const getAllUsersScorecard = async (req: Request, res: Response) => {
  try {
    if (!canViewOrgPerformance(req.user)) return res.status(403).json({ message: 'Access denied' });
    const { period, year, month } = await readPeriod(req);
    const window = await periodWindow(period, year, month);

    // Everyone with work in play this period — created, due or completed in it.
    const userIds: mongoose.Types.ObjectId[] = await Task.distinct('assignedTo', {
      createdAt: { $lte: window.end },
      $or: [
        { createdAt: { $gte: window.start, $lte: window.end } },
        { completedAt: { $gte: window.start, $lte: window.end } },
        { dueDate: { $gte: window.dayFrom, $lt: window.dayToExclusive } },
      ],
    });
    const rootIds = (await User.find({ role: 'root' }).select('_id').lean()).map((u) => String(u._id));
    const members = await TeamMember.find({ userId: { $in: userIds }, status: 'active' })
      .select('_id userId firstName lastName email hireDate')
      .lean();

    const results = await Promise.all(
      members
        .filter((m) => m.userId && !rootIds.includes(String(m.userId)))
        .map(async (m) => {
          const scores = await scoresForWindow(m.userId as mongoose.Types.ObjectId, m._id as mongoose.Types.ObjectId, window, m.hireDate);
          return { userId: m.userId, teamMemberId: m._id, name: `${m.firstName} ${m.lastName}`, email: m.email, ...scores };
        }),
    );
    results.sort((a, b) => a.name.localeCompare(b.name));
    res.json({ period, year, month: period === 'monthly' ? month : undefined, users: results });
  } catch (error) {
    fail(res, error, 500, 'Could not build the team overview');
  }
};

// ────────────────────────────────────────────────────────────────────────────
// ANALYTICS
// ────────────────────────────────────────────────────────────────────────────

export const getPerformanceStats = async (req: Request, res: Response) => {
  try {
    const scope = await performanceScope(req.user);
    let match: Record<string, unknown>;
    const requested = readQueryString(req.query.teamMember);
    if (requested && isObjectId(requested) && canSeeMember(scope, requested)) {
      match = { teamMember: new mongoose.Types.ObjectId(requested) };
    } else if (scope.all) {
      match = {};
    } else {
      // Counts describe the caller's own records unless they are org-wide.
      match = scope.self ? { teamMember: scope.self } : { teamMember: null };
    }

    const [reviews, goals, activeGoals, feedback, pips, activePIPs, goalStats, reviewStats, feedbackStats] = await Promise.all([
      PerformanceReview.countDocuments(match),
      Goal.countDocuments(match),
      Goal.countDocuments({ ...match, status: { $in: ['not_started', 'in_progress', 'at_risk'] } }),
      PerformanceFeedback.countDocuments(match),
      PerformanceImprovement.countDocuments(match),
      PerformanceImprovement.countDocuments({ ...match, status: 'active' }),
      Goal.aggregate([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      PerformanceReview.aggregate([
        { $match: match },
        { $group: { _id: '$status', count: { $sum: 1 }, avgRating: { $avg: '$overallRating' } } },
      ]),
      PerformanceFeedback.aggregate([
        { $match: match },
        { $unwind: '$ratings' },
        { $group: { _id: '$feedbackType', count: { $sum: 1 }, avgRating: { $avg: '$ratings.rating' } } },
      ]),
    ]);

    res.json({
      scope: scope.all && !requested ? 'organization' : 'member',
      totalReviews: reviews,
      totalGoals: goals,
      activeGoals,
      totalFeedback: feedback,
      totalPIPs: pips,
      activePIPs,
      goalsByStatus: goalStats,
      reviewsByStatus: reviewStats,
      feedbackByType: feedbackStats,
    });
  } catch (error) {
    fail(res, error, 500, 'Could not load performance statistics');
  }
};
