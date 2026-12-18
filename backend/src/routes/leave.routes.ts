import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import {
  getAllLeaves,
  getMyLeaves,
  createLeave,
  createSOSLeave,
  previewLeave,
  updateLeaveStatus,
  getPendingLeaveApprovals,
  getLeaveBalance,
  getAllLeaveBalances,
  processYearEndCarryForward,
  runMonthlyAccrual,
  getHolidayCalendar,
  cancelLeave,
  addLeaveDocument,
  downloadLeaveDocument,
  removeLeaveDocument,
  getTeamCalendar,
  handleSlackAction,
  handleTeamsAction,
  addComment,
  addHandoverTask,
  updateTaskStatus,
  setOutOfOffice,
  detectSandwichLeaves,
  getLeaveCalendarView,
  getTeamLeaveVisibility,
  getLeaveStats,
} from '../controllers/leaveController';
import { createCompOff, getCompOffsForMember, updateCompOffStatus } from '../controllers/compOffController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission } from '../middleware/rbac.middleware';

const router = Router();

router.use(protect);

const LEAVE_DOCUMENT_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];
const documentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (LEAVE_DOCUMENT_TYPES.includes(file.mimetype) && /\.(pdf|jpe?g|png)$/i.test(file.originalname)) cb(null, true);
    else cb(new Error('Only PDF, JPG or PNG files are accepted'));
  },
}).single('file');

const handleDocumentUpload = (req: Request, res: Response, next: NextFunction) => {
  documentUpload(req, res, (err: any) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({
        message: err.code === 'LIMIT_FILE_SIZE' ? 'The file must be 5 MB or smaller' : `Upload error: ${err.message}`,
      });
    }
    return res.status(415).json({ message: err.message || 'Unsupported file type' });
  });
};

// Reads are scoped in the handlers: your own leave, your reports', or the
// organisation's with an org-wide leave permission. Deciding is for the
// workflow's approver (the member's manager) or an org-wide leave approver.
router.get('/my-leaves', getMyLeaves);
router.get('/stats', getLeaveStats);
router.get('/preview', previewLeave);
router.get('/pending-approvals', getPendingLeaveApprovals);
router.get('/', getAllLeaves);
router.post('/', createLeave);
router.post('/sos', createSOSLeave);
router.get('/team-calendar', getTeamCalendar);
router.get('/calendar-view', getLeaveCalendarView);
router.get('/team-visibility', getTeamLeaveVisibility);
router.get('/detect-sandwich', detectSandwichLeaves);
router.post('/slack-action', requirePermission('approve_leave'), handleSlackAction);
router.post('/:id/teams-action', requirePermission('approve_leave'), handleTeamsAction);
router.get('/balances', getAllLeaveBalances);
router.get('/balance/:teamMemberId', getLeaveBalance);
router.post('/carry-forward', requirePermission('adjust_leave_balance'), processYearEndCarryForward);
router.post('/monthly-accrual', requirePermission('adjust_leave_balance'), runMonthlyAccrual);
router.get('/holidays', getHolidayCalendar);
router.get('/compoff/:teamMemberId', getCompOffsForMember);
router.post('/compoff', createCompOff);
router.put('/compoff/:id/status', updateCompOffStatus);
router.put('/:id/status', updateLeaveStatus);
router.patch('/:id/cancel', cancelLeave);
router.post('/:id/documents', handleDocumentUpload, addLeaveDocument);
router.get('/:id/documents/:fileId', downloadLeaveDocument);
router.delete('/:id/documents/:docIndex', removeLeaveDocument);
router.post('/:id/comments', addComment);
router.post('/:id/handover-tasks', addHandoverTask);
router.patch('/:id/tasks/:taskIndex', updateTaskStatus);
router.patch('/:id/out-of-office', setOutOfOffice);

export default router;
