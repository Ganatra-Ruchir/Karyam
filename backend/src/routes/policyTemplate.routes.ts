import { Router } from 'express';
import { 
  createTemplate,
  getAllTemplates,
  getTemplateById,
  updateTemplate,
  deleteTemplate
} from '../controllers/policyTemplateController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';

const router = Router();

router.use(protect);

router.post('/', requirePermission('create_policy'), createTemplate);
router.get('/', requirePermission('view_policies'), getAllTemplates);
router.get('/:id', requirePermission('view_policies'), getTemplateById);
router.put('/:id', requirePermission('update_policy'), updateTemplate);
router.delete('/:id', requirePermission('delete_policy'), deleteTemplate);

export default router;
