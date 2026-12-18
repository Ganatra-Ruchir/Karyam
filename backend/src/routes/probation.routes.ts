import express from 'express';
import {
  getAllProbations, createProbation, confirmProbation, extendProbation, terminateProbation, updateProbationStatus,
} from '../controllers/probationController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';
import { validateObjectId } from '../middleware/validation.middleware';

const router = express.Router();

router.use(protect);

router.get('/', requirePermission('view_probation'), getAllProbations);
router.post('/', requirePermission('manage_probation'), createProbation);
router.post('/:id/confirm', validateObjectId(), requirePermission('manage_probation'), confirmProbation);
router.post('/:id/extend', validateObjectId(), requirePermission('manage_probation'), extendProbation);
router.post('/:id/terminate', validateObjectId(), requirePermission('manage_probation'), terminateProbation);
// Used by the Approvals screen; dispatches to the three above.
router.put('/:id/status', validateObjectId(), requirePermission('manage_probation'), updateProbationStatus);

export default router;
