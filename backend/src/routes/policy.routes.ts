import { Router, Request, Response, NextFunction } from 'express';
import {
  uploadPolicy,
  getAllPolicies,
  getPolicyById,
  getPublishedPolicyById,
  updatePolicy,
  publishPolicy,
  deletePolicy,
  getPendingPoliciesForTeamMember,
  getPublishedPolicies,
  checkPolicyCompliance,
  schedulePublishPolicy,
  getPolicyFile,
  getPolicyMeta,
  getAudienceOptions,
  previewAudience,
} from '../controllers/policyController';
import { exportComplianceReport } from '../controllers/policyAcknowledgmentController';
import { protect } from '../middleware/auth.middleware';
import { requireAnyPermission } from '../middleware/rbac.middleware';
import { requirePolicyPermission } from '../middleware/policyPermission.middleware';
import { policyUpload } from '../services/policyFileService';

const router = Router();

/** Multer errors (wrong type, too large) become a 400 with the reason instead of a 500. */
const singlePolicyFile = (req: Request, res: Response, next: NextFunction) =>
  policyUpload.single('file')(req, res, (err: unknown) => {
    if (err) return res.status(400).json({ message: (err as Error).message || 'Invalid file' });
    next();
  });

router.use(protect);

router.post('/', requirePolicyPermission('create_policy'), singlePolicyFile, uploadPolicy);
router.get('/', requirePolicyPermission('view_policies'), getAllPolicies);
router.get('/meta', requireAnyPermission(['create_policy', 'update_policy']), getPolicyMeta);
router.get('/audience-options', requireAnyPermission(['create_policy', 'update_policy']), getAudienceOptions);
router.post('/audience-preview', requireAnyPermission(['create_policy', 'update_policy']), previewAudience);
// Scoped in the controller: what is aimed at the caller, or everything for view_policies.
router.get('/published', getPublishedPolicies);
router.get('/published/:id', getPublishedPolicyById);
// Self, or any member for holders of view_policy_acknowledgments.
router.get('/pending/:teamMemberId', getPendingPoliciesForTeamMember);
router.get('/compliance/:teamMemberId', checkPolicyCompliance);
router.get('/export/compliance', requirePolicyPermission('view_policy_acknowledgments'), exportComplianceReport);
router.get('/:id/file', getPolicyFile);
router.get('/:id', requirePolicyPermission('view_policies'), getPolicyById);
router.put('/:id', requirePolicyPermission('update_policy'), updatePolicy);
router.patch('/:id/publish', requirePolicyPermission('publish_policy'), publishPolicy);
router.patch('/:id/schedule', requirePolicyPermission('publish_policy'), schedulePublishPolicy);
router.delete('/:id', requirePolicyPermission('delete_policy'), deletePolicy);

export default router;
