import express from 'express';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';
import { validateObjectId } from '../middleware/validation.middleware';
import { uploadSingle } from '../middleware/upload.middleware';
import {
  createServiceAgreement,
  getAllServiceAgreements,
  getServiceAgreementById,
  updateServiceAgreement,
  deleteServiceAgreement,
  downloadServiceAgreementDOCX,
  uploadServiceAgreementFile,
  downloadServiceAgreementFile,
  getAgreementTeamMemberOptions,
} from '../controllers/serviceAgreementController';

const router = express.Router();

router.use(protect);

// Picker for the agreement form (names, designation, address, date of birth).
router.get('/team-member-options', requirePermission('manage_service_agreements'), getAgreementTeamMemberOptions);

// Reads are NOT permission-gated at the route: a team member is entitled to their
// own agreement without holding any grant. Scoping and per-record authorization
// happen in the controller, which returns only what the caller may see.
router.get('/:id/download', validateObjectId(), downloadServiceAgreementDOCX);
// The signed copy, as opposed to the DOCX generated from the fields.
router.get('/:id/file', validateObjectId(), downloadServiceAgreementFile);
router.get('/', getAllServiceAgreements);
router.get('/:id', validateObjectId(), getServiceAgreementById);

// Writes are admin/HR territory — nobody edits their own agreement.
router.post('/', requirePermission('manage_service_agreements'), createServiceAgreement);
router.put('/:id', validateObjectId(), requirePermission('manage_service_agreements'), updateServiceAgreement);
router.delete('/:id', validateObjectId(), requirePermission('manage_service_agreements'), deleteServiceAgreement);
router.post(
  '/:id/file',
  validateObjectId(),
  requirePermission('manage_service_agreements'),
  uploadSingle('documents'),
  uploadServiceAgreementFile,
);

export default router;
