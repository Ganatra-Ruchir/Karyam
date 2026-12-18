import { Router } from 'express';
import {
  getAuditLogs,
  listRetentionPolicies,
  updateRetentionPolicy,
  listRetentionRequests,
  listMyRetentionRequests,
  createRetentionRequest,
  approveRetentionRequest,
  rejectRetentionRequest,
  downloadRetentionExport,
  exportMyData,
  listDueForAnonymisation,
  runRetentionProcessing,
} from '../controllers/hrComplianceController';
import { protect } from '../middleware/auth.middleware';
import { requireAnyPermission, requirePermission } from '../middleware/rbac.middleware';

const router = Router();

router.use(protect);

router.get('/audit-logs', requirePermission('view_audit_trail'), getAuditLogs);

router.get('/retention/policies', requireAnyPermission(['manage_data_retention', 'view_compliance']), listRetentionPolicies);
router.put('/retention/policies/:dataType', requirePermission('manage_data_retention'), updateRetentionPolicy);

// Self-service: a member's own data and their own requests. Scoped in the controller.
router.get('/my-data', exportMyData);
router.get('/retention/requests/mine', listMyRetentionRequests);
router.post('/retention/requests', createRetentionRequest);
router.get('/retention/requests/:id/download', downloadRetentionExport);

router.get('/retention/requests', requirePermission('manage_data_retention'), listRetentionRequests);
router.post('/retention/requests/:id/approve', requirePermission('manage_data_retention'), approveRetentionRequest);
router.post('/retention/requests/:id/reject', requirePermission('manage_data_retention'), rejectRetentionRequest);
router.get('/retention/due', requirePermission('manage_data_retention'), listDueForAnonymisation);
router.post('/retention/process', requirePermission('manage_data_retention'), runRetentionProcessing);

export default router;
