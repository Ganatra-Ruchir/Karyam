"use client";

import React, { useState, useEffect } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useHasPermission } from '@/components/PermissionGuard';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";
import { IconButton } from "@/components/ui/icon-button";
import { SubmitButton } from "@/components/ui/submit-button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { getErrorMessage } from "@/lib/errorHandler";
import api from '@/lib/api';
import RoleTemplates from "@/components/admin/RoleTemplates";
import {
  Shield,
  Plus,
  Edit,
  Trash2,
  Search,
  Users,
  Key,
  ToggleLeft,
  ToggleRight,
  UserPlus,
  RefreshCw,
} from 'lucide-react';

interface Role {
  _id: string;
  name: string;
  description?: string;
  permissions: string[];
  isActive: boolean;
  createdAt: string;
  usersCount?: number;
}

interface Permission {
  _id: string;
  name: string;
  description?: string;
  category: string;
  isActive: boolean;
}

interface User {
  _id: string;
  name: string;
  email: string;
  role: string;
  roles?: { _id: string; name: string }[];
  customPermissions?: string[];
  status: string;
}

export default function RolesPermissionsTab() {
  const { user: currentUser } = useAuth();
  const confirm = useConfirm();
  const canManageRoles = useHasPermission('manage_roles');
  const isRoot = currentUser?.role === 'root';
  const [roles, setRoles] = useState<Role[]>([]);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [permissionSearch, setPermissionSearch] = useState('');
  const [activeTab, setActiveTab] = useState('roles');

  // Role form states
  const [roleDialog, setRoleDialog] = useState(false);
  const [editingRole, setEditingRole] = useState<Role | null>(null);
  const [roleFormData, setRoleFormData] = useState({ name: '', description: '', permissions: [] as string[] });

  // User permission assignment states
  const [assignDialog, setAssignDialog] = useState(false);
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [selectedRoleIds, setSelectedRoleIds] = useState<string[]>([]);
  const [userPermissionDialog, setUserPermissionDialog] = useState(false);
  const [userCustomPermissions, setUserCustomPermissions] = useState<string[]>([]);
  const [usersUnavailable, setUsersUnavailable] = useState(false);

  useEffect(() => {
    if (canManageRoles || isRoot) fetchData();
    else setLoading(false);
  }, [canManageRoles, isRoot]);

  // Settled independently: the user list needs view_users, which a role
  // manager may not hold, and its absence must not blank the roles editor.
  const fetchData = async () => {
    setLoading(true);
    try {
      const [rolesRes, permissionsRes, usersRes] = await Promise.allSettled([
        api.get('/rbac/roles'),
        api.get('/rbac/permissions'),
        api.get('/admin/users'),
      ]);
      if (rolesRes.status === 'fulfilled') {
        setRoles(rolesRes.value.data.roles || rolesRes.value.data || []);
      } else {
        toast({ title: "Error", description: "Failed to load roles", variant: "destructive" });
      }
      if (permissionsRes.status === 'fulfilled') {
        setPermissions(permissionsRes.value.data.permissions || permissionsRes.value.data || []);
      } else {
        toast({ title: "Error", description: "Failed to load the permission catalog", variant: "destructive" });
      }
      setUsersUnavailable(usersRes.status !== 'fulfilled');
      setUsers(usersRes.status === 'fulfilled' ? (usersRes.value.data.users || usersRes.value.data || []) : []);
    } finally {
      setLoading(false);
    }
  };

  // Deep link from a role's detail page: /dashboard/users?tab=roles&editRole=<id>.
  useEffect(() => {
    if (loading || roles.length === 0 || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const editRoleId = params.get('editRole');
    if (!editRoleId) return;
    const target = roles.find(r => r._id === editRoleId);
    params.delete('editRole');
    const query = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
    if (target) openEditRole(target);
    else toast({ title: "Role not found", description: "It may have been deleted.", variant: "destructive" });
  }, [loading, roles]);

  // Group permissions by category
  const permissionsByCategory = permissions.reduce((acc, perm) => {
    const cat = perm.category || 'Other';
    if (!acc[cat]) acc[cat] = [];
    acc[cat].push(perm);
    return acc;
  }, {} as Record<string, Permission[]>);

  // Role CRUD
  const handleCreateRole = async () => {
    try {
      await api.post('/rbac/roles', roleFormData);
      toast({ title: "Success", description: "Role created successfully" });
      setRoleDialog(false);
      setRoleFormData({ name: '', description: '', permissions: [] });
      fetchData();
    } catch (error: unknown) {
      toast({ title: "Error", description: getErrorMessage(error, "Failed to create role"), variant: "destructive" });
    }
  };

  const handleUpdateRole = async () => {
    if (!editingRole) return;
    try {
      await api.put(`/rbac/roles/${editingRole._id}`, roleFormData);
      toast({ title: "Success", description: "Role updated successfully" });
      setRoleDialog(false);
      setEditingRole(null);
      setRoleFormData({ name: '', description: '', permissions: [] });
      fetchData();
    } catch (error: unknown) {
      toast({ title: "Error", description: getErrorMessage(error, "Failed to update role"), variant: "destructive" });
    }
  };

  const handleDeleteRole = async (role: Role) => {
    const deleted = await confirm({
      title: `Delete the role "${role.name}"?`,
      description: 'This action cannot be undone and will remove this role from all assigned users.',
      confirmLabel: 'Delete role',
      destructive: true,
      onConfirm: () => api.delete(`/rbac/roles/${role._id}`),
    });
    if (!deleted) return;
    toast({ title: "Success", description: "Role deleted successfully" });
    fetchData();
  };

  const handleToggleRole = async (role: Role) => {
    if (role.isActive) {
      const ok = await confirm({
        title: `Deactivate the role "${role.name}"?`,
        description: 'Everyone who holds it loses its permissions until it is activated again.',
        confirmLabel: 'Deactivate role',
        destructive: true,
      });
      if (!ok) return;
    }
    try {
      await api.patch(`/rbac/roles/${role._id}/toggle-status`);
      toast({ title: "Success", description: `Role ${role.isActive ? 'deactivated' : 'activated'}` });
      fetchData();
    } catch (error: unknown) {
      toast({ title: "Error", description: getErrorMessage(error, "Failed to toggle role"), variant: "destructive" });
    }
  };

  // User role assignment
  const handleAssignRoles = async () => {
    if (!selectedUser) return;
    try {
      await api.put(`/rbac/users/${selectedUser._id}/roles`, { roleIds: selectedRoleIds });
      toast({ title: "Success", description: "Roles assigned successfully" });
      setAssignDialog(false);
      setSelectedUser(null);
      setSelectedRoleIds([]);
      fetchData();
    } catch (error: unknown) {
      toast({ title: "Error", description: getErrorMessage(error, "Failed to assign roles"), variant: "destructive" });
    }
  };

  // User custom permissions
  const handleSaveUserPermissions = async () => {
    if (!selectedUser) return;
    try {
      await api.put(`/rbac/users/${selectedUser._id}/permissions`, { permissions: userCustomPermissions });
      toast({ title: "Success", description: "Permissions updated successfully" });
      setUserPermissionDialog(false);
      setSelectedUser(null);
      setUserCustomPermissions([]);
      fetchData();
    } catch (error: unknown) {
      toast({ title: "Error", description: getErrorMessage(error, "Failed to update permissions"), variant: "destructive" });
    }
  };

  const openEditRole = (role: Role) => {
    setEditingRole(role);
    setRoleFormData({ name: role.name, description: role.description || '', permissions: role.permissions });
    setRoleDialog(true);
  };

  const openNewRole = () => {
    setEditingRole(null);
    setRoleFormData({ name: '', description: '', permissions: [] });
    setRoleDialog(true);
  };

  const openAssignRoles = (user: User) => {
    setSelectedUser(user);
    setSelectedRoleIds(user.roles?.map(r => r._id) || []);
    setAssignDialog(true);
  };

  const openUserPermissions = async (user: User) => {
    try {
      const res = await api.get(`/rbac/users/${user._id}/permissions`);
      // Editor targets customPermissions ONLY — role-derived perms are managed via the Roles tab.
      setUserCustomPermissions(Array.isArray(res.data.customPermissions) ? res.data.customPermissions : []);
      setSelectedUser(user);
      setUserPermissionDialog(true);
    } catch (error: unknown) {
      // Opening with an empty list would let a save wipe their real grants.
      toast({ title: "Error", description: getErrorMessage(error, "Could not load this user's permissions"), variant: "destructive" });
    }
  };

  const togglePermissionInForm = (permName: string) => {
    setRoleFormData(prev => ({
      ...prev,
      permissions: prev.permissions.includes(permName)
        ? prev.permissions.filter(p => p !== permName)
        : [...prev.permissions, permName]
    }));
  };

  const toggleUserPermission = (permName: string) => {
    setUserCustomPermissions(prev =>
      prev.includes(permName)
        ? prev.filter(p => p !== permName)
        : [...prev, permName]
    );
  };

  const filteredRoles = roles.filter(r =>
    r.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    (r.description || '').toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredUsers = users.filter(u =>
    u.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    u.email.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredPermissions = Object.entries(permissionsByCategory).reduce((acc, [cat, perms]) => {
    const filtered = perms.filter(p =>
      p.name.toLowerCase().includes(permissionSearch.toLowerCase()) ||
      (p.description || '').toLowerCase().includes(permissionSearch.toLowerCase())
    );
    if (filtered.length > 0) acc[cat] = filtered;
    return acc;
  }, {} as Record<string, Permission[]>);

  // Caller-grantable derivations — mirror the backend's superset rule so the UI
  // doesn't offer perms/roles the server will reject (CLAUDE.md §2).
  const callerPermSet = new Set<string>(currentUser?.permissions || []);
  const canGrantAnything = isRoot;
  const isGrantablePerm = (permName: string) => canGrantAnything || callerPermSet.has(permName);

  const grantablePermissionsByCategory = permissions
    .filter(p => isGrantablePerm(p.name))
    .reduce((acc, perm) => {
      const cat = perm.category || 'Other';
      if (!acc[cat]) acc[cat] = [];
      acc[cat].push(perm);
      return acc;
    }, {} as Record<string, Permission[]>);

  const filteredGrantablePermissions = Object.entries(grantablePermissionsByCategory).reduce((acc, [cat, perms]) => {
    const filtered = perms.filter(p =>
      p.name.toLowerCase().includes(permissionSearch.toLowerCase()) ||
      (p.description || '').toLowerCase().includes(permissionSearch.toLowerCase())
    );
    if (filtered.length > 0) acc[cat] = filtered;
    return acc;
  }, {} as Record<string, Permission[]>);

  const grantableRoles = roles.filter(r => {
    if (canGrantAnything) return true;
    return (r.permissions || []).every(p => callerPermSet.has(p));
  });

  if (!canManageRoles && !isRoot) {
    return (
      <div className="flex items-center justify-center h-[60vh]">
        <Card className="p-8 text-center">
          <Shield className="h-12 w-12 mx-auto text-muted-foreground mb-4" />
          <h2 className="text-xl font-semibold mb-2">Access Denied</h2>
          <p className="text-muted-foreground">You don&apos;t have permission to manage roles and permissions.</p>
        </Card>
      </div>
    );
  }

  return (
    <>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h2 className="text-2xl font-semibold">Roles & Permissions</h2>
            <p className="text-muted-foreground mt-1">Manage roles, permissions, and user access control</p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={fetchData} disabled={loading}>
              <RefreshCw className={`h-4 w-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
            <Button onClick={openNewRole}>
              <Plus className="h-4 w-4 mr-2" />
              Create Role
            </Button>
          </div>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card>
            <CardContent className="p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-muted-foreground">Total Roles</p>
                  <h3 className="text-2xl font-bold">{roles.length}</h3>
                </div>
                <Shield className="h-8 w-8 text-blue-600" />
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-muted-foreground">Total Permissions</p>
                  <h3 className="text-2xl font-bold">{permissions.length}</h3>
                </div>
                <Key className="h-8 w-8 text-orange-600" />
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-muted-foreground">Total Users</p>
                  <h3 className="text-2xl font-bold">{users.length}</h3>
                </div>
                <Users className="h-8 w-8 text-green-600" />
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Sub-Tabs */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
          <TabsList>
            <TabsTrigger value="roles">
              <Shield className="h-4 w-4 mr-2" />
              Roles
            </TabsTrigger>
            <TabsTrigger value="users">
              <Users className="h-4 w-4 mr-2" />
              User Assignments
            </TabsTrigger>
            <TabsTrigger value="permissions">
              <Key className="h-4 w-4 mr-2" />
              All Permissions
            </TabsTrigger>
          </TabsList>

          {/* Roles Tab */}
          <TabsContent value="roles" className="space-y-4">
            {/* Standard bundles first: most organisations should start from one. */}
            <RoleTemplates onApplied={fetchData} />
            <div className="flex items-center gap-4">
              <div className="relative flex-1 max-w-sm">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search roles..."
                  aria-label="Search roles"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-10"
                />
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {filteredRoles.map(role => (
                <Card key={role._id} className="hover:shadow-md transition-shadow">
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between">
                      <div>
                        <CardTitle className="text-lg">{role.name}</CardTitle>
                        <CardDescription className="mt-1">{role.description || 'No description'}</CardDescription>
                      </div>
                      <Badge variant={role.isActive ? "default" : "secondary"}>
                        {role.isActive ? 'Active' : 'Inactive'}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-muted-foreground">
                        {role.permissions.length} permissions
                      </span>
                      <div className="flex items-center gap-1">
                        <IconButton
                          label={role.isActive ? `Deactivate ${role.name}` : `Activate ${role.name}`}
                          icon={role.isActive ? <ToggleRight className="h-4 w-4 text-green-600" /> : <ToggleLeft className="h-4 w-4 text-muted-foreground" />}
                          onClick={() => handleToggleRole(role)}
                        />
                        <IconButton label={`Edit ${role.name}`} icon={<Edit className="h-4 w-4" />} onClick={() => openEditRole(role)} />
                        <IconButton label={`Delete ${role.name}`} icon={<Trash2 className="h-4 w-4 text-destructive" />} onClick={() => handleDeleteRole(role)} />
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>

            {filteredRoles.length === 0 && !loading && (
              <div className="text-center py-12 text-muted-foreground">
                <Shield className="h-12 w-12 mx-auto mb-4 opacity-50" />
                <p>No roles found</p>
              </div>
            )}
          </TabsContent>

          {/* User Assignments Tab */}
          <TabsContent value="users" className="space-y-4">
            {usersUnavailable && (
              <p className="text-sm text-muted-foreground">
                Assigning roles to people needs the &quot;View users&quot; permission as well; the user list could not be loaded.
              </p>
            )}
            <div className="flex items-center gap-4">
              <div className="relative flex-1 max-w-sm">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search users..."
                  aria-label="Search users"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-10"
                />
              </div>
            </div>

            <Card>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>User</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Assigned Roles</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredUsers.map(user => (
                    <TableRow key={user._id}>
                      <TableCell>
                        <div>
                          <p className="font-medium">{user.name}</p>
                          <p className="text-sm text-muted-foreground">{user.email}</p>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">{user.role}</Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {user.roles && user.roles.length > 0 ? (
                            user.roles.map(r => (
                              <Badge key={r._id} variant="secondary" className="text-xs">{r.name}</Badge>
                            ))
                          ) : (
                            <span className="text-sm text-muted-foreground">None</span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={user.status === 'active' ? 'default' : 'secondary'}>
                          {user.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1">
                          <Button variant="ghost" size="sm" onClick={() => openAssignRoles(user)}>
                            <UserPlus className="h-4 w-4 mr-1" />
                            Roles
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => openUserPermissions(user)}>
                            <Key className="h-4 w-4 mr-1" />
                            Permissions
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </TabsContent>

          {/* All Permissions Tab */}
          <TabsContent value="permissions" className="space-y-4">
            <div className="flex items-center gap-4">
              <div className="relative flex-1 max-w-sm">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search permissions..."
                  aria-label="Search permissions"
                  value={permissionSearch}
                  onChange={(e) => setPermissionSearch(e.target.value)}
                  className="pl-10"
                />
              </div>
            </div>

            <div className="space-y-6">
              {Object.entries(filteredPermissions).map(([category, perms]) => (
                <Card key={category}>
                  <CardHeader className="pb-3">
                    <CardTitle className="text-base">{category}</CardTitle>
                    <CardDescription>{perms.length} permissions</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                      {perms.map(perm => (
                        <div key={perm.name} className="flex items-center gap-2 p-2 rounded border">
                          <Key className="h-3 w-3 text-muted-foreground flex-shrink-0" />
                          <div className="min-w-0">
                            <p className="text-sm font-medium truncate">{perm.name}</p>
                            {perm.description && <p className="text-xs text-muted-foreground truncate">{perm.description}</p>}
                          </div>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </TabsContent>
        </Tabs>
      </div>

      {/* Create/Edit Role Dialog */}
      <Dialog open={roleDialog} onOpenChange={setRoleDialog}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingRole ? 'Edit Role' : 'Create New Role'}</DialogTitle>
            <DialogDescription>
              {editingRole ? 'Update role details and permissions' : 'Define a new role with specific permissions'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="role-name">Role Name</Label>
              <Input
                id="role-name"
                value={roleFormData.name}
                onChange={(e) => setRoleFormData(prev => ({ ...prev, name: e.target.value }))}
                placeholder="e.g. Project Manager"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="role-description">Description</Label>
              <Textarea
                id="role-description"
                value={roleFormData.description}
                onChange={(e) => setRoleFormData(prev => ({ ...prev, description: e.target.value }))}
                placeholder="Describe what this role can do..."
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="role-permission-search">Permissions ({roleFormData.permissions.length} selected)</Label>
              <Input
                id="role-permission-search"
                placeholder="Search permissions..."
                value={permissionSearch}
                onChange={(e) => setPermissionSearch(e.target.value)}
                className="mb-2"
              />
              {!isRoot && (
                <p className="text-xs text-muted-foreground">Only permissions you currently hold are listed.</p>
              )}
              <div className="max-h-[300px] overflow-y-auto border rounded-md p-3 space-y-4">
                {Object.entries(filteredGrantablePermissions).map(([category, perms]) => (
                  <div key={category}>
                    <h4 className="font-medium text-sm mb-2 text-muted-foreground">{category}</h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {perms.map(perm => (
                        <label key={perm.name} className="flex items-center gap-2 cursor-pointer p-1 rounded hover:bg-accent">
                          <Checkbox
                            checked={roleFormData.permissions.includes(perm.name)}
                            onCheckedChange={() => togglePermissionInForm(perm.name)}
                          />
                          <span className="text-sm">{perm.description || perm.name}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRoleDialog(false)}>Cancel</Button>
            <SubmitButton type="button" onClick={editingRole ? handleUpdateRole : handleCreateRole} disabled={!roleFormData.name} pendingText="Saving…">
              {editingRole ? 'Update Role' : 'Create Role'}
            </SubmitButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Assign Roles to User Dialog */}
      <Dialog open={assignDialog} onOpenChange={setAssignDialog}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Assign Roles</DialogTitle>
            <DialogDescription>
              Assign roles to {selectedUser?.name}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 max-h-[400px] overflow-y-auto">
            {!isRoot && grantableRoles.length < roles.filter(r => r.isActive).length && (
              <p className="text-xs text-muted-foreground">Only roles you can grant (whose permissions are a subset of yours) are listed.</p>
            )}
            {grantableRoles.filter(r => r.isActive).map(role => (
              <label key={role._id} className="flex items-center gap-3 p-3 rounded-lg border cursor-pointer hover:bg-accent">
                <Checkbox
                  checked={selectedRoleIds.includes(role._id)}
                  onCheckedChange={(checked) => {
                    setSelectedRoleIds(prev =>
                      checked ? [...prev, role._id] : prev.filter(id => id !== role._id)
                    );
                  }}
                />
                <div>
                  <p className="font-medium text-sm">{role.name}</p>
                  {role.description && <p className="text-xs text-muted-foreground">{role.description}</p>}
                </div>
              </label>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAssignDialog(false)}>Cancel</Button>
            <SubmitButton type="button" onClick={handleAssignRoles} pendingText="Saving…">Save Assignments</SubmitButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* User Custom Permissions Dialog */}
      <Dialog open={userPermissionDialog} onOpenChange={setUserPermissionDialog}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Manage Permissions</DialogTitle>
            <DialogDescription>
              Direct permissions for {selectedUser?.name}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Input
              placeholder="Search permissions..."
              aria-label="Search permissions"
              value={permissionSearch}
              onChange={(e) => setPermissionSearch(e.target.value)}
            />
            {!isRoot && (
              <p className="text-xs text-muted-foreground">Only permissions you currently hold are listed.</p>
            )}
            <div className="max-h-[400px] overflow-y-auto border rounded-md p-3 space-y-4">
              {Object.entries(filteredGrantablePermissions).map(([category, perms]) => (
                <div key={category}>
                  <h4 className="font-medium text-sm mb-2 text-muted-foreground">{category}</h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {perms.map(perm => (
                      <label key={perm.name} className="flex items-center gap-2 cursor-pointer p-1 rounded hover:bg-accent">
                        <Checkbox
                          checked={userCustomPermissions.includes(perm.name)}
                          onCheckedChange={() => toggleUserPermission(perm.name)}
                        />
                        <span className="text-sm">{perm.description || perm.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUserPermissionDialog(false)}>Cancel</Button>
            <SubmitButton type="button" onClick={handleSaveUserPermissions} pendingText="Saving…">Save Permissions</SubmitButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
