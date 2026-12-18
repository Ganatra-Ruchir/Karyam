import { Router } from 'express';
import {
  createAllocation,
  getAllocations,
  getMyAllocations,
  updateAllocation,
  deleteAllocation,
  getConflicts,
  getUtilisation,
  getAllocationOptions,
} from '../controllers/allocationController';
import { authenticateToken } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';
import { validateObjectId } from '../middleware/validation.middleware';

const router = Router();

router.use(authenticateToken);

// Your own workload needs no grant; the overload alert links to it.
router.get('/mine', getMyAllocations);

router.get('/', requirePermission('view_allocations'), getAllocations);
router.get('/options', requirePermission('view_allocations'), getAllocationOptions);
router.get('/utilisation', requirePermission('view_allocations'), getUtilisation);
router.get('/conflicts', requirePermission('view_allocations'), getConflicts);
router.post('/', requirePermission('create_allocation'), createAllocation);
router.put('/:id', validateObjectId(), requirePermission('update_allocation'), updateAllocation);
// Cancels: the row is kept as history and stops holding capacity.
router.delete('/:id', validateObjectId(), requirePermission('delete_allocation'), deleteAllocation);

export default router;
