import express from 'express';
import {
  getAllPromotions, createPromotion, approvePromotion, rejectPromotion, cancelPromotion,
} from '../controllers/promotionController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';
import { validateObjectId } from '../middleware/validation.middleware';

const router = express.Router();

router.use(protect);

router.get('/', requirePermission('view_promotions'), getAllPromotions);
router.post('/', requirePermission('create_promotion'), createPromotion);
router.post('/:id/approve', validateObjectId(), requirePermission('approve_promotion'), approvePromotion);
router.post('/:id/reject', validateObjectId(), requirePermission('approve_promotion'), rejectPromotion);
// The proposer or an approver; checked in the controller.
router.post('/:id/cancel', validateObjectId(), cancelPromotion);

export default router;
