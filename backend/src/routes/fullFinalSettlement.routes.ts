import { Router } from 'express';
import { createSettlement, getAllSettlements, previewSettlement, updateSettlementStatus } from '../controllers/fullFinalSettlementController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission, requireAnyPermission } from '../middleware/rbac.middleware';
import { validateObjectId } from '../middleware/validation.middleware';

const router = Router();

router.use(protect);

// process_settlement prepares and pays, approve_settlement approves; the
// controller checks the one the requested status needs and keeps preparer,
// approver and payer three different people.
router.get('/', requireAnyPermission(['view_settlements', 'approve_settlement', 'process_settlement']), getAllSettlements);
router.post('/preview', requirePermission('process_settlement'), previewSettlement);
router.post('/', requirePermission('process_settlement'), createSettlement);
router.put('/:id/status', validateObjectId(), requireAnyPermission(['approve_settlement', 'process_settlement']), updateSettlementStatus);

export default router;
