import { Request, Response } from 'express';
import ExitInterview from '../models/ExitInterview';
import Separation from '../models/Separation';
import { refuseSelfDecision } from '../utils/authorization';
import { recordHRAudit } from '../utils/hrAudit';
import { readDay, signalLifecycleChange } from '../services/lifecycleService';
import { DECIDER_SELECT, MEMBER_SELECT, fail, isId, ok, text } from './lifecycleHelpers';

const RATING_FIELDS = ['workEnvironmentRating', 'managementRating', 'careerGrowthRating', 'workLifeBalanceRating'] as const;

const populate = (q: any) => q.populate('teamMember', MEMBER_SELECT).populate('conductedBy', DECIDER_SELECT);

export const getAllExitInterviews = async (req: Request, res: Response) => {
  try {
    const filter: Record<string, unknown> = {};
    if (isId(req.query.separation)) filter.separation = req.query.separation;
    if (isId(req.query.teamMember)) filter.teamMember = req.query.teamMember;
    const rows = await populate(ExitInterview.find(filter)).sort({ interviewDate: -1 }).limit(500).lean();
    ok(res, rows);
  } catch (error) {
    fail(res, error, 'exit interview');
  }
};

export const createExitInterview = async (req: Request, res: Response) => {
  try {
    if (!isId(req.body?.separation)) return res.status(400).json({ message: 'Choose the separation' });
    const separation = await Separation.findById(req.body.separation).select('teamMember status').lean();
    if (!separation) return res.status(404).json({ message: 'Separation not found' });
    if (!['approved', 'completed'].includes(separation.status)) {
      return res.status(409).json({ message: 'An exit interview is held for an approved separation' });
    }
    const refusal = await refuseSelfDecision(req.user, { teamMemberId: separation.teamMember });
    if (refusal) return res.status(403).json({ message: 'You cannot conduct your own exit interview' });

    const interviewDate = await readDay(req.body?.interviewDate);
    if (!interviewDate) return res.status(400).json({ message: 'Choose the interview date' });
    const reasonForLeaving = text(req.body?.reasonForLeaving, 2000);
    if (!reasonForLeaving) return res.status(400).json({ message: 'Record the reason for leaving' });
    const ratings: Record<string, number> = {};
    for (const f of RATING_FIELDS) {
      const n = Number(req.body?.[f]);
      if (!Number.isInteger(n) || n < 1 || n > 5) return res.status(400).json({ message: 'Every rating must be a whole number from 1 to 5' });
      ratings[f] = n;
    }
    if (typeof req.body?.wouldRecommend !== 'boolean') {
      return res.status(400).json({ message: 'Record whether they would recommend working here' });
    }

    const interview = await ExitInterview.create({
      teamMember: separation.teamMember,
      separation: separation._id,
      interviewDate,
      conductedBy: (req.user as any)?._id,
      reasonForLeaving,
      ...ratings,
      wouldRecommend: req.body.wouldRecommend,
      feedback: text(req.body?.feedback) || undefined,
      suggestions: text(req.body?.suggestions) || undefined,
    });
    await Separation.updateOne({ _id: separation._id }, { $set: { exitInterviewCompleted: true, exitInterviewScheduled: interviewDate } });
    await recordHRAudit(req, { action: 'exit_interview_recorded', entityType: 'exit_interview', entityId: interview._id });
    await signalLifecycleChange('exit_interview', interview._id, separation.teamMember);
    await signalLifecycleChange('separation', separation._id, separation.teamMember);
    ok(res, await populate(ExitInterview.findById(interview._id)).lean(), 201);
  } catch (error) {
    if ((error as { code?: number })?.code === 11000) {
      return res.status(409).json({ message: 'An exit interview is already recorded for this separation' });
    }
    fail(res, error, 'exit interview');
  }
};
