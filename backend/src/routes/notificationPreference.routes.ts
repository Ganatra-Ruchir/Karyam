import { Router } from 'express';
import {
  getMyNotificationPreferences,
  updateMyNotificationPreferences,
} from '../controllers/notificationPreferenceController';
import { protect } from '../middleware/auth.middleware';

const router = Router();

router.use(protect);

router.get('/me', getMyNotificationPreferences);
router.put('/me', updateMyNotificationPreferences);

export default router;
