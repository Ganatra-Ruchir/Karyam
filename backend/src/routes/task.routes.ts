// path: backend/src/routes/task.routes.ts
import { Router } from 'express';
import {
  getAllTasks,
  getTaskById,
  createTask,
  updateTask,
  deleteTask,
  addTaskComment,
  getTaskTimeline,
  addTimelineEntry,
  updateTaskStatus,
  getTaskStats,
  getTaskSubmissionWindow,
  addTaskAttachment,
  deleteTaskAttachment,
  uploadTaskAttachmentFile,
  downloadTaskAttachment,
  taskAttachmentUploadMiddleware,
  addChecklistItem,
  updateChecklistItem,
  deleteChecklistItem,
  startTimer,
  stopTimer,
  getSubTasks,
  createSubTask,
  getTaskFeedback,
  addTaskFeedback,
  updateTaskFeedback,
  deleteTaskFeedback,
  requestTaskRework,
  addTaskDelay,
  unarchiveTask,
  setTaskReviewer,
  getTasksAwaitingMyReview,
  getMyWorkAwaitingDecision
} from '../controllers/taskController';
import { authenticateToken } from '../middleware/auth.middleware';
import {
  validateObjectId,
  validateRequiredFields,
  validateTaskStatus,
  validatePriority
} from '../middleware/validation.middleware';
import { sanitizeInput } from '../middleware/sanitize.middleware';
import { taskCreationLimiter, commentLimiter } from '../middleware/rateLimit.middleware';
import { enforceTaskSubmissionWindow } from '../middleware/taskSubmissionWindow.middleware';

const router = Router();

router.use(authenticateToken);
router.use(sanitizeInput);

// Static routes must come before parameterized routes
router.get('/stats', getTaskStats);
router.get('/submission-window', getTaskSubmissionWindow);
// The review queue. Declared here, above '/:id': Express matches in order, so
// leaving it further down meant every request for it was answered by the
// parameterised route as "invalid task id" — which is why a named reviewer had
// no queue to act from.
router.get('/awaiting-review', getTasksAwaitingMyReview);
// The other side of it: this caller's own work sitting in review. Above
// '/:id' for the same reason as the line above.
router.get('/awaiting-decision', getMyWorkAwaitingDecision);

// All users can view their own tasks
router.get('/', getAllTasks);
router.get('/:id', validateObjectId(), getTaskById);

// Task creation - users can create self-assigned tasks or assign if they have permission
// Every write below is additionally gated by the monthly submission window; only
// holders of `override_task_submission_deadline` may write during the freeze.
router.post('/',
  taskCreationLimiter,
  enforceTaskSubmissionWindow,
  validateRequiredFields(['title', 'assignedTo', 'taskType']),
  validateTaskStatus,
  validatePriority,
  createTask
);

// Task updates - assigned user or creator can update
router.put('/:id',
  validateObjectId(),
  enforceTaskSubmissionWindow,
  validateTaskStatus,
  validatePriority,
  updateTask
);

// Task deletion - only creator or admin can delete
router.delete('/:id', validateObjectId(), enforceTaskSubmissionWindow, deleteTask);

// Comments - assigned user or creator can comment
router.post('/:id/comments',
  validateObjectId(),
  commentLimiter,
  validateRequiredFields(['comment']),
  addTaskComment
);

// Timeline
router.get('/:id/timeline', validateObjectId(), getTaskTimeline);
router.post('/:id/timeline',
  validateObjectId(),
  validateRequiredFields(['type', 'description']),
  addTimelineEntry
);

// Status update - assigned user can update status
router.patch('/:id/status',
  validateObjectId(),
  enforceTaskSubmissionWindow,
  validateRequiredFields(['status']),
  validateTaskStatus,
  updateTaskStatus
);
router.post('/:id/delay',
  validateObjectId(),
  validateRequiredFields(['reason', 'status']),
  addTaskDelay
);
router.patch('/:id/unarchive',
  validateObjectId(),
  unarchiveTask
);

// Attachments - assigned user or creator can add/delete
// A task's output may be a file, a link, or both, so there are two creation
// paths and neither excludes the other:
//   POST /:id/attachments        → a link (url required, name optional)
//   POST /:id/attachments/upload → multipart/form-data with "file" field (GridFS)
// Download:
//   GET  /attachments/:fileId/download → streams GridFS file with attachment disposition
//
// `size` used to be required here. A link has no byte count and cannot invent
// one, so every link-only submission was refused before reaching the handler.
// `name` is optional too: an unnamed link is labelled with its host.
router.post('/:id/attachments',
  validateObjectId(),
  enforceTaskSubmissionWindow,
  validateRequiredFields(['url']),
  addTaskAttachment
);

router.post('/:id/attachments/upload',
  validateObjectId(),
  enforceTaskSubmissionWindow,
  taskAttachmentUploadMiddleware,
  uploadTaskAttachmentFile
);

router.get('/attachments/:fileId/download',
  downloadTaskAttachment
);

router.delete('/:id/attachments/:attachmentId',
  validateObjectId(),
  enforceTaskSubmissionWindow,
  deleteTaskAttachment
);

// Checklist
router.post('/:id/checklist', validateObjectId(), enforceTaskSubmissionWindow, validateRequiredFields(['title']), addChecklistItem);
router.patch('/:id/checklist/:itemId', validateObjectId(), enforceTaskSubmissionWindow, updateChecklistItem);
router.delete('/:id/checklist/:itemId', validateObjectId(), enforceTaskSubmissionWindow, deleteChecklistItem);

// Timer
router.post('/:id/timer/start', validateObjectId(), startTimer);
router.post('/:id/timer/stop', validateObjectId(), stopTimer);

// Sub-tasks
router.get('/:id/subtasks', validateObjectId(), getSubTasks);
router.post('/:id/subtasks',
  validateObjectId(),
  taskCreationLimiter,
  enforceTaskSubmissionWindow,
  validateRequiredFields(['title', 'assignedTo']),
  createSubTask
);

// Feedback — full CRUD
router.get('/:taskId/feedback', validateObjectId('taskId'), getTaskFeedback);
router.post('/:taskId/feedback',
  validateObjectId('taskId'),
  validateRequiredFields(['rating']),
  addTaskFeedback
);
router.patch('/:taskId/feedback/:feedbackId',
  validateObjectId('taskId'),
  validateObjectId('feedbackId'),
  updateTaskFeedback
);
router.delete('/:taskId/feedback/:feedbackId',
  validateObjectId('taskId'),
  validateObjectId('feedbackId'),
  deleteTaskFeedback
);

// Reviewer management. Not gated by the monthly submission window: review must
// continue during the freeze. (The review queue itself is declared near the top,
// where it is not shadowed by '/:id'.)
router.patch('/:id/reviewer', validateObjectId(), setTaskReviewer);

// Review — reject / request rework. The approve half is POST /:taskId/feedback,
// which already requires a 1-5 rating and finalises the task. Deliberately NOT
// gated by the monthly submission window: review must continue during the freeze.
router.post('/:taskId/rework',
  validateObjectId('taskId'),
  validateRequiredFields(['reason']),
  requestTaskRework
);

export default router;