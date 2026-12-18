// path: backend/src/routes/financialDocumentRelease.routes.ts
import express from 'express';
import {
  createFinancialDocumentRelease,
  getFinancialDocumentReleases,
  actionFinancialDocumentRelease,
  markFinancialDocumentSent,
  getReleasableRuns,
} from '../controllers/financialDocumentReleaseController';
import { protect } from '../middleware/auth.middleware';
import { requireAnyPermission } from '../middleware/rbac.middleware';
import { validateObjectId } from '../middleware/validation.middleware';

const router = express.Router();

router.use(protect);

router.get(
  '/',
  requireAnyPermission(['view_financial_document_releases']),
  getFinancialDocumentReleases,
);

// What can be released: approved payroll runs and their payslips (names only).
router.get(
  '/releasable-runs',
  requireAnyPermission(['request_financial_document_release']),
  getReleasableRuns,
);

router.post(
  '/',
  requireAnyPermission(['request_financial_document_release']),
  createFinancialDocumentRelease,
);

// Which of the three stages a caller may action is decided in the controller from
// the permission they hold; this guard only filters out callers with none of them.
router.patch(
  '/:id/action',
  validateObjectId(),
  requireAnyPermission([
    'approve_financial_release_manager',
    'approve_financial_release_admin',
    'approve_financial_release_finance',
  ]),
  actionFinancialDocumentRelease,
);

// Performing the send is a separate duty from approving it.
router.patch(
  '/:id/send',
  validateObjectId(),
  requireAnyPermission(['send_financial_documents']),
  markFinancialDocumentSent,
);

export default router;
