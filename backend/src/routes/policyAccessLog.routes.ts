import { Router } from 'express';
import { getPolicyAccessLogs } from '../controllers/policyAccessLogController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';

const router = Router();

router.use(protect);

// Access logs carry IP addresses and devices: audit-trail territory.
router.get('/', requirePermission('view_audit_trail'), getPolicyAccessLogs);

export default router;
