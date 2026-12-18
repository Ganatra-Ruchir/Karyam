import { Router } from 'express';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';
import {
  cancelWFHRequest,
  checkEligibility,
  createWFHPolicy,
  createWFHRequest,
  decideWFHRequest,
  getWFHPolicies,
  listWFHRequests,
  updateWFHPolicy,
} from '../controllers/wfhController';

const router = Router();

router.use(protect);

// Requests are your own; deciding is for your manager or an org-wide attendance approver (checked in the handler).
router.get('/eligibility', checkEligibility);
router.get('/policies', getWFHPolicies);
router.post('/policies', requirePermission('update_leave_policy'), createWFHPolicy);
router.put('/policies/:id', requirePermission('update_leave_policy'), updateWFHPolicy);
router.get('/', listWFHRequests);
router.post('/', createWFHRequest);
router.patch('/:id/decision', decideWFHRequest);
router.patch('/:id/cancel', cancelWFHRequest);

export default router;
