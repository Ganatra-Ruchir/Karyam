import { Router } from 'express';
import { createHoliday, getAllHolidays, updateHoliday, deleteHoliday } from '../controllers/holidayController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';

const router = Router();

router.use(protect);

// Every authenticated user reads the holiday calendar; changing it takes the catalog's holiday permissions.
router.get('/', getAllHolidays);
router.post('/', requirePermission('create_holiday'), createHoliday);
router.put('/:id', requirePermission('update_holiday'), updateHoliday);
router.delete('/:id', requirePermission('delete_holiday'), deleteHoliday);

export default router;
