import express from 'express';
import {
  getProjectAssignedBudget,
  assignBudgetToProject,
  unassignBudgetFromProject,
  getAvailableBudgets
} from '../controllers/projectBudgetAssignmentController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';

const router = express.Router();

// This router is mounted at '/', so a router-level `use(protect)` here would run
// for every request that reaches it — including routers mounted after it in
// routes/index.ts. Each route carries its own guard instead.
router.get('/projects/:projectId/assigned-budget', protect, requirePermission('view_project_finance'), getProjectAssignedBudget);
router.post('/projects/:projectId/assign-budget', protect, requirePermission('update_project'), assignBudgetToProject);
router.delete('/projects/:projectId/unassign-budget', protect, requirePermission('update_project'), unassignBudgetFromProject);
router.get('/budgets/available', protect, requirePermission('view_project_finance'), getAvailableBudgets);

export default router;
