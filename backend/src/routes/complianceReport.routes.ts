import { Router } from 'express';
import {
  generateComplianceReport,
  generateAuditReport,
  generateAcknowledgmentReport,
  getReportStatistics
} from '../controllers/complianceReportController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';

const router = Router();

router.use(protect);

router.get('/compliance', requirePermission('generate_compliance_reports'), generateComplianceReport);
// Access logs carry IP addresses and devices, so this one also needs the audit-trail permission.
router.get('/audit', requirePermission('generate_compliance_reports'), requirePermission('view_audit_trail'), generateAuditReport);
router.get('/acknowledgments', requirePermission('generate_compliance_reports'), generateAcknowledgmentReport);
router.get('/statistics', requirePermission('generate_compliance_reports'), getReportStatistics);

export default router;
