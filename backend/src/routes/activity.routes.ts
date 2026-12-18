import { Router } from 'express';
import { getBatchActivities, getActivities,
  getActivityStats, postBatchActivities } from '../controllers/activityController';
import { protect } from '../middleware/auth.middleware';
import { requireAnyPermission } from '../middleware/rbac.middleware';
import { createRateLimiter } from '../middleware/rateLimit.middleware';

const router = Router();

router.use(protect);

// The audit-log screen is gated on view_activity_logs; view_activities is the
// older name for the same read. Either opens it.
const canReadActivity = requireAnyPermission(['view_activity_logs', 'view_activities']);

// A browser flushes at most one small batch every second or so; anything far
// beyond that is not a page logging what its user did.
const clientLogLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 60,
  keyBy: 'user',
  message: 'Too many activity entries. Please slow down.',
});

router.post('/batch', clientLogLimiter, postBatchActivities);
router.get('/batch', canReadActivity, getBatchActivities);
// Declared before '/' so the shape of the file matches how Express matches:
// static paths first. Same permission as the listing it summarises.
router.get('/stats', canReadActivity, getActivityStats);
router.get('/', canReadActivity, getActivities);

export default router;
