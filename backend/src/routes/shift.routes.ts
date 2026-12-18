import { Router } from 'express';
import { getAllShifts, createShift, updateShift, deleteShift, assignShift, unassignShift } from '../controllers/shiftController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';

const router = Router();

router.use(protect);

router.get('/', getAllShifts);
router.post('/', requirePermission('create_shift'), createShift);
// Static path before '/:id'.
router.put('/unassign', requirePermission('assign_shifts'), unassignShift);
router.put('/:id/assign', requirePermission('assign_shifts'), assignShift);
router.put('/:id', requirePermission('update_shift'), updateShift);
router.delete('/:id', requirePermission('delete_shift'), deleteShift);

export default router;
