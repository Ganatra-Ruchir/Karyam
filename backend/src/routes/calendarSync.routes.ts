// path: backend/src/routes/calendarSync.routes.ts
import { Router } from 'express';
import {
  completeAuthorization,
  finishAuthorization,
  disconnect,
  getSyncStatus,
  pullFromGoogle,
  startAuthorization,
  updateConnection,
} from '../controllers/calendarSyncController';
import { protect } from '../middleware/auth.middleware';

const router = Router();

/**
 * The OAuth callback is deliberately outside `protect`: Google redirects the
 * person's browser here, so the request carries no bearer token. It stores
 * nothing — it hands the code to the app page, which finishes the connection
 * through the authenticated POST /complete below.
 */
router.get('/callback', completeAuthorization);

router.use(protect);

// The rest act on the caller's own connection, so none is permission-gated:
// connecting your own calendar is not an administrative act, and there is no
// endpoint here that can reach anyone else's.
//
// The Holiday Calendar is deliberately absent. Meetings are the only thing that
// crosses to Google — see googleCalendarService for why that cannot be widened
// by accident.
router.get('/status', getSyncStatus);
router.post('/authorize', startAuthorization);
router.post('/complete', finishAuthorization);
router.patch('/connection', updateConnection);
router.delete('/connection', disconnect);
router.post('/pull', pullFromGoogle);

export default router;
