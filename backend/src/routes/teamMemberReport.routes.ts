import { Router } from 'express';
import {
  getTeamMemberReport,
  getDepartmentSummary,
  getAttendanceSummary
} from '../controllers/teamMemberReportController';
import { authenticateToken } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';

const router = Router();

router.use(authenticateToken);

// These are organisation-wide HR reports, not personal views — authentication
// alone used to be the only requirement, which left every member's salary and
// the per-field salary average readable by anyone with an account.
//
// Gated on `view_team_member_reports` rather than the broader `view_reports`:
// it is the specific permission that already exists for exactly these reports,
// and it is the one the HR Manager role holds.
//
// The salary columns are a separate question from the report itself, so they
// are withheld inside the handlers for callers without `view_salaries` instead
// of shutting the whole report. HR keeps its headcount and attendance reporting
// without also being handed payroll.
router.get('/team-member-report', requirePermission('view_team_member_reports'), getTeamMemberReport);
router.get('/department-summary', requirePermission('view_team_member_reports'), getDepartmentSummary);
// No salary anywhere in the attendance rollup.
router.get('/attendance-summary', requirePermission('view_team_member_reports'), getAttendanceSummary);

export default router;