import { Router } from 'express';
import { protect } from '../middleware/auth.middleware';
import { getPendingCounts } from '../controllers/timeApprovalsController';

const router = Router();

router.use(protect);

// Any signed-in user; each count is scoped to what the caller may decide.
router.get('/pending-counts', getPendingCounts);

export default router;
