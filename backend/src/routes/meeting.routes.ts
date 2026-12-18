// path: backend/src/routes/meeting.routes.ts
import { Router } from 'express';
import {
  getMeetings,
  getMeetingById,
  createMeeting,
  updateMeeting,
  completeMeeting,
  cancelMeeting,
  respondToMeeting,
} from '../controllers/meetingController';
import { peoplePickerHandler } from '../services/peopleDirectory';
import { protect } from '../middleware/auth.middleware';
import { validateObjectId } from '../middleware/validation.middleware';

const router = Router();

router.use(protect);

// Reads are scoped in the controller to the caller's own meetings unless they
// hold `view_all_meetings`. Gating the route would stop team members seeing the
// meetings they are in — which the requirement explicitly wants them to.
router.get('/', getMeetings);

// Anyone who can book a meeting must be able to invite colleagues: a narrow
// picker (active accounts; id, name, email) rather than the user directory.
router.get('/people', peoplePickerHandler);

router.get('/:id', validateObjectId(), getMeetingById);

// Any team member may put a meeting in the calendar. The organiser is always
// the caller (see createMeeting), so this only ever creates their own entry.
router.post('/', createMeeting);

// Organiser-or-manage_all_meetings is enforced in the controller; a participant
// who is not the organiser can respond but not edit, complete or cancel.
router.put('/:id', validateObjectId(), updateMeeting);
router.patch('/:id/complete', validateObjectId(), completeMeeting);
router.patch('/:id/cancel', validateObjectId(), cancelMeeting);
router.patch('/:id/respond', validateObjectId(), respondToMeeting);

export default router;
