import { Router } from 'express';
import {
  createPolicyAcknowledgment,
  getTeamMemberPolicies,
  getAllPolicyAcknowledgments,
  getPolicyAcknowledgmentBreakdown,
  revokeAcknowledgment,
  sendPolicyOTP,
  verifyPolicyOTP,
  exportComplianceReport
} from '../controllers/policyAcknowledgmentController';
import { protect } from '../middleware/auth.middleware';
import { otpLimiter } from '../middleware/rateLimit.middleware';
import { requirePermission } from '../middleware/rbac.middleware';

const router = Router();

router.use(protect);

// Signing is always for the caller's own team member record; the controller
// resolves who and which policy server-side.
router.post('/send-otp', otpLimiter, sendPolicyOTP);
router.post('/verify-otp', otpLimiter, verifyPolicyOTP);
router.post('/', createPolicyAcknowledgment);
router.get('/export/compliance', requirePermission('view_policy_acknowledgments'), exportComplianceReport);
// Own acknowledgments, or anyone's for view_policy_acknowledgments (checked in the controller).
router.get('/team-member/:teamMemberId', getTeamMemberPolicies);
router.patch('/:id/revoke', requirePermission('update_policy'), revokeAcknowledgment);
router.get('/breakdown/:policyId', requirePermission('view_policy_acknowledgments'), getPolicyAcknowledgmentBreakdown);
router.get('/', requirePermission('view_policy_acknowledgments'), getAllPolicyAcknowledgments);

export default router;
