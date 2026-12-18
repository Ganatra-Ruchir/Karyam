import { Router } from 'express';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';
import {
  getAnalytics,
  getChart,
  getExpiringDocuments,
  getHeadcount
} from '../controllers/orgController';
import {
  createCenter,
  deleteCenter,
  getOrganizationStructure,
  updateCenter,
} from '../controllers/centerController';
import { validateObjectId } from '../middleware/validation.middleware';

const router = Router();

router.use(protect);

// Read-only organisation insights
router.get('/headcount', requirePermission('view_team_members'), getHeadcount);
router.get('/analytics', requirePermission('view_team_members'), getAnalytics);
router.get('/chart', requirePermission('view_team_members'), getChart);
router.get('/documents/expiring', requirePermission('view_team_members'), getExpiringDocuments);

// The organisation's real shape: projects, the centres they run, and the
// sub-units at each. Managed here rather than in the Projects section, which is
// what the requirement asks for — a project's delivery work and the places it
// operates from are edited in one place each, not both.
router.get('/structure', requirePermission('view_centers'), getOrganizationStructure);
router.post('/centers', requirePermission('manage_centers'), createCenter);
router.patch('/centers/:id', validateObjectId(), requirePermission('manage_centers'), updateCenter);
router.delete('/centers/:id', validateObjectId(), requirePermission('manage_centers'), deleteCenter);

export default router;
