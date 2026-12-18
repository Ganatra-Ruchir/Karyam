import { Router } from 'express';
import {
  getCurrentSalary,
  getSalaryHistory,
  createSalary,
  updateSalary,
  getAllSalaries,
  getSalaryAuditTrail,
  downloadSalarySlip
} from '../controllers/salaryController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';
import { ownTeamMemberOrPermission } from '../middleware/selfOrPermission.middleware';

const router = Router();

router.use(protect);

// Every salary in the organisation. This required nothing but a valid session,
// so any signed-in account could read the payroll by calling it directly — the
// page in front of it had no check either. `view_salaries` is the permission
// the Finance role already carries for exactly this.
// The self-service routes below are deliberately untouched: they are how a
// person reaches their own salary and payslip.
router.get('/', requirePermission('view_salaries'), getAllSalaries);
router.get('/team-member/:teamMemberId', ownTeamMemberOrPermission('teamMemberId', 'view_salaries'), getCurrentSalary);
router.get('/team-member/:teamMemberId/history', ownTeamMemberOrPermission('teamMemberId', 'view_salaries'), getSalaryHistory);
router.get('/team-member/:teamMemberId/audit', requirePermission('view_salaries'), getSalaryAuditTrail);
router.get('/slip/:salaryId/download', requirePermission('view_salaries'), downloadSalarySlip);
router.post('/', requirePermission('create_salary'), createSalary);
router.put('/team-member/:teamMemberId', requirePermission('update_salary'), updateSalary);

export default router;
