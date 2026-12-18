import { Router } from 'express';
import { createOrUpdateCompliance, getTeamMemberCompliance, getAllCompliance } from '../controllers/statutoryComplianceController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';
import { validate, validateObjectId } from '../middleware/validation.middleware';
import { statutoryComplianceSchema } from '../utils/hrValidation';

const router = Router();

router.use(protect);

// Government identifiers sit behind the statutory permissions, not the general
// team-member ones; reads are masked unless the caller holds manage_statutory.
router.put('/:teamMemberId', validateObjectId('teamMemberId'), requirePermission('manage_statutory'), validate(statutoryComplianceSchema), createOrUpdateCompliance);
router.get('/:teamMemberId', validateObjectId('teamMemberId'), requirePermission('view_statutory'), getTeamMemberCompliance);
router.get('/', requirePermission('view_statutory'), getAllCompliance);

export default router;
