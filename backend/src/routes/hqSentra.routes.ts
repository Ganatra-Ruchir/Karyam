import express from 'express';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/permission.middleware';
import {
  getTeamMemberOverview,
  getAllTeamMemberTasks,
  getAllTeamMemberActivities,
  getAllTeamMemberAttendance,
  getAllTeamMemberLeaves,
  getAllTeamMemberProjects,
  getTeamMemberPerformanceMetrics,
  getHQSentraDashboard
} from '../controllers/hqSentraController';

const router = express.Router();

router.use(protect);
router.use(requirePermission('access_hq_sentra'));

router.get('/dashboard', getHQSentraDashboard);
router.get('/team-members', getTeamMemberOverview);
router.get('/tasks', requirePermission('view_all_team_member_tasks'), getAllTeamMemberTasks);
router.get('/activities', requirePermission('view_all_team_member_activities'), getAllTeamMemberActivities);
router.get('/attendance', requirePermission('view_all_team_member_attendance'), getAllTeamMemberAttendance);
router.get('/leaves', requirePermission('view_all_team_member_leaves'), getAllTeamMemberLeaves);
router.get('/projects', requirePermission('view_all_team_member_projects'), getAllTeamMemberProjects);
router.get('/performance/:teamMemberId?', requirePermission('view_team_member_performance_metrics'), getTeamMemberPerformanceMetrics);

export default router;
