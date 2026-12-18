import express from 'express';
import { getAllExitInterviews, createExitInterview } from '../controllers/exitInterviewController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';

const router = express.Router();

router.use(protect);

router.get('/', requirePermission('view_exit_interviews'), getAllExitInterviews);
router.post('/', requirePermission('conduct_exit_interview'), createExitInterview);

export default router;
