// path: backend/src/routes/planner.routes.ts
import { Router } from 'express';
import {
  getMonthlyPlans,
  createMonthlyPlan,
  updateMonthlyPlan,
  deleteMonthlyPlan,
  getPlannerTasks,
  createPlannerTask,
  updatePlannerTask,
  deletePlannerTask,
  getPlannerProgress,
  getPlannerAvailability,
} from '../controllers/plannerController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/permission.middleware';
import { validateObjectId } from '../middleware/validation.middleware';

const router = Router();

router.use(protect);

// Reads are self-scoped in the controller: every user reaches their own planner,
// and reading someone else's (the admin's schedule, availability) is gated there
// on `view_planner`. Gating the route itself would shut users out of their own.
router.get('/plans', getMonthlyPlans);
router.get('/tasks', getPlannerTasks);
router.get('/availability', getPlannerAvailability);
router.get('/progress', requirePermission('view_planner_progress'), getPlannerProgress);

// Every user keeps their own planner: a plan is always created on the caller's
// own calendar, and a planner item defaults to them. Gating creation on
// `manage_planner` locked team members out of their own planner entirely —
// scheduling work for SOMEONE ELSE still requires the permission, which is
// enforced in the controller.
router.post('/plans', createMonthlyPlan);
router.put('/plans/:id', validateObjectId(), requirePermission('manage_planner'), updateMonthlyPlan);
router.delete('/plans/:id', validateObjectId(), requirePermission('manage_planner'), deleteMonthlyPlan);

router.post('/tasks', createPlannerTask);
// Ownership (or `manage_planner`) is checked in the controller, so an owner can
// remove their own item without holding the admin permission.
router.delete('/tasks/:id', validateObjectId(), deletePlannerTask);

// Deliberately NOT permission-gated: an assignee marks their own item complete.
// The controller restricts what a non-owner may change to just `status`.
router.patch('/tasks/:id', validateObjectId(), updatePlannerTask);

export default router;
