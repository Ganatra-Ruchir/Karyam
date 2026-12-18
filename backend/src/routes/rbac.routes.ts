import express from 'express';
import {
  getRoles,
  getAssignableRoles,
  getRoleById,
  createRole,
  getRoleTemplates,
  applyRoleTemplate,
  updateRole,
  deleteRole,
  getPermissions,
  createPermission,
  assignRolesToUser,
  getUserPermissions,
  toggleRoleStatus,
  assignPermissionsToUser
} from '../controllers/rbacController';
import { authenticateToken } from '../middleware/auth.middleware';

const router = express.Router();

// Every handler checks its own permission (manage_roles, or self for reads of
// your own permission set), so this router only authenticates.
router.use(authenticateToken);

// Static paths are declared before '/roles/:roleId' — Express matches in
// order, and 'templates' / 'assignable' would otherwise be read as a role id.
router.get('/roles/templates', getRoleTemplates);
router.post('/roles/templates/apply', applyRoleTemplate);
router.get('/roles/assignable', getAssignableRoles);

router.get('/roles', getRoles);
router.get('/roles/:roleId', getRoleById);
router.post('/roles', createRole);
router.put('/roles/:roleId', updateRole);
router.delete('/roles/:roleId', deleteRole);
router.patch('/roles/:roleId/toggle-status', toggleRoleStatus);

router.get('/permissions', getPermissions);
router.post('/permissions', createPermission);

router.put('/users/:userId/roles', assignRolesToUser);
router.put('/users/:userId/permissions', assignPermissionsToUser);
router.get('/users/:userId/permissions', getUserPermissions);

export default router;
