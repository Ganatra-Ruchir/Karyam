import express from 'express';
import { authenticate } from '../middleware/auth.middleware';
import * as leaveTransferController from '../controllers/leaveTransferController';
import { requirePermission } from '../middleware/rbac.middleware';

const router = express.Router();

router.post('/', authenticate, leaveTransferController.createLeaveTransfer);
router.put('/:id/approve', authenticate, requirePermission('approve_leave'), leaveTransferController.approveLeaveTransfer);
router.get('/', authenticate, leaveTransferController.getLeaveTransfers);

export default router;
