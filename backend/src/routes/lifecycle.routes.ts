import express from 'express';
import { getMemberLifecycle } from '../controllers/lifecycleController';
import { protect } from '../middleware/auth.middleware';
import { validateObjectId } from '../middleware/validation.middleware';

const router = express.Router();

router.use(protect);

// Filtered per record type in the controller (view permission or own record).
router.get('/team-member/:teamMemberId', validateObjectId('teamMemberId'), getMemberLifecycle);

export default router;
