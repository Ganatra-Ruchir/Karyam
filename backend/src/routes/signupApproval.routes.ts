import { Router } from 'express';
import {
  listSignupRequests,
  countPendingSignups,
  approveSignup,
  rejectSignup,
} from '../controllers/signupApprovalController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';

const router = Router();

router.use(protect);
// Every route here reviews someone else's account request — one permission
// governs the whole queue.
router.use(requirePermission('approve_signups'));

// Static path — must precede any parameterised route.
router.get('/count', countPendingSignups);
router.get('/', listSignupRequests);
router.post('/:id/approve', approveSignup);
router.post('/:id/reject', rejectSignup);

export default router;
