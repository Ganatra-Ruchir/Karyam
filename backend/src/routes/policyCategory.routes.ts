import { Router } from 'express';
import { 
  createPolicyCategory, 
  getAllPolicyCategories, 
  updatePolicyCategory, 
  deletePolicyCategory 
} from '../controllers/policyCategoryController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';

const router = Router();

router.use(protect);

router.get('/', requirePermission('view_policy_categories'), getAllPolicyCategories);
router.post('/', requirePermission('create_policy_category'), createPolicyCategory);
router.put('/:id', requirePermission('update_policy_category'), updatePolicyCategory);
router.delete('/:id', requirePermission('delete_policy_category'), deletePolicyCategory);

export default router;
