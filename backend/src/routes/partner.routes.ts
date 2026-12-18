// Path: backend/src/routes/partner.routes.ts

import { Router } from 'express';
import {
  getAllPartners,
  getPartnerById,
  getPartnerProjects,
  createPartner,
  updatePartner,
  deletePartner,
  getPartnersByType,
  searchPartners,
  getPartnerStats,
  addPartnerTags,
  removePartnerTags,
  updatePartnerStatus,
  getPartnersByTag
} from '../controllers/partnerController';
import { protect } from '../middleware/auth.middleware';
import { requireRoot } from '../middleware/rbac.middleware';

const router = Router();

router.use(protect);

// Partner records are reference data: readable by every signed-in team member
// (the reads carry no permission guard), changeable only by root.

router.get('/', getAllPartners);
router.get('/stats', getPartnerStats);
router.get('/type/:type', getPartnersByType);
router.get('/tag/:tag', getPartnersByTag);
router.get('/search', searchPartners);
// Projects linked to the partner — summary fields only, no finance.
router.get('/:id/projects', getPartnerProjects);
router.get('/:id', getPartnerById);

router.post('/', requireRoot, createPartner);
router.put('/:id', requireRoot, updatePartner);
router.patch('/:id/status', requireRoot, updatePartnerStatus);
router.patch('/:id/tags/add', requireRoot, addPartnerTags);
router.patch('/:id/tags/remove', requireRoot, removePartnerTags);
// Refused with 409 while any project still references the partner.
router.delete('/:id', requireRoot, deletePartner);

export default router;
