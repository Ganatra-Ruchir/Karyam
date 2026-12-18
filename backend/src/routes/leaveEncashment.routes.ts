import { Router } from 'express';
import { createEncashmentRequest, getAllEncashments, updateEncashmentStatus } from '../controllers/leaveEncashmentController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';

const router = Router();

router.use(protect);

router.get('/', getAllEncashments);
router.post('/', createEncashmentRequest);
router.put('/:id/status', requirePermission('process_leave_encashment'), updateEncashmentStatus);

export default router;
