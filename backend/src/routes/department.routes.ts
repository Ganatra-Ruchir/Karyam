import { Router } from 'express';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';
import {
  createDepartment,
  deleteDepartment,
  getDepartmentById,
  listDepartmentMembers,
  listDepartments,
  updateDepartment
} from '../controllers/departmentController';

const router = Router();

router.use(protect);

// Read
router.get('/', requirePermission('view_departments'), listDepartments);
router.get('/:id', requirePermission('view_departments'), getDepartmentById);
router.get('/:id/members', requirePermission('view_departments'), listDepartmentMembers);

// Write
router.post('/', requirePermission('manage_departments'), createDepartment);
router.put('/:id', requirePermission('manage_departments'), updateDepartment);
router.delete('/:id', requirePermission('manage_departments'), deleteDepartment);

export default router;
