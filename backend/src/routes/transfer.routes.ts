import express from 'express';
import {
  getAllTransfers, createTransfer, approveTransfer, rejectTransfer, completeTransfer, cancelTransfer, updateTransferStatus,
} from '../controllers/transferController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';
import { validateObjectId } from '../middleware/validation.middleware';

const router = express.Router();

router.use(protect);

router.get('/', requirePermission('view_transfers'), getAllTransfers);
router.post('/', requirePermission('create_transfer'), createTransfer);
router.post('/:id/approve', validateObjectId(), requirePermission('approve_transfer'), approveTransfer);
router.post('/:id/reject', validateObjectId(), requirePermission('approve_transfer'), rejectTransfer);
router.post('/:id/complete', validateObjectId(), requirePermission('approve_transfer'), completeTransfer);
// The requester or an approver; checked in the controller.
router.post('/:id/cancel', validateObjectId(), cancelTransfer);
router.put('/:id/status', validateObjectId(), requirePermission('approve_transfer'), updateTransferStatus);

export default router;
