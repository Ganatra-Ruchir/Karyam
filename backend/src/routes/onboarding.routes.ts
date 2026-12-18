// backend/src/routes/onboarding.routes.ts
import { Router } from 'express';
import {
  getTemplate,
  createTemplateItem,
  updateTemplateItem,
  deleteTemplateItem,
  getAllProgress,
  getMyProgress,
  startForTeamMember,
  updateProgressItem,
} from '../controllers/onboardingController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';
import { validateObjectId } from '../middleware/validation.middleware';

const router = Router();

router.use(protect);

// `/me` before the parameterised routes so it is never swallowed by them, and
// ungated: a joiner reading and ticking their own checklist is not a privilege.
router.get('/progress/me', getMyProgress);

// The checklist definition. Reading it is open — a joiner should be able to see
// what is expected of them — while editing it is an HR act.
router.get('/template', getTemplate);
router.post('/template', requirePermission('manage_onboarding'), createTemplateItem);
router.put('/template/:id', validateObjectId(), requirePermission('manage_onboarding'), updateTemplateItem);
router.delete('/template/:id', validateObjectId(), requirePermission('manage_onboarding'), deleteTemplateItem);

// Everyone's progress is the HR view; one item's authority is decided in the
// controller, which lets a joiner tick their own without `manage_onboarding`.
router.get('/progress', requirePermission('view_onboarding'), getAllProgress);
router.post('/progress', requirePermission('manage_onboarding'), startForTeamMember);
router.patch('/progress/:id/items/:index', validateObjectId(), updateProgressItem);

export default router;
