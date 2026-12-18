import { Router } from 'express';
import { getUtilizationTrends, getForecast, getPerformanceAnalysis, getDashboardOverview, triggerSnapshot, getWorkSummary } from '../controllers/analyticsController';
import { authenticateToken } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';
import { createRateLimiter } from '../middleware/rateLimit.middleware';

// A snapshot runs every org-wide aggregate and writes a row; a few per user per
// ten minutes is plenty for the "Snap" button.
const snapshotLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 3,
  keyBy: 'user',
  message: 'A snapshot was just recorded. Please wait a few minutes before taking another.',
});

const router = Router();

router.use(authenticateToken);

// Your own work summary needs no permission — it is your own figures. Asking
// for the organisation, or for another person, is authorised inside the handler.
router.get('/work-summary', getWorkSummary);

router.get('/utilization', requirePermission('view_analytics'), getUtilizationTrends);
router.get('/forecast', requirePermission('view_analytics'), getForecast);
router.get('/performance', requirePermission('view_analytics'), getPerformanceAnalysis);
router.get('/dashboard-overview', requirePermission('view_analytics'), getDashboardOverview);
// Recording a snapshot writes data, so reading analytics is not enough.
router.post('/snapshot', requirePermission('generate_reports'), snapshotLimiter, triggerSnapshot);

export default router;
