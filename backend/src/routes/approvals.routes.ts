import express from 'express';
import { getAllPendingApprovals, getApprovalStats, APPROVAL_SECTION_PERMISSIONS } from '../controllers/approvalsController';
import { protect } from '../middleware/auth.middleware';
import { requireAnyPermission } from '../middleware/rbac.middleware';
import { PermissionName } from '../constants/permissions';

const router = express.Router();

// Any approval queue's permission opens the Center; the controller then
// returns only the queues the caller holds.
const anyQueue = requireAnyPermission([...new Set(Object.values(APPROVAL_SECTION_PERMISSIONS).flat())] as PermissionName[]);

router.get('/all', protect, anyQueue, getAllPendingApprovals);
router.get('/stats', protect, anyQueue, getApprovalStats);

export default router;
