import express from 'express';
import { authenticate } from '../middleware/auth.middleware';
import * as leaveQuotaController from '../controllers/leaveQuotaController';
import { requirePermission } from '../middleware/rbac.middleware';

const router = express.Router();

// Reads are scoped in the handler: your own quota, your reports', or anyone's with org-wide leave reach.
router.get('/calculate/:teamMemberId', authenticate, leaveQuotaController.calculateProratedQuota);
router.get('/:teamMemberId', authenticate, leaveQuotaController.getTeamMemberQuota);
router.post('/process-accrual', authenticate, requirePermission('adjust_leave_balance'), leaveQuotaController.processMonthlyAccrual);

export default router;
