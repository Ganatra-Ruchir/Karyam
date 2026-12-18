import { Router } from 'express';
import { getAllOvertimes, createOvertime, approveOvertime, rejectOvertime, deleteOvertime } from '../controllers/overtimeController';
import { protect } from '../middleware/auth.middleware';

const router = Router();

router.use(protect);

// Scoped in the handlers: members see and claim their own, managers decide for
// their reports, org-wide approvers for anyone — never their own.
router.get('/', getAllOvertimes);
router.post('/', createOvertime);
router.patch('/:id/approve', approveOvertime);
router.patch('/:id/reject', rejectOvertime);
router.delete('/:id', deleteOvertime);

export default router;
