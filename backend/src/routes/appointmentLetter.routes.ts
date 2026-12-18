import express from 'express';
import { protect } from '../middleware/auth.middleware';
import { requireAnyPermission, requirePermission } from '../middleware/rbac.middleware';
import { validateObjectId } from '../middleware/validation.middleware';
import {
  acceptAppointmentLetter,
  createAppointmentLetter,
  deleteAppointmentLetter,
  downloadAppointmentLetterPdf,
  getAllAppointmentLetters,
  getAppointmentLetterById,
  getMyAppointmentLetters,
  issueAppointmentLetter,
  revokeAppointmentLetter,
  updateAppointmentLetter,
} from '../controllers/appointmentLetterController';

const router = express.Router();

router.use(protect);

// The caller's own issued letters. Static path, so it precedes '/:id'.
router.get('/mine', getMyAppointmentLetters);

router.get('/', requireAnyPermission(['view_appointment_letters', 'create_appointment_letter']), getAllAppointmentLetters);
router.post('/', requirePermission('create_appointment_letter'), createAppointmentLetter);

// Readable by letters staff, and by the member once their letter is issued;
// the controller decides which.
router.get('/:id', validateObjectId(), getAppointmentLetterById);
router.get('/:id/pdf', validateObjectId(), downloadAppointmentLetterPdf);

router.put('/:id', validateObjectId(), requirePermission('create_appointment_letter'), updateAppointmentLetter);
router.post('/:id/issue', validateObjectId(), requirePermission('create_appointment_letter'), issueAppointmentLetter);
// Only the member the letter is addressed to; checked in the controller.
router.post('/:id/accept', validateObjectId(), acceptAppointmentLetter);
router.post('/:id/revoke', validateObjectId(), requirePermission('create_appointment_letter'), revokeAppointmentLetter);
router.delete('/:id', validateObjectId(), requirePermission('create_appointment_letter'), deleteAppointmentLetter);

export default router;
