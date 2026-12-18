import { Router } from 'express';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/permission.middleware';
import * as reportController from '../controllers/reportController';

const router = Router();

/**
 * Every route here was previously `authorize(UserRole.ROOT)`, which made reports
 * unreachable for anyone else — including the `view_reports` holders the menu
 * offers the Reports page to, who got a 403 on arrival.
 *
 * Gated on the permission instead. Root still passes: `requirePermission` short-
 * circuits on it, per the authorization philosophy that root is the only
 * intrinsically privileged role.
 */
router.use(protect);
router.use(requirePermission('view_reports'));

// Storefront reports — product categories, sales over time, top products and
// inventory status — have been removed. They reported on a shop this system does
// not run, they were the content of the old Analytics Dashboard, and they queried
// `Product`/`Inventory` models that are not registered, so they threw on call.

// Get project reports
router.get('/projects', reportController.getProjectReports);

// Project report as a formula-safe CSV download
router.get('/projects/export', requirePermission('export_reports'), reportController.exportProjectReport);

// Get task reports
router.get('/tasks', reportController.getTaskReports);

// Get team productivity
router.get('/team-productivity', reportController.getTeamProductivity);

export default router;
