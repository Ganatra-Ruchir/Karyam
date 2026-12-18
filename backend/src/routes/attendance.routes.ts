import { Router } from 'express';
import {
  getAllAttendance,
  getAttendanceById,
  checkIn,
  checkOut,
  getAttendanceStats,
  getTodayStats,
  markAttendance,
  updateAttendance,
  deleteAttendance,
  approveAttendance,
  rejectAttendance,
  resolveAttendanceReview,
  getPendingApprovals,
  getAttendanceExceptions,
  decideAttendanceException,
  getAttendanceSettings,
  getAttendanceLocations,
  updateAttendanceLocations,
  getMyAttendance,
  getMyToday,
} from '../controllers/attendanceController';
import {
  cancelRegularization,
  createRegularization,
  decideRegularization,
  listRegularizations,
} from '../controllers/attendanceRegularizationController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';
import { validateObjectId } from '../middleware/validation.middleware';

const router = Router();

router.use(protect);

// Reads are scoped in the handlers: your own days, your reports', or everyone's
// with an organisation-wide attendance permission. Decisions belong to the
// member's manager or an organisation-wide approver and are checked in the
// handler, so a manager without approve_attendance can still decide for
// their own team — and nobody decides their own day.
router.get('/settings', getAttendanceSettings);
router.get('/locations', getAttendanceLocations);
router.put('/locations', requirePermission('update_attendance'), updateAttendanceLocations);
router.get('/my-attendance', getMyAttendance);
router.get('/today', getMyToday);
router.get('/stats', getAttendanceStats);
router.get('/today-stats', getTodayStats);
router.get('/pending-approvals', getPendingApprovals);
router.get('/exceptions', getAttendanceExceptions);

router.post('/regularizations', createRegularization);
router.get('/regularizations', listRegularizations);
router.patch('/regularizations/:id/decision', decideRegularization);
router.patch('/regularizations/:id/cancel', cancelRegularization);

router.get('/', getAllAttendance);
router.post('/checkin', checkIn);
router.post('/checkout', checkOut);
router.post('/mark', requirePermission('create_attendance'), markAttendance);

router.get('/:id', validateObjectId(), getAttendanceById);
router.patch('/:id/exceptions/:index', validateObjectId(), decideAttendanceException);
router.put('/:id', validateObjectId(), requirePermission('update_attendance'), updateAttendance);
router.patch('/:id/approve', validateObjectId(), approveAttendance);
router.patch('/:id/reject', validateObjectId(), rejectAttendance);
router.patch('/:id/resolve-review', validateObjectId(), resolveAttendanceReview);
router.delete('/:id', validateObjectId(), requirePermission('delete_attendance'), deleteAttendance);

export default router;
