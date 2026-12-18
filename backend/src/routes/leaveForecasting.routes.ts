import express from 'express';
import { authenticate } from '../middleware/auth.middleware';
import * as leaveForecastingController from '../controllers/leaveForecastingController';

const router = express.Router();

router.get('/conflicts', authenticate, leaveForecastingController.detectLeaveConflicts);
router.get('/density', authenticate, leaveForecastingController.getDepartmentLeaveDensity);
router.get('/predict/:teamMemberId', authenticate, leaveForecastingController.predictLeavePatterns);
router.get('/team-calendar', authenticate, leaveForecastingController.getTeamLeaveCalendar);

export default router;
