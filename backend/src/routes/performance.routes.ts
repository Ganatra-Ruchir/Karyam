// path: backend/src/routes/performance.routes.ts

import express from 'express';
import * as performanceController from '../controllers/performanceController';
import { authenticateToken } from '../middleware/auth.middleware';
import { requireAnyPermission, requirePermission } from '../middleware/rbac.middleware';
import { validateObjectId } from '../middleware/validation.middleware';

const router = express.Router();

router.use(authenticateToken);

// Reads are scoped in the controller (services/performanceAccess): everyone
// sees their own records, view_performance adds the people who report to the
// caller, view_team_performance the whole organisation.

// Performance Reviews
router.get('/reviews', performanceController.getReviews);
router.get('/reviews/:id', validateObjectId(), performanceController.getReviewById);
router.post('/reviews', requirePermission('create_performance'), performanceController.createReview);
router.put(
  '/reviews/:id',
  validateObjectId(),
  requireAnyPermission(['create_performance', 'update_performance']),
  performanceController.updateReview,
);
// The reviewed member confirms they have read it; checked in the controller.
router.post('/reviews/:id/acknowledge', validateObjectId(), performanceController.acknowledgeReview);
router.delete(
  '/reviews/:id',
  validateObjectId(),
  requireAnyPermission(['create_performance', 'delete_performance']),
  performanceController.deleteReview,
);

// Goals
router.get('/goals', performanceController.getGoals);
router.get('/goals/:id', validateObjectId(), performanceController.getGoalById);
router.post('/goals', requirePermission('create_goals'), performanceController.createGoal);
router.put('/goals/:id', validateObjectId(), requirePermission('update_goals'), performanceController.updateGoal);
router.delete('/goals/:id', validateObjectId(), requirePermission('delete_goals'), performanceController.deleteGoal);

// 360° Feedback — anyone may give it; who reads it is decided in the controller.
router.get('/feedback', performanceController.getFeedback);
router.get('/feedback/:id', validateObjectId(), performanceController.getFeedbackById);
router.post('/feedback', performanceController.createFeedback);
router.put('/feedback/:id', validateObjectId(), performanceController.updateFeedback);
router.delete('/feedback/:id', validateObjectId(), performanceController.deleteFeedback);

// Performance Improvement Plans
router.get('/pips', performanceController.getPIPs);
router.get('/pips/:id', validateObjectId(), performanceController.getPIPById);
router.post('/pips', requirePermission('create_performance'), performanceController.createPIP);
router.put('/pips/:id', validateObjectId(), requirePermission('update_performance'), performanceController.updatePIP);
router.post('/pips/:id/check-ins', validateObjectId(), requirePermission('update_performance'), performanceController.addPIPCheckIn);
router.post(
  '/pips/:id/close',
  validateObjectId(),
  requireAnyPermission(['update_performance', 'approve_performance']),
  performanceController.closePIP,
);
router.delete('/pips/:id', validateObjectId(), requirePermission('delete_performance'), performanceController.deletePIP);

// Analytics
router.get('/stats', performanceController.getPerformanceStats);

// Scorecard — your own, or anyone's with view_team_performance (checked in the controller).
router.get('/scorecard/all', performanceController.getAllUsersScorecard);
router.get('/scorecard/:userId', performanceController.getUserScorecard);

export default router;
