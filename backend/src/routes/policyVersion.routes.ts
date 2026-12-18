import { Router, Request, Response, NextFunction } from 'express';
import {
  createPolicyVersion,
  getPolicyVersions,
  getVersionById,
  getVersionFile,
  compareVersions,
  rollbackToVersion
} from '../controllers/policyVersionController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';
import { policyUpload } from '../services/policyFileService';

const router = Router();

const singlePolicyFile = (req: Request, res: Response, next: NextFunction) =>
  policyUpload.single('file')(req, res, (err: unknown) => {
    if (err) return res.status(400).json({ message: (err as Error).message || 'Invalid file' });
    next();
  });

router.use(protect);

router.post('/:policyId/versions', requirePermission('update_policy'), singlePolicyFile, createPolicyVersion);
router.get('/:policyId/versions', requirePermission('view_policies'), getPolicyVersions);
router.get('/versions/compare/:versionId1/:versionId2', requirePermission('view_policies'), compareVersions);
router.get('/versions/:versionId/file', requirePermission('view_policies'), getVersionFile);
router.get('/versions/:versionId', requirePermission('view_policies'), getVersionById);
router.post('/:policyId/rollback/:versionId', requirePermission('update_policy'), rollbackToVersion);

export default router;
