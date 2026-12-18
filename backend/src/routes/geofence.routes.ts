import { Router } from 'express';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';
import {
  checkPointInGeoFences,
  createGeoFence,
  deleteGeoFence,
  getGeoFenceById,
  listGeoFences,
  updateGeoFence
} from '../controllers/geoFenceController';

const router = Router();

router.use(protect);

// Read
router.get('/', requirePermission('view_geofences'), listGeoFences);
router.get('/:id', requirePermission('view_geofences'), getGeoFenceById);

// Write
router.post('/', requirePermission('manage_geofences'), createGeoFence);
router.put('/:id', requirePermission('manage_geofences'), updateGeoFence);
router.delete('/:id', requirePermission('manage_geofences'), deleteGeoFence);

// Utility: check if a point falls inside any active fence(s)
router.post('/check', checkPointInGeoFences);

export default router;

