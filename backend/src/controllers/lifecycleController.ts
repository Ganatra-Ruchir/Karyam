import { Request, Response } from 'express';
import Probation from '../models/Probation';
import Promotion from '../models/Promotion';
import Transfer from '../models/Transfer';
import Separation from '../models/Separation';
import ExitInterview from '../models/ExitInterview';
import TeamMember from '../models/TeamMember';
import type { PermissionName } from '../constants/permissions';
import { DECIDER_SELECT, fail, holdsAny, isId, ok, ownTeamMemberId, withoutSalary } from './lifecycleHelpers';

/**
 * GET /lifecycle/team-member/:teamMemberId — everything on one member's
 * employment lifecycle that the caller may see. Each record type is included
 * only for holders of its view permission, or when it is the caller's own
 * record (their own exit interview excepted: what HR noted stays with HR).
 */
export const getMemberLifecycle = async (req: Request, res: Response) => {
  try {
    const { teamMemberId } = req.params;
    if (!isId(teamMemberId)) return res.status(400).json({ message: 'Invalid team member id' });
    if (!(await TeamMember.exists({ _id: teamMemberId }))) return res.status(404).json({ message: 'Team member not found' });

    const own = (await ownTeamMemberId(req)) === teamMemberId;
    const may = (permissions: PermissionName[]) => own || holdsAny(req.user, permissions);
    const deciders = (q: any, paths: string[]) => paths.reduce((acc, p) => acc.populate(p, DECIDER_SELECT), q);

    const [probations, promotions, transfers, separations, exitInterviews] = await Promise.all([
      may(['view_probation', 'manage_probation'])
        ? deciders(Probation.find({ teamMember: teamMemberId }), ['reviewedBy']).sort({ startDate: -1 }).lean()
        : null,
      may(['view_promotions', 'create_promotion', 'approve_promotion'])
        ? deciders(Promotion.find({ teamMember: teamMemberId }), ['requestedBy', 'approvedBy']).sort({ createdAt: -1 }).lean()
        : null,
      may(['view_transfers', 'create_transfer', 'approve_transfer'])
        ? deciders(Transfer.find({ teamMember: teamMemberId }), ['requestedBy', 'approvedBy']).sort({ createdAt: -1 }).lean()
        : null,
      may(['view_separations', 'process_separation'])
        ? deciders(Separation.find({ teamMember: teamMemberId }), ['requestedBy', 'approvedBy', 'withdrawnBy', 'clearanceLog.by'])
          .sort({ submittedDate: -1 }).lean()
        : null,
      holdsAny(req.user, ['view_exit_interviews', 'conduct_exit_interview'])
        ? deciders(ExitInterview.find({ teamMember: teamMemberId }), ['conductedBy']).sort({ interviewDate: -1 }).lean()
        : null,
    ]);

    ok(res, {
      probations,
      promotions: promotions?.map((r: any) => withoutSalary(r, req, ['previousSalary', 'newSalary'])) ?? null,
      transfers: transfers?.map((r: any) => withoutSalary(r, req, ['salaryChange'])) ?? null,
      separations,
      exitInterviews,
    });
  } catch (error) {
    fail(res, error, 'lifecycle');
  }
};
