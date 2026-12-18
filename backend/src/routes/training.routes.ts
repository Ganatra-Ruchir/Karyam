import express from 'express';
import * as trainingController from '../controllers/trainingController';
import { protect } from '../middleware/auth.middleware';
import { requireAnyPermission, requirePermission } from '../middleware/rbac.middleware';
import { validateObjectId } from '../middleware/validation.middleware';

const router = express.Router();

router.use(protect);

// The category menu the programme form offers. Open to any authenticated user:
// it is a static list, and the form that needs it is already permission-gated.
router.get('/categories', trainingController.getTrainingCategories);

// Training Programs. Reading the catalogue is open to any authenticated user —
// you cannot enrol in a course you cannot see, and self-enrolment is unprivileged.
router.get('/programs', trainingController.getTrainingPrograms);
router.get('/programs/:id', validateObjectId(), trainingController.getTrainingProgramById);
router.post('/programs', requirePermission('create_training'), trainingController.createTrainingProgram);
router.put('/programs/:id', validateObjectId(), requirePermission('update_training'), trainingController.updateTrainingProgram);
router.post('/programs/:id/cancel', validateObjectId(), requirePermission('update_training'), trainingController.cancelTrainingProgram);
// Only a programme nobody was ever enrolled on; others are cancelled instead.
router.delete('/programs/:id', validateObjectId(), requirePermission('delete_training'), trainingController.deleteTrainingProgram);

// Enrollments
// `/me` is declared before the parameterised routes so it is never swallowed by
// them, and carries no permission: enrolling yourself is self-service. Assigning
// someone else is gated inside the controller on `enroll_training`, which also
// lets a member use the same route for their own enrolment.
router.get('/enrollments', trainingController.getEnrollments);
router.post('/enrollments/me', trainingController.selfEnroll);
router.post('/enrollments', trainingController.enrollTeamMember);
// Several people onto one programme in a single action. Authorised inside the
// handler, the same grant enrolling one other person needs.
router.post('/enrollments/bulk', trainingController.addProgramParticipants);
// Progress on an open enrolment.
router.put('/enrollments/:id', validateObjectId(), requirePermission('update_training'), trainingController.updateEnrollment);
// The outcome (score, attendance, pass or fail) and the certificate. Recorded by
// the trainer or HR; the controller refuses the person being assessed.
router.post(
  '/enrollments/:id/complete',
  validateObjectId(),
  requireAnyPermission(['update_training', 'approve_training']),
  trainingController.completeEnrollment,
);
router.post(
  '/enrollments/:id/issue-certificate',
  validateObjectId(),
  requireAnyPermission(['update_training', 'approve_training']),
  trainingController.issueCertificate,
);
router.delete('/enrollments/:id', validateObjectId(), trainingController.deleteEnrollment);

// The completion certificate, as a PDF. Authorisation is inside the controller
// because it turns on whose name the document carries.
router.get('/enrollments/:id/certificate', validateObjectId(), trainingController.downloadCertificate);

// Certifications
router.get('/certifications', trainingController.getCertifications);
router.post('/certifications', requirePermission('update_training'), trainingController.createCertification);
router.put('/certifications/:id', validateObjectId(), requirePermission('update_training'), trainingController.updateCertification);
router.delete('/certifications/:id', validateObjectId(), requirePermission('delete_training'), trainingController.deleteCertification);

// Skill Gaps
router.get('/skill-gaps', trainingController.getSkillGaps);
router.post('/skill-gaps', requirePermission('update_training'), trainingController.createSkillGap);
router.put('/skill-gaps/:id', validateObjectId(), requirePermission('update_training'), trainingController.updateSkillGap);
router.delete('/skill-gaps/:id', validateObjectId(), requirePermission('delete_training'), trainingController.deleteSkillGap);

// Calendar & Analytics
router.get('/calendar', trainingController.getTrainingCalendar);
router.get('/stats', trainingController.getTrainingStats);

export default router;
