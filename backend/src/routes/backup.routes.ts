import { Router } from 'express';
import { createBackup, downloadBackup, getBackups } from '../controllers/backupController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';

const router = Router();

// A backup holds every record in the system (password hashes included), so
// listing, creating and downloading one all need the same permission. Restoring
// is deliberately not an endpoint — see backend/scripts/restoreBackup.js.
router.use(protect);
router.use(requirePermission('backup_data'));

router.get('/', getBackups);
router.post('/', createBackup);
router.get('/:id/download', downloadBackup);

export default router;
