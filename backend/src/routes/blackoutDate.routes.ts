import express from 'express';
import { authenticate } from '../middleware/auth.middleware';
import * as blackoutDateController from '../controllers/blackoutDateController';
import { requirePermission } from '../middleware/rbac.middleware';

const router = express.Router();

router.post('/', authenticate, requirePermission('update_leave_policy'), blackoutDateController.createBlackoutDate);
router.get('/', authenticate, blackoutDateController.getBlackoutDates);
router.put('/:id', authenticate, requirePermission('update_leave_policy'), blackoutDateController.updateBlackoutDate);
router.delete('/:id', authenticate, requirePermission('update_leave_policy'), blackoutDateController.deleteBlackoutDate);

export default router;
