import { Router } from 'express';
import { 
  getPolicyAnalytics,
  getOverallAnalytics,
  getDepartmentAnalytics
} from '../controllers/policyAnalyticsController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';

const router = Router();

router.use(protect);

router.get('/overall', requirePermission('view_policy_acknowledgments'), getOverallAnalytics);
router.get('/department/:department', requirePermission('view_policy_acknowledgments'), getDepartmentAnalytics);
router.get('/:policyId', requirePermission('view_policy_acknowledgments'), getPolicyAnalytics);

export default router;
