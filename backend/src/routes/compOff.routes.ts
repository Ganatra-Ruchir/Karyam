import { Router } from 'express';
import {
  cancelCompOff,
  createCompOff,
  getAllCompOffs,
  getAvailableCompOffs,
  getPendingCompOffQueue,
  updateCompOffStatus,
} from '../controllers/compOffController';
import { protect } from '../middleware/auth.middleware';

const router = Router();

router.use(protect);

// Reads are scoped in the handlers (own + reports, or org-wide); claiming is for
// yourself unless you hold create_comp_off; deciding is for the member's manager
// or an org-wide approver.
router.get('/', getAllCompOffs);
router.get('/pending', getPendingCompOffQueue);
router.get('/available/:teamMemberId', getAvailableCompOffs);
router.post('/', createCompOff);
router.put('/:id/status', updateCompOffStatus);
router.patch('/:id/cancel', cancelCompOff);

export default router;
