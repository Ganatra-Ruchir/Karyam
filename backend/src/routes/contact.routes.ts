// backend/src/routes/contact.routes.ts
import { Router } from 'express';
import { protect } from '../middleware/auth.middleware';
import {
  getContacts,
  getContactById,
  createContact,
  importContacts,
  updateContact,
  deleteContact,
  searchContacts,
  reviewContact
} from '../controllers/contactController';

const router = Router();

router.use(protect);

// Contacts are a shared directory kept current by the people who meet vendors
// and partners. Anyone may PROPOSE a contact (or import several); it joins the
// directory when root or an update_contact holder approves it. Until then it is
// visible to its proposer and the reviewers only — the controller scopes every
// read, and decides edit/delete rights per record:
//   - update_contact (or root): edit any contact, approve/reject;
//   - delete_contact (or root): delete any contact;
//   - the proposer: edit or withdraw their own pending/rejected proposal.

router.get('/', getContacts);
router.get('/search', searchContacts);
router.get('/:id', getContactById);
router.post('/import', importContacts);
router.post('/', createContact);
router.patch('/:id/review', reviewContact);
router.put('/:id', updateContact);
router.delete('/:id', deleteContact);

export default router;
