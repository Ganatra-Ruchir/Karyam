import express from 'express';
import { authenticate } from '../middleware/auth.middleware';
import * as compOffEnhancedController from '../controllers/compOffEnhancedController';
import { requirePermission } from '../middleware/rbac.middleware';

const router = express.Router();

router.post('/auto-generate', authenticate, requirePermission('approve_comp_off'), compOffEnhancedController.autoGenerateCompOff);
// Each id is still decided on its own rules; the gate only admits approvers.
router.post('/bulk-approve', authenticate, compOffEnhancedController.bulkApproveCompOffs);
router.post('/send-reminders', authenticate, requirePermission('adjust_leave_balance'), compOffEnhancedController.sendExpiryReminders);
router.post('/expire', authenticate, requirePermission('adjust_leave_balance'), compOffEnhancedController.expireCompOffs);
router.get('/analytics', authenticate, compOffEnhancedController.getCompOffAnalytics);
router.get('/pending', authenticate, compOffEnhancedController.getPendingCompOffs);

export default router;
