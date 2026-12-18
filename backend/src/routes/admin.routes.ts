import express from 'express';
import {
  getAdminStats,
  getAdminUsers,
  createAdminUser,
  updateAdminUser,
  deleteAdminUser,
  getActivityLogs,
  getAdminSettings,
  updateGeneralSettings,
  updateSecuritySettings,
  updateNotificationSettings,
  updateBackupSettings,
  updateAttendanceSettings
} from '../controllers/adminController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission, requireAnyPermission } from '../middleware/rbac.middleware';

const router = express.Router();

// Authentication only — per-route permission strings below enforce authorization.
// Role-label gating was removed in 2026-05-27 audit: 'admin'/'super_admin' carry no
// intrinsic privilege per CLAUDE.md §2; bundles are expressed as permission strings.
router.use(protect);

// Same gate as the Admin page that shows these figures.
router.get('/stats', requireAnyPermission(['access_admin_dashboard', 'view_admin_settings']), getAdminStats);

router.get('/users', requirePermission('view_users'), getAdminUsers);
router.post('/users', requirePermission('create_user'), createAdminUser);
router.put('/users/:userId', requirePermission('update_user'), updateAdminUser);
router.delete('/users/:userId', requirePermission('delete_user'), deleteAdminUser);

router.get('/logs', requirePermission('view_activity_logs'), getActivityLogs);

router.get('/settings', requireAnyPermission(['view_settings', 'view_admin_settings']), getAdminSettings);
router.put('/settings/general', requirePermission('update_settings'), updateGeneralSettings);
router.put('/settings/security', requirePermission('update_settings'), updateSecuritySettings);
router.put('/settings/notifications', requirePermission('update_settings'), updateNotificationSettings);
// Backups themselves (list, run, download) live in backup.routes.ts under /admin/backups.
router.put('/settings/backup', requirePermission('backup_data'), updateBackupSettings);
router.put('/settings/attendance', requirePermission('update_settings'), updateAttendanceSettings);

// Roles and permissions are served by rbac.routes.ts at /api/rbac.

export default router;