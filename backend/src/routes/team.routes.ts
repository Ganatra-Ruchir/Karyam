// path: backend/src/routes/team.routes.ts
import { Router } from 'express';
import {
  getTeams,
  getTeamById,
  createTeam,
  updateTeam,
  deleteTeam,
  addTeamMembers,
  removeTeamMember,
  getTeamPerformance,
  getMyTeams,
  getTeamsLiveStatus,
} from '../controllers/teamController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';
import { validateObjectId } from '../middleware/validation.middleware';

const router = Router();

router.use(protect);

// Static path first — '/:id' would otherwise capture it.
// Not permission-gated: it answers "which teams am I in?", which every user is
// entitled to ask about themselves.
router.get('/mine', getMyTeams);

// Static path, before '/:id' for the same reason as '/mine'. Scoped in the
// controller the way the team reads are: without `view_teams` you see the
// teams you manage or belong to.
router.get('/live-status', getTeamsLiveStatus);

// Reads are scoped inside the controller: without `view_teams` you see the
// teams you manage or belong to, which is what makes the section useful to a
// team member at all.
router.get('/', getTeams);
router.get('/:id', validateObjectId(), getTeamById);

// A team's own manager may read its performance without `view_team_performance`;
// the controller enforces that, so the route stays open to authenticated users.
router.get('/:id/performance', validateObjectId(), getTeamPerformance);

router.post('/', requirePermission('manage_teams'), createTeam);
router.put('/:id', validateObjectId(), requirePermission('manage_teams'), updateTeam);
router.delete('/:id', validateObjectId(), requirePermission('manage_teams'), deleteTeam);

router.post('/:id/members', validateObjectId(), requirePermission('manage_teams'), addTeamMembers);
router.delete('/:id/members/:memberId', validateObjectId(), requirePermission('manage_teams'), removeTeamMember);

export default router;
