import express from 'express';
import {
  getAllSeparations, getMySeparations, submitSeparation, submitMyResignation, approveSeparation, rejectSeparation,
  withdrawSeparation, updateClearanceStatus, completeSeparationHandler, updateSeparationStatus,
} from '../controllers/separationController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';
import { validateObjectId } from '../middleware/validation.middleware';

const router = express.Router();

router.use(protect);

// Self-service: a member's own separation and resignation. Static paths first.
router.get('/mine', getMySeparations);
router.post('/me', submitMyResignation);

router.get('/', requirePermission('view_separations'), getAllSeparations);
router.post('/', requirePermission('process_separation'), submitSeparation);
router.post('/:id/approve', validateObjectId(), requirePermission('process_separation'), approveSeparation);
router.post('/:id/reject', validateObjectId(), requirePermission('process_separation'), rejectSeparation);
// The leaver or HR; checked in the controller.
router.post('/:id/withdraw', validateObjectId(), withdrawSeparation);
router.put('/:id/clearance', validateObjectId(), requirePermission('process_separation'), updateClearanceStatus);
router.post('/:id/complete', validateObjectId(), requirePermission('process_separation'), completeSeparationHandler);
// Used by the Approvals screen; dispatches to the handlers above.
router.put('/:id/status', validateObjectId(), requirePermission('process_separation'), updateSeparationStatus);

export default router;
