import express from 'express';
import * as biometricController from '../controllers/biometricController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/permission.middleware';

const router = express.Router();

// Device push endpoints are not here: they authenticate by serial number and
// device token rather than a session, and need the raw body — see
// biometricDevice.routes.ts, mounted in server.ts.

// Gated on a permission, not a role allowlist: 'admin' and 'hr' are permission
// bundles root chose and carry no intrinsic authority.
router.use(protect);
router.use(requirePermission('manage_biometric_devices'));

router.route('/machines')
  .get(biometricController.getMachines)
  .post(biometricController.createMachine);

router.route('/machines/:id')
  .patch(biometricController.updateMachine)
  .delete(biometricController.deleteMachine);

router.post('/machines/:id/sync', biometricController.syncSdkMachine);
router.post('/machines/:id/push-token', biometricController.rotatePushToken);

export default router;
