import { Router } from 'express';
import {
  getMyTeamMember,
  getTeamMemberDirectory,
  getColleagues,
  updateMyTeamMember,
  getAllTeamMembers,
  getTeamMemberById,
  createTeamMember,
  updateTeamMember,
  deleteTeamMember,
  getTeamMemberTasks,
  getTeamMemberTaskStats,
  updateTeamMemberSkills,
  updateSocialProfiles,
  addDocument,
  removeDocument,
  getOrganizationAnalytics,
  linkTeamMemberAccount
} from '../controllers/teamMemberController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';

const router = Router();

router.use(protect);

// A name-only directory of colleagues, for the self-service flows that have to
// name one (leave handover, chiefly). No permission: the full listing below
// needs `view_team_members`, which no ordinary user holds, and asking for it
// there 403s and takes the calling page down with it.
router.get('/directory', getTeamMemberDirectory);
// Searchable and capped, for pickers that name a colleague (handover, donation
// recipient). Login only, like the directory.
router.get('/colleagues', getColleagues);

router.get('/me', getMyTeamMember);
router.put('/me', updateMyTeamMember);
// Static path — must precede '/:id' or it is captured as an team member id.
router.get('/organization-analytics', requirePermission('view_team_members'), getOrganizationAnalytics);
// Self-service listing: `?userId=<own id>` is how the personal profile page
// fetches its own record, so it is allowed without `view_team_members`. Asking
// for ANY OTHER user's record still needs the permission — the query parameter
// is not an authorisation bypass. The `typeof === 'string'` guard also stops an
// object like `?userId[$ne]=null` from being treated as a self-lookup.
// Exported so the guard can be unit-tested without standing up the router.
export const allowSelfListingOrPermission = (req: any, res: any, next: any) => {
  const { userId } = req.query ?? {};
  const selfId = req.user?._id;
  if (typeof userId === 'string' && selfId && userId === String(selfId)) {
    return next();
  }
  return requirePermission('view_team_members')(req, res, next);
};

router.get('/', allowSelfListingOrPermission, getAllTeamMembers);
router.get('/:id', requirePermission('view_team_members'), getTeamMemberById);
router.post('/', requirePermission('create_team_member'), createTeamMember);
router.put('/:id', requirePermission('update_team_member'), updateTeamMember);
// Also checks update_user inside: linking a login hands over the record's pay and documents.
router.put('/:id/link-account', requirePermission('update_team_member'), linkTeamMemberAccount);
router.delete('/:id', requirePermission('delete_team_member'), deleteTeamMember);
router.get('/:id/tasks', requirePermission('view_team_members'), getTeamMemberTasks);
router.get('/:id/tasks/stats', requirePermission('view_team_members'), getTeamMemberTaskStats);
router.put('/:id/skills', requirePermission('update_team_member'), updateTeamMemberSkills);
router.put('/:id/social-profiles', requirePermission('update_team_member'), updateSocialProfiles);
router.post('/:id/documents', requirePermission('update_team_member'), addDocument);
router.delete('/:id/documents/:docId', requirePermission('update_team_member'), removeDocument);

export default router;
