//path: backend/src/routes/project.routes.ts

import { Router } from 'express';
import {
  getAllProjects,
  getProjectById,
  createProject,
  updateProject,
  deleteProject,
  getProjectTasks,
  getProjectStats,
  getProjectTimeline,
  updateProjectStatus,
  getProjectFeedback,
  addProjectFeedback,
  updateProjectFeedback,
  deleteProjectFeedback,
  uploadProjectFile,
  deleteProjectFile,
  updateProjectFile,
  unarchiveProject,
  archiveProject,
  downloadProjectFile,
  requireExistingProject,
  acceptProjectFile
} from '../controllers/projectController';
import { authenticateToken } from '../middleware/auth.middleware';
import {
  validateObjectId,
  validateRequiredFields,
  validateProjectStatus,
  validatePriority,
  validateDateRange
} from '../middleware/validation.middleware';
import { requirePermission } from '../middleware/rbac.middleware';
import { createTask } from '../controllers/taskController';
import { taskCreationLimiter } from '../middleware/rateLimit.middleware';
import { enforceTaskSubmissionWindow } from '../middleware/taskSubmissionWindow.middleware';

const router = Router();

router.use(authenticateToken);

router.get('/stats', getProjectStats);
router.get('/', getAllProjects);
router.get('/:id', validateObjectId(), getProjectById);
// `endDate` is deliberately absent from the required list: an ongoing project
// has no committed end date. createProject enforces the real rule — an end date
// unless the project is explicitly marked ongoing.
router.post('/',
  validateRequiredFields(['name', 'description', 'startDate', 'manager']),
  validateProjectStatus,
  validatePriority,
  validateDateRange,
  requirePermission('create_project'),
  createProject
);
router.put('/:id', 
  validateObjectId(),
  validateProjectStatus,
  validatePriority,
  validateDateRange,
  requirePermission('update_project'),
  updateProject
);
router.delete('/:id', validateObjectId(), requirePermission('delete_project'), deleteProject);
router.get('/:id/tasks', validateObjectId(), requirePermission('view_tasks'), getProjectTasks);
// A project task is an ordinary task with its project fixed by the URL. It goes
// through the same createTask path as POST /tasks — assign_tasks, no self-
// assignment, project-team membership, capacity, the monthly freeze, the
// default reviewer, server-set assignedBy — instead of a parallel handler that
// skipped all of it (WORK-02). Editing and deleting go through /tasks/:id,
// which enforce ownership; the project-scoped PUT/DELETE wrote raw bodies.
router.post('/:id/tasks',
  validateObjectId(),
  (req, _res, next) => {
    req.body = { ...(req.body || {}), project: req.params.id, taskType: 'project' };
    next();
  },
  taskCreationLimiter,
  enforceTaskSubmissionWindow,
  validateRequiredFields(['title', 'assignedTo']),
  validatePriority,
  createTask
);
router.get('/:id/timeline', validateObjectId(), getProjectTimeline);
router.patch('/:id/status', 
  validateObjectId(),
  validateRequiredFields(['status']),
  validateProjectStatus,
  requirePermission('update_project'),
  updateProjectStatus
);
router.patch('/:id/unarchive',
  validateObjectId(),
  requirePermission('archive_project'),
  unarchiveProject
);

// Feedback Routes
router.get('/:id/feedback', validateObjectId(), getProjectFeedback);
router.post('/:id/feedback',
  validateObjectId(),
  validateRequiredFields(['rating']),
  addProjectFeedback
);
router.patch('/:id/feedback/:feedbackId',
  validateObjectId('id'),
  validateObjectId('feedbackId'),
  updateProjectFeedback
);
router.delete('/:id/feedback/:feedbackId',
  validateObjectId('id'),
  validateObjectId('feedbackId'),
  deleteProjectFeedback
);

// Project File Routes. Permission and existence are checked before multer runs,
// so a caller who may not upload never gets a file written to disk.
router.post('/:id/files',
  validateObjectId(),
  requirePermission('update_project'),
  requireExistingProject,
  acceptProjectFile,
  uploadProjectFile
);
// Project files are not served statically; reading one goes through the
// project's own access check.
router.get('/:id/files/:fileId/download',
  validateObjectId('id'),
  validateObjectId('fileId'),
  downloadProjectFile
);
router.patch('/:id/files/:fileId',
  validateObjectId('id'),
  validateObjectId('fileId'),
  requirePermission('update_project'),
  updateProjectFile
);
router.delete('/:id/files/:fileId',
  validateObjectId('id'),
  validateObjectId('fileId'),
  requirePermission('update_project'),
  deleteProjectFile
);

// Archive Routes
router.patch('/:id/archive',
  validateObjectId(),
  requirePermission('archive_project'),
  archiveProject
);

export default router;