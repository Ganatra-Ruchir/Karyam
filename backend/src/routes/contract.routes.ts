import { Router } from 'express';
import {
  createContract,
  getAllContracts,
  getContractById,
  getContractTeamMemberOptions,
  renewContract,
  terminateContract,
} from '../controllers/contractController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';
import { validateObjectId } from '../middleware/validation.middleware';

const router = Router();

router.use(protect);

// Contracts carry salary: reading needs view_salaries, changing needs update_salary.
router.get('/team-member-options', requirePermission('update_salary'), getContractTeamMemberOptions);
router.get('/', requirePermission('view_salaries'), getAllContracts);
router.get('/:id', validateObjectId(), requirePermission('view_salaries'), getContractById);
router.post('/', requirePermission('update_salary'), createContract);
router.put('/:id/renew', validateObjectId(), requirePermission('update_salary'), renewContract);
router.patch('/:id/terminate', validateObjectId(), requirePermission('update_salary'), terminateContract);

export default router;
