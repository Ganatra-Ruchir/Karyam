import { Router } from 'express';
import { createLeavePolicy, getAllLeavePolicies, updateLeavePolicy, deleteLeavePolicy, getLeaveTypes, cloneLeavePolicy,
  getLeavePolicyOptions
} from '../controllers/leavePolicyController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';

const router = Router();

router.use(protect);

// The catalogue a single policy form builds from: categories and approval roles.
router.get('/options', getLeavePolicyOptions);

router.get('/', getAllLeavePolicies);
router.get('/leave-types', getLeaveTypes);
router.post('/', requirePermission('create_leave_policy'), createLeavePolicy);
router.post('/:id/clone', requirePermission('create_leave_policy'), cloneLeavePolicy);
router.put('/:id', requirePermission('update_leave_policy'), updateLeavePolicy);
router.delete('/:id', requirePermission('delete_leave_policy'), deleteLeavePolicy);

export default router;
