import { Router } from 'express';
import {
  createTargetGroup,
  getAllTargetGroups,
  getTargetGroupById,
  updateTargetGroup,
  deleteTargetGroup,
  getGroupMembers,
  recalculateAllGroups,
  previewTargetGroup,
  getRuleSchema
} from '../controllers/targetAudienceController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';

const router = Router();

router.use(protect);

router.get('/rule-schema', requirePermission('view_policies'), getRuleSchema);
router.post('/preview', requirePermission('update_policy'), previewTargetGroup);
router.post('/recalculate', requirePermission('update_policy'), recalculateAllGroups);
router.post('/', requirePermission('update_policy'), createTargetGroup);
router.get('/', requirePermission('view_policies'), getAllTargetGroups);
router.get('/:id', requirePermission('view_policies'), getTargetGroupById);
router.put('/:id', requirePermission('update_policy'), updateTargetGroup);
router.delete('/:id', requirePermission('update_policy'), deleteTargetGroup);
router.get('/:id/members', requirePermission('view_policies'), getGroupMembers);

export default router;
