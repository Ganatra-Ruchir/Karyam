import { Router } from 'express';
import { getAllUserActivities, getActivityStats } from '../controllers/userActivityController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';

const router = Router();

router.use(protect);

router.get('/', requirePermission('view_user_activities'), getAllUserActivities);
router.get('/stats', requirePermission('view_user_activities'), getActivityStats);

export default router;
