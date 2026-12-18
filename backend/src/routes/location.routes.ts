import { Router } from 'express';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';
import {
  createLocation,
  deleteLocation,
  getLocationById,
  listLocationMembers,
  listLocations,
  updateLocation
} from '../controllers/locationController';

const router = Router();

router.use(protect);

// Read
router.get('/', requirePermission('view_locations'), listLocations);
router.get('/:id', requirePermission('view_locations'), getLocationById);
router.get('/:id/members', requirePermission('view_locations'), listLocationMembers);

// Write
router.post('/', requirePermission('manage_locations'), createLocation);
router.put('/:id', requirePermission('manage_locations'), updateLocation);
router.delete('/:id', requirePermission('manage_locations'), deleteLocation);

export default router;
