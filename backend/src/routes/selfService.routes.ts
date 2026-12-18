import express from 'express';
import * as selfServiceController from '../controllers/selfServiceController';
import { protect } from '../middleware/auth.middleware';
import { requireAnyPermission } from '../middleware/rbac.middleware';
import { uploadMultiple } from '../middleware/upload.middleware';
import { 
  validatePersonalInfoUpdate, 
  validateReimbursement, 
  validateCertificateRequest,
  validateStatusUpdate 
} from '../middleware/selfServiceValidation.middleware';

const router = express.Router();

// Apply authentication to all routes
router.use(protect);

// Dashboard stats
router.get('/dashboard', selfServiceController.getDashboardStats);

// Personal Info Updates
// GET/POST are self-scoped inside the controller — every team member reaches their
// own. The PUT decides someone else's request, so it is permission-gated here
// and re-checked in the controller (which also refuses self-approval).
router.get('/personal-info-updates', selfServiceController.getPersonalInfoUpdates);
router.post('/personal-info-updates', validatePersonalInfoUpdate, selfServiceController.createPersonalInfoUpdate);
router.put(
  '/personal-info-updates/:id',
  requireAnyPermission(['approve_personal_info_update']),
  validateStatusUpdate,
  selfServiceController.updatePersonalInfoStatus,
);

// Reimbursements (with file upload)
router.get('/reimbursements', selfServiceController.getReimbursements);
router.post('/reimbursements', uploadMultiple('receipts', 5), validateReimbursement, selfServiceController.createReimbursement);
// Approval is two-stage (management then finance) and the controller decides
// which permission satisfies the stage being actioned. This guard only filters
// out callers with no reimbursement authority at all.
router.put(
  '/reimbursements/:id',
  requireAnyPermission([
    'approve_reimbursement',
    'approve_reimbursement_admin',
    'approve_reimbursement_finance',
    'process_reimbursement',
  ]),
  validateStatusUpdate,
  selfServiceController.updateReimbursement,
);

// Certificate Requests
router.get('/certificates', selfServiceController.getCertificateRequests);
router.post('/certificates', validateCertificateRequest, selfServiceController.createCertificateRequest);
router.put(
  '/certificates/:id',
  requireAnyPermission(['approve_certificate', 'generate_certificate']),
  validateStatusUpdate,
  selfServiceController.updateCertificateRequest,
);

// Assets
// Reads are scoped inside the controller: without `view_assets` a caller is
// pinned to their own assigned kit, which is what the self-service panel shows.
// Writes are a different matter — an asset record says who holds company
// property, so creating or changing one is Asset Management's to do, not the
// holder's. These three carried no guard at all until now.
router.get('/assets', selfServiceController.getAssets);
router.post('/assets', requireAnyPermission(['create_asset']), selfServiceController.createAsset);
router.put('/assets/:id', requireAnyPermission(['update_asset']), selfServiceController.updateAsset);
router.delete('/assets/:id', requireAnyPermission(['delete_asset']), selfServiceController.deleteAsset);

// Payslips
router.get('/payslips', selfServiceController.getPayslips);
router.get('/payslips/:id', selfServiceController.downloadPayslip);

export default router;
