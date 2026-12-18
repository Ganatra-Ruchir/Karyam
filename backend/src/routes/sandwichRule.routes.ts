import express from 'express';
import { authenticate } from '../middleware/auth.middleware';
import * as sandwichRuleController from '../controllers/sandwichRuleController';
import { requirePermission } from '../middleware/rbac.middleware';

const router = express.Router();

router.post('/', authenticate, requirePermission('update_leave_policy'), sandwichRuleController.createSandwichRule);
router.get('/', authenticate, sandwichRuleController.getSandwichRules);
router.put('/:id', authenticate, requirePermission('update_leave_policy'), sandwichRuleController.updateSandwichRule);
router.get('/calculate-impact', authenticate, sandwichRuleController.calculateSandwichImpact);
router.get('/suggest-split', authenticate, sandwichRuleController.suggestOptimalLeaveSplit);

export default router;
