"use client";
import { authFetch, throwIfFailed } from '@/lib/api/authFetch';

import React, { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { useAuth, UserRole } from '@/contexts/AuthContext';
import { useHasPermission } from '@/components/PermissionGuard';
import RolesPermissionsTab from './RolesPermissionsTab';
import SignupApprovalsTab from './SignupApprovalsTab';
import signupApprovalAPI from '@/lib/api/signupApprovalAPI';
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { IconButton } from "@/components/ui/icon-button";
import { SubmitButton } from "@/components/ui/submit-button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { formatDate, formatDateTime, formatRelative, todayInputValue } from "@/lib/format";
import { downloadCsv, toCsv } from "@/lib/csvExport";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Checkbox } from "@/components/ui/checkbox";
import { getAuthToken } from '@/lib/secureStorage';
import api from '@/lib/api';
import {
  UserPlus,
  Shield,
  RefreshCw,
  Search,
  FileText,
  Edit,
  Trash2,
  Key,
  Lock,
  MoreVertical,
  Download,
  Upload,
  Filter,
  Users,
  Activity,
  CheckCircle2,
  XCircle,
  Clock,
  Mail,
  Calendar,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Save,
  Star,
  X,
  MonitorSmartphone,
  ShieldCheck,
} from "lucide-react";

interface User {
  _id: string;
  name: string;
  email: string;
  role: UserRole;
  roleName?: string;
  roles?: Role[];
  createdAt: string;
  status?: string;
}

interface Permission {
  _id: string;
  name: string;
  description: string;
  category: string;
}

interface Role {
  _id: string;
  name: string;
  description: string;
  permissions: string[];
  isActive: boolean;
}

/** Message from an axios or fetch failure, for a toast. */
const errorText = (error: unknown, fallback: string): string => {
  const e = error as { response?: { data?: { message?: string } }; message?: string };
  return e?.response?.data?.message || e?.message || fallback;
};

const UserManagement = () => {
  const { user: currentUser } = useAuth();
  const confirm = useConfirm();
  const router = useRouter();
  const canViewUsers = useHasPermission('view_users');
  const canManageRoles = useHasPermission('manage_roles');
  const canApproveSignups = useHasPermission('approve_signups');
  const canCreateUsers = useHasPermission('create_user');
  const canUpdateUsers = useHasPermission('update_user');
  const canDeleteUsers = useHasPermission('delete_user');
  const canResetPasswords = useHasPermission('change_user_passwords');
  const isRootUser = currentUser?.role === 'root';
  const canAdministerUsers = canUpdateUsers || canDeleteUsers || canResetPasswords || isRootUser;
  const canSeeUsersTab = canViewUsers || isRootUser;
  const canSeeRolesTab = canManageRoles || isRootUser;
  const canSeeApprovalsTab = canApproveSignups || isRootUser;
  const hasAnyAccess = canSeeUsersTab || canSeeRolesTab || canSeeApprovalsTab;
  const [pageTab, setPageTab] = useState<'users' | 'roles' | 'approvals'>(() => {
    const fromQuery = typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('tab')
      : null;
    if (fromQuery === 'roles') return 'roles';
    if (fromQuery === 'approvals') return 'approvals';
    if (fromQuery === 'users') return 'users';
    // Auto-pick: if user can't see Users tab but can see Roles, land on Roles.
    if (!canViewUsers && !isRootUser && (canManageRoles || isRootUser)) return 'roles';
    return 'users';
  });
  // Badge on the tab. Polled on mount and refreshed after every decision so an
  // approver can see there is something waiting without opening the tab.
  const [pendingSignupCount, setPendingSignupCount] = useState(0);
  const [users, setUsers] = useState<User[]>([]);
  const [filteredUsers, setFilteredUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState(() =>
    typeof window !== 'undefined' ? localStorage.getItem('usersSearchQuery') || '' : ''
  );
  const [activeTab, setActiveTab] = useState('all');
  const [viewMode, setViewMode] = useState<'grid' | 'table' | 'list'>(() => {
    if (typeof window !== 'undefined') {
      return (localStorage.getItem('usersViewMode') as 'grid' | 'table' | 'list') || 'grid';
    }
    return 'grid';
  });
  const [sortBy, setSortBy] = useState<'name' | 'email' | 'role' | 'date'>('name');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(25);
  const [advancedSearchOpen, setAdvancedSearchOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('active');
  const [dateFilter, setDateFilter] = useState<{ from: string; to: string }>({ from: '', to: '' });
  const [savedFilters, setSavedFilters] = useState<any[]>([]);
  const [filterName, setFilterName] = useState('');
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [bulkRoleDialogOpen, setBulkRoleDialogOpen] = useState(false);
  const [bulkRoleId, setBulkRoleId] = useState('');
  const [passwordDialog, setPasswordDialog] = useState(false);
  const [selectedUserForPassword, setSelectedUserForPassword] = useState<User | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [roles, setRoles] = useState<Role[]>([]);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [selectedUserForRoles, setSelectedUserForRoles] = useState<User | null>(null);
  const [selectedRoleIds, setSelectedRoleIds] = useState<string[]>([]);
  const [assignRoleDialog, setAssignRoleDialog] = useState(false);
  const [permissionSearch, setPermissionSearch] = useState('');
  const [permissionDialog, setPermissionDialog] = useState(false);
  const [selectedUserForPermissions, setSelectedUserForPermissions] = useState<User | null>(null);
  const [userCustomPermissions, setUserCustomPermissions] = useState<string[]>([]);
  const [viewUserDialog, setViewUserDialog] = useState(false);
  const [selectedUserForView, setSelectedUserForView] = useState<User | null>(null);
  const [sessionDialogOpen, setSessionDialogOpen] = useState(false);
  const [selectedUserForSessions, setSelectedUserForSessions] = useState<User | null>(null);
  const [userSessions, setUserSessions] = useState<any[]>([]);
  const [passwordSaving, setPasswordSaving] = useState(false);
  // Confirmation targets — AlertDialogs instead of window.confirm.
  const [userToDeactivate, setUserToDeactivate] = useState<{ id: string; name: string } | null>(null);
  const [statusTarget, setStatusTarget] = useState<User | null>(null);
  const [mfaResetTarget, setMfaResetTarget] = useState<User | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [actionInFlight, setActionInFlight] = useState(false);

  // Fetch all users
  const fetchUsers = async () => {
    try {
      setLoading(true);
      const response = await authFetch(`${process.env.NEXT_PUBLIC_API_URL}/api/auth/users?includeInactive=true`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${getAuthToken()}`
        }
      });

      if (!response.ok) {
        throw new Error('Failed to fetch users');
      }

      const data = await response.json();
      if (data.success) {
        setUsers(data.users);
        setFilteredUsers(data.users);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to fetch users');
      toast({
        title: "Error",
        description: err.message || 'Failed to fetch users',
        variant: "destructive"
      });
    } finally {
      setLoading(false);
    }
  };

  // Give a user a role. Access comes only from Role documents, so the value is
  // always a role id and the RBAC endpoint applies the superset rule.
  const handleRoleChange = async (userId: string, roleId: string) => {
    if (!roleId) return;
    const target = users.find(u => u._id === userId);
    const dropped = (target?.roles ?? []).filter(r => r._id !== roleId).map(r => r.name);
    if (dropped.length > 0) {
      const next = roles.find(r => r._id === roleId)?.name ?? 'the selected role';
      const ok = await confirm({
        title: `Replace ${target?.name ?? 'this user'}'s roles?`,
        description: `They will hold only ${next}. ${dropped.join(', ')} ${dropped.length === 1 ? 'is' : 'are'} removed. Use Manage roles to keep several.`,
        confirmLabel: 'Replace roles',
        destructive: true,
      });
      if (!ok) return;
    }
    try {
      setError(null);
      await api.put(`/rbac/users/${userId}/roles`, { roleIds: [roleId] });
      fetchUsers();
      toast({ title: "Success", description: "User role updated successfully" });
    } catch (err: unknown) {
      const message = errorText(err, 'Failed to update user role');
      setError(message);
      toast({ title: "Error", description: message, variant: "destructive" });
    }
  };

  // Filter users based on search query and active tab
  useEffect(() => {
    let result = users;

    // Filter by search query
    if (searchQuery) {
      result = result.filter(user =>
        user.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        user.email.toLowerCase().includes(searchQuery.toLowerCase())
      );
    }

    // Filter by role tab
    if (activeTab !== 'all') {
      result = result.filter(user => user.role === activeTab);
    }

    // Filter by status
    if (statusFilter !== 'all') {
      result = result.filter(user =>
        statusFilter === 'active' ? user.status !== 'inactive' : user.status === 'inactive'
      );
    }

    // Filter by date range
    if (dateFilter.from) {
      result = result.filter(user => new Date(user.createdAt) >= new Date(dateFilter.from));
    }
    if (dateFilter.to) {
      result = result.filter(user => new Date(user.createdAt) <= new Date(dateFilter.to));
    }

    // Sort users
    result.sort((a, b) => {
      let comparison = 0;
      switch (sortBy) {
        case 'name':
          comparison = a.name.localeCompare(b.name);
          break;
        case 'email':
          comparison = a.email.localeCompare(b.email);
          break;
        case 'role':
          comparison = getRoleDisplayName(a).localeCompare(getRoleDisplayName(b));
          break;
        case 'date':
          comparison = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
          break;
      }
      return sortOrder === 'asc' ? comparison : -comparison;
    });

    setFilteredUsers(result);
    if (typeof window !== 'undefined') localStorage.setItem('usersSearchQuery', searchQuery)
  }, [searchQuery, activeTab, users, sortBy, sortOrder, statusFilter, dateFilter]);

  // Stable by design: the approvals tab holds on to this and re-runs its own
  // fetch whenever the reference changes, so an unmemoised one would loop.
  const fetchRoles = useCallback(async () => {
    try {
      const response = await api.get('/rbac/roles');
      setRoles(response.data);
    } catch (error: unknown) {
      // Listing roles needs manage_roles; for anyone else the refusal is expected.
      if ((error as { response?: { status?: number } })?.response?.status !== 403) {
        toast({ title: "Could not load roles", description: errorText(error, "The role list is unavailable."), variant: "destructive" });
      }
    }
  }, []);

  // The Roles tab keeps its own copy of the role list and creates roles there,
  // so the array held here goes stale the moment one is added. The approve
  // dialog reads this array, which is why a freshly created role could not be
  // picked without reloading the page. Re-read it on the way into the tab.
  useEffect(() => {
    if (pageTab === 'approvals') fetchRoles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageTab]);

  const fetchPendingSignupCount = useCallback(async () => {
    if (!canSeeApprovalsTab) return;
    try {
      setPendingSignupCount(await signupApprovalAPI.count());
    } catch { /* badge is decorative — a failure must not disturb the page */ }
  }, [canSeeApprovalsTab]);

  useEffect(() => { fetchPendingSignupCount(); }, [fetchPendingSignupCount]);

  const fetchPermissions = async () => {
    try {
      const response = await api.get('/rbac/permissions');
      setPermissions(response.data);
    } catch (error: unknown) {
      toast({ title: "Could not load permissions", description: errorText(error, "The permission list is unavailable."), variant: "destructive" });
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUserForPassword || passwordSaving) return;
    setPasswordSaving(true);
    try {
      const response = await authFetch(`${process.env.NEXT_PUBLIC_API_URL}/api/auth/users/${selectedUserForPassword._id}/password`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${getAuthToken()}`
        },
        body: JSON.stringify({ password: newPassword })
      });
      await throwIfFailed(response, 'Failed to change password');
      setPasswordDialog(false);
      setNewPassword('');
      toast({ title: "Password reset", description: `${selectedUserForPassword.name} is signed out everywhere and must choose a new password at next sign-in.` });
    } catch (error: unknown) {
      toast({ title: "Error", description: errorText(error, "Failed to change password"), variant: "destructive" });
    } finally {
      setPasswordSaving(false);
    }
  };

  const handleDeleteUser = (userId: string, userName: string) => {
    setUserToDeactivate({ id: userId, name: userName });
  };

  const confirmDeactivateUser = async () => {
    if (!userToDeactivate) return;
    setActionInFlight(true);
    try {
      const response = await authFetch(`${process.env.NEXT_PUBLIC_API_URL}/api/auth/users/${userToDeactivate.id}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${getAuthToken()}`
        }
      });
      await throwIfFailed(response, 'Failed to deactivate user');
      fetchUsers();
      toast({ title: "Success", description: `${userToDeactivate.name} was deactivated` });
      setUserToDeactivate(null);
    } catch (error: unknown) {
      toast({ title: "Error", description: errorText(error, "Failed to deactivate user"), variant: "destructive" });
    } finally {
      setActionInFlight(false);
    }
  };

  // Activate or deactivate through the user endpoint, which revokes access on
  // deactivation and refuses signup requests (those belong to the approval queue).
  const confirmStatusChange = async () => {
    if (!statusTarget) return;
    const next = statusTarget.status === 'inactive' ? 'active' : 'inactive';
    setActionInFlight(true);
    try {
      await api.put(`/users/${statusTarget._id}`, { status: next });
      fetchUsers();
      toast({ title: "Success", description: `${statusTarget.name} is now ${next}` });
      setStatusTarget(null);
    } catch (error: unknown) {
      toast({ title: "Error", description: errorText(error, "Failed to change status"), variant: "destructive" });
    } finally {
      setActionInFlight(false);
    }
  };

  // For someone who lost both their authenticator and recovery codes.
  const confirmMfaReset = async () => {
    if (!mfaResetTarget) return;
    setActionInFlight(true);
    try {
      await api.delete(`/auth/users/${mfaResetTarget._id}/mfa`);
      toast({ title: "Success", description: `Two-step verification was reset for ${mfaResetTarget.name}` });
      setMfaResetTarget(null);
    } catch (error: unknown) {
      toast({ title: "Error", description: errorText(error, "Failed to reset two-step verification"), variant: "destructive" });
    } finally {
      setActionInFlight(false);
    }
  };

  const handleAssignRoles = async () => {
    if (!selectedUserForRoles) return;
    try {
      await api.put(`/rbac/users/${selectedUserForRoles._id}/roles`, { roleIds: selectedRoleIds });
      fetchUsers();
      setAssignRoleDialog(false);
      toast({ title: "Success", description: "Roles assigned successfully" });
    } catch (error) {
      toast({ title: "Error", description: errorText(error, "Failed to assign roles"), variant: "destructive" });
    }
  };

  const groupedPermissions = permissions.reduce((acc, perm) => {
    if (!acc[perm.category]) acc[perm.category] = [];
    acc[perm.category].push(perm);
    return acc;
  }, {} as Record<string, Permission[]>);

  const getUserStats = () => {
    const total = users.length;
    const inactive = users.filter(u => u.status === 'inactive').length;
    return { total, inactive, active: total - inactive };
  };

  const getRoleDisplayName = (user: any) => {
    // If it's a string (called from create dialog), handle it
    if (typeof user === 'string') {
      const roleValue = user;
      if (Object.values(UserRole).includes(roleValue as UserRole)) {
        return roleValue;
      }
      const customRole = roles.find(r => r._id === roleValue);
      return customRole ? customRole.name : roleValue;
    }

    // For user objects, check if role is a system role
    const roleValue = user?.role;
    if (!roleValue) return 'Unknown';

    // If it's a system role, return as-is
    if (Object.values(UserRole).includes(roleValue as UserRole)) {
      return roleValue;
    }

    // Otherwise it's a custom role name from backend
    return roleValue;
  };

  const stats = getUserStats();

  const getUserSelectValue = (user: User) =>
    user.roles && user.roles.length > 0 ? user.roles[0]._id : '';

  useEffect(() => {
    fetchUsers();
    fetchRoles();
    fetchPermissions();
    const saved = localStorage.getItem('savedUserFilters');
    if (saved) setSavedFilters(JSON.parse(saved));
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('usersViewMode', viewMode);
    }
  }, [viewMode]);

  // Get role color for badge
  const getRoleBadgeColor = (role: UserRole) => {
    switch (role) {
      case UserRole.ROOT:
        return "bg-red-100 text-red-800 border-red-200";
      case UserRole.SUPER_ADMIN:
        return "bg-purple-100 text-purple-800 border-purple-200";
      case UserRole.ADMIN:
        return "bg-blue-100 text-blue-800 border-blue-200";
      case UserRole.NORMAL:
      default:
        return "bg-green-100 text-green-800 border-green-200";
    }
  };

  const getRelativeTime = (dateString: string) => {
    const date = new Date(dateString);
    const now = new Date();
    const diffInMs = now.getTime() - date.getTime();
    const diffInDays = Math.floor(diffInMs / (1000 * 60 * 60 * 24));

    if (diffInDays === 0) return 'Today';
    if (diffInDays === 1) return 'Yesterday';
    if (diffInDays < 7) return `${diffInDays} days ago`;
    if (diffInDays < 30) return `${Math.floor(diffInDays / 7)} weeks ago`;
    if (diffInDays < 365) return `${Math.floor(diffInDays / 30)} months ago`;
    return `${Math.floor(diffInDays / 365)} years ago`;
  };

  const exportToCSV = () => {
    const csv = toCsv(filteredUsers, [
      ['Name', user => user.name],
      ['Email', user => user.email],
      ['Role', user => getRoleDisplayName(user)],
      ['Joined', user => formatDate(user.createdAt)],
    ]);
    downloadCsv(csv, `users-${todayInputValue()}.csv`);
  };

  const handleBulkDelete = () => setBulkDeleteOpen(true);

  // One request per user; a partial failure is reported as such, never as success.
  const confirmBulkDelete = async () => {
    setActionInFlight(true);
    const failed: string[] = [];
    for (const id of selectedUserIds) {
      try {
        const res = await authFetch(`${process.env.NEXT_PUBLIC_API_URL}/api/auth/users/${id}`, {
          method: 'DELETE',
          headers: { 'Authorization': `Bearer ${getAuthToken()}` }
        });
        await throwIfFailed(res, 'Failed to deactivate');
      } catch (error: unknown) {
        const name = users.find(u => u._id === id)?.name || id;
        failed.push(`${name}: ${errorText(error, 'failed')}`);
      }
    }
    const done = selectedUserIds.length - failed.length;
    setActionInFlight(false);
    setBulkDeleteOpen(false);
    setSelectedUserIds([]);
    fetchUsers();
    if (failed.length === 0) {
      toast({ title: "Success", description: `${done} user(s) deactivated` });
    } else {
      toast({
        title: done > 0 ? `Deactivated ${done} of ${done + failed.length}` : 'No users deactivated',
        description: failed.slice(0, 3).join(' · ') + (failed.length > 3 ? ` · +${failed.length - 3} more` : ''),
        variant: "destructive",
      });
    }
  };

  const toggleSelectAll = () => {
    if (selectedUserIds.length === paginatedUsers.length) {
      setSelectedUserIds([]);
    } else {
      setSelectedUserIds(paginatedUsers.map(u => u._id));
    }
  };

  const toggleSelectUser = (userId: string) => {
    setSelectedUserIds(prev =>
      prev.includes(userId) ? prev.filter(id => id !== userId) : [...prev, userId]
    );
  };

  const paginatedUsers = filteredUsers.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  const totalPages = Math.ceil(filteredUsers.length / itemsPerPage);

  const handleImportCSV = async () => {
    if (!csvFile) return;
    const text = await csvFile.text();
    const lines = text.split('\n').filter(l => l.trim());

    const users = lines.slice(1).map(line => {
      const values = line.split(',').map(v => v.trim().replace(/"/g, ''));
      return {
        name: values[0],
        email: values[1],
        // No shared fallback password: every account created this way would have
        // had the same well-known credential, and whoever imported the file would
        // have no idea. A row without one is rejected below instead.
        password: values[2],
        role: values[3] || ''
      };
    });

    // The role column names a role from Access Control (by name). Resolve every
    // row first so a typo fails the file instead of creating role-less accounts.
    const roleIdByName = new Map(roles.filter(r => r.isActive).map(r => [r.name.trim().toLowerCase(), r._id]));
    const unknownRoles = Array.from(new Set(users.filter(u => u.role && !roleIdByName.has(u.role.trim().toLowerCase())).map(u => u.role)));
    if (unknownRoles.length > 0) {
      toast({
        title: "Unknown role in file",
        description: `No active role named: ${unknownRoles.slice(0, 5).join(', ')}. Leave the column empty for no role.`,
        variant: "destructive",
      });
      return;
    }

    const withoutPassword = users.filter(u => !u.password?.trim());
    if (withoutPassword.length > 0) {
      toast({
        title: "Password column required",
        description: `${withoutPassword.length} row(s) have no password. Add one per row — accounts are not given a shared default.`,
        variant: "destructive",
      });
      return;
    }

    // Each row is its own request, so one bad row must not be reported as a
    // whole-file success — nor sink the rows that did work.
    const failures: string[] = [];
    for (const user of users) {
      try {
        const roleId = user.role ? roleIdByName.get(user.role.trim().toLowerCase()) : undefined;
        await api.post('/users', { name: user.name, email: user.email, password: user.password, ...(roleId ? { roleId } : {}) });
      } catch (error: unknown) {
        failures.push(`${user.email}: ${errorText(error, 'failed')}`);
      }
    }

    setImportDialogOpen(false);
    setCsvFile(null);
    fetchUsers();

    const imported = users.length - failures.length;
    if (failures.length === 0) {
      toast({ title: "Success", description: `${imported} user(s) imported` });
    } else {
      toast({
        title: imported > 0 ? `Imported ${imported} of ${users.length}` : 'No users imported',
        description: failures.slice(0, 3).join(' · ') + (failures.length > 3 ? ` · +${failures.length - 3} more` : ''),
        variant: "destructive",
      });
    }
  };

  const handleBulkRoleAssignment = async () => {
    if (!bulkRoleId) return;
    try {
      // A silently-failed role change leaves someone without the access they were
      // told they have — count what actually landed.
      const failed: string[] = [];
      for (const userId of selectedUserIds) {
        try {
          await api.put(`/rbac/users/${userId}/roles`, { roleIds: [bulkRoleId] });
        } catch (error: any) {
          failed.push(error?.response?.data?.message || error?.message || userId);
        }
      }

      setBulkRoleDialogOpen(false);
      setSelectedUserIds([]);
      fetchUsers();

      const assigned = selectedUserIds.length - failed.length;
      if (failed.length === 0) {
        toast({ title: "Success", description: `Role assigned to ${assigned} user(s)` });
      } else {
        toast({
          title: assigned > 0 ? `Assigned to ${assigned} of ${selectedUserIds.length}` : 'No roles assigned',
          description: failed.slice(0, 3).join(' · ') + (failed.length > 3 ? ` · +${failed.length - 3} more` : ''),
          variant: "destructive",
        });
      }
    } catch (error) {
      toast({ title: "Error", description: errorText(error, "Failed to assign roles"), variant: "destructive" });
    }
  };

  const saveFilter = () => {
    if (!filterName) return;
    const filter = {
      name: filterName,
      searchQuery,
      activeTab,
      statusFilter,
      dateFilter,
      sortBy,
      sortOrder
    };
    const updated = [...savedFilters, filter];
    setSavedFilters(updated);
    localStorage.setItem('savedUserFilters', JSON.stringify(updated));
    setFilterName('');
    toast({ title: "Success", description: "Filter saved" });
  };

  const loadFilter = (filter: any) => {
    setSearchQuery(filter.searchQuery);
    setActiveTab(filter.activeTab);
    setStatusFilter(filter.statusFilter);
    setDateFilter(filter.dateFilter);
    setSortBy(filter.sortBy);
    setSortOrder(filter.sortOrder);
  };

  const deleteFilter = (index: number) => {
    const updated = savedFilters.filter((_, i) => i !== index);
    setSavedFilters(updated);
    localStorage.setItem('savedUserFilters', JSON.stringify(updated));
  };

  const fetchUserSessions = async (userId: string) => {
    try {
      const response = await authFetch(`${process.env.NEXT_PUBLIC_API_URL}/api/auth/users/${userId}/sessions`, {
        headers: {
          'Authorization': `Bearer ${getAuthToken()}`
        }
      });
      await throwIfFailed(response, 'Failed to load sessions');
      const data = await response.json();
      setUserSessions(data.sessions || []);
    } catch (error: unknown) {
      toast({ title: "Error", description: errorText(error, "Failed to load sessions"), variant: "destructive" });
    }
  };

  // The dialog stays open while the request runs and shows a failure inline.
  const handleRevokeSession = async (sessionId: string) => {
    const revoked = await confirm({
      title: 'Revoke this session?',
      description: 'This will immediately log out the user from this device. They will need to sign in again to access their account.',
      confirmLabel: 'Revoke session',
      destructive: true,
      onConfirm: async () => {
        const response = await authFetch(`${process.env.NEXT_PUBLIC_API_URL}/api/auth/sessions/${sessionId}`, {
          method: 'DELETE',
          headers: {
            'Authorization': `Bearer ${getAuthToken()}`
          }
        });
        await throwIfFailed(response, 'Failed to revoke session');
      },
    });
    if (!revoked) return;
    setUserSessions(prev => prev.filter(s => s._id !== sessionId));
    toast({ title: "Success", description: "Session revoked successfully" });
  };

  const handleRevokeAllSessions = async () => {
    const userId = selectedUserForSessions?._id;
    if (!userId) return;
    const revoked = await confirm({
      title: 'Revoke all sessions?',
      description: `This will immediately log out the user from all ${userSessions.length} device(s). They will need to sign in again on each device.`,
      confirmLabel: 'Revoke all sessions',
      destructive: true,
      onConfirm: async () => {
        const response = await authFetch(`${process.env.NEXT_PUBLIC_API_URL}/api/auth/users/${userId}/sessions`, {
          method: 'DELETE',
          headers: {
            'Authorization': `Bearer ${getAuthToken()}`
          }
        });
        await throwIfFailed(response, 'Failed to revoke sessions');
      },
    });
    if (!revoked) return;
    setUserSessions([]);
    toast({ title: "Success", description: "All sessions revoked" });
  };

  const handlePageTabChange = (value: string) => {
    const next: 'users' | 'roles' | 'approvals' =
      value === 'roles' ? 'roles' : value === 'approvals' ? 'approvals' : 'users';
    setPageTab(next);
    const url = next === 'users' ? '/dashboard/users' : `/dashboard/users?tab=${next}`;
    router.replace(url, { scroll: false });
  };

  if (!hasAnyAccess) {
    return (
      <PageShell>
        <div className="flex items-center justify-center h-[60vh]">
          <Card className="p-8 text-center">
            <Shield className="h-12 w-12 mx-auto text-muted-foreground mb-4" />
            <h2 className="text-xl font-semibold mb-2">Access Denied</h2>
            <p className="text-muted-foreground">You don&apos;t have permission to access user or role management.</p>
          </Card>
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <div className="space-y-6">
        {/* Page header */}
        <PageHeader
          title="Access Control"
          description="Manage users, roles, and permissions across your organization"
          icon={ShieldCheck}
        />

        <Tabs value={pageTab} onValueChange={handlePageTabChange} className="space-y-6">
          <TabsList>
            {canSeeUsersTab && (
              <TabsTrigger value="users">
                <Users className="h-4 w-4 mr-2" />
                Users
              </TabsTrigger>
            )}
            {canSeeRolesTab && (
              <TabsTrigger value="roles">
                <Shield className="h-4 w-4 mr-2" />
                Roles & Permissions
              </TabsTrigger>
            )}
            {canSeeApprovalsTab && (
              <TabsTrigger value="approvals">
                <UserPlus className="h-4 w-4 mr-2" />
                Signup Approvals
                {pendingSignupCount > 0 && (
                  <Badge variant="destructive" className="ml-2 px-1.5 py-0 text-xs">
                    {pendingSignupCount}
                  </Badge>
                )}
              </TabsTrigger>
            )}
          </TabsList>

          {canSeeUsersTab && (
          <TabsContent value="users" className="space-y-6 mt-0">
        {/* Users tab action bar */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-end gap-3">
          <div className="flex items-center gap-3 flex-wrap">
            <Button variant="outline" onClick={() => setImportDialogOpen(true)}>
              <Upload className="h-4 w-4 mr-2" />
              Import CSV
            </Button>
            <Button variant="outline" onClick={exportToCSV}>
              <Download className="h-4 w-4 mr-2" />
              Export CSV
            </Button>
            <Button variant="outline" onClick={fetchUsers}>
              <RefreshCw className="h-4 w-4 mr-2" />
              Refresh
            </Button>
            {canCreateUsers && (
              <Button onClick={() => router.push('/dashboard/users/create')}>
                <UserPlus className="h-4 w-4 mr-2" />
                Add User
              </Button>
            )}
          </div>
        </div>

        {/* Stats Cards */}
        <div className="grid gap-6 md:grid-cols-4">
          <Card>
            <CardContent className="p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-muted-foreground">Total Users</p>
                  <h3 className="text-2xl font-bold">{stats.total}</h3>
                </div>
                <Users className="h-8 w-8 text-blue-600" />
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-muted-foreground">Inactive</p>
                  <h3 className="text-2xl font-bold">{stats.inactive}</h3>
                </div>
                <Shield className="h-8 w-8 text-purple-600" />
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-muted-foreground">Custom Roles</p>
                  <h3 className="text-2xl font-bold">{roles.length}</h3>
                </div>
                <Shield className="h-8 w-8 text-green-600" />
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-muted-foreground">Permissions</p>
                  <h3 className="text-2xl font-bold">{permissions.length}</h3>
                </div>
                <Key className="h-8 w-8 text-orange-600" />
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
            {/* Bulk Actions Bar */}
            {selectedUserIds.length > 0 && (
              <Card className="border-info bg-info-subtle">
                <CardContent className="p-4 flex items-center justify-between">
                  <span className="font-semibold">{selectedUserIds.length} user(s) selected</span>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => setSelectedUserIds([])}>
                      Clear
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => setBulkRoleDialogOpen(true)}>
                      <Shield className="h-4 w-4 mr-2" />
                      Assign Role
                    </Button>
                    <Button variant="destructive" size="sm" onClick={handleBulkDelete} disabled={!canDeleteUsers}>
                      <Trash2 className="h-4 w-4 mr-2" />
                      Deactivate Selected
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}
            {/* Search and Filter Bar */}
            <Card>
              <CardContent className="p-6">
                <div className="flex flex-col gap-4">
                  <div className="flex flex-col md:flex-row gap-4">
                    <div className="relative flex-1">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input
                        placeholder="Search by name or email..."
                        aria-label="Search users by name or email"
                        className="pl-10"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                      />
                    </div>
                    <div className="flex gap-2">
                      <Button 
                        variant={viewMode === 'grid' ? 'default' : 'outline'} 
                        size="sm" 
                        onClick={() => setViewMode('grid')}
                        title="Grid view"
                        aria-label="Grid view"
                        aria-pressed={viewMode === 'grid'}
                      >
                        <svg aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <rect x="3" y="3" width="7" height="7" rx="1" />
                          <rect x="14" y="3" width="7" height="7" rx="1" />
                          <rect x="3" y="14" width="7" height="7" rx="1" />
                          <rect x="14" y="14" width="7" height="7" rx="1" />
                        </svg>
                      </Button>
                      <Button 
                        variant={viewMode === 'list' ? 'default' : 'outline'} 
                        size="sm" 
                        onClick={() => setViewMode('list')}
                        title="List view"
                        aria-label="List view"
                        aria-pressed={viewMode === 'list'}
                      >
                        <svg aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <line x1="8" y1="6" x2="21" y2="6" />
                          <line x1="8" y1="12" x2="21" y2="12" />
                          <line x1="8" y1="18" x2="21" y2="18" />
                          <line x1="3" y1="6" x2="3.01" y2="6" />
                          <line x1="3" y1="12" x2="3.01" y2="12" />
                          <line x1="3" y1="18" x2="3.01" y2="18" />
                        </svg>
                      </Button>
                      <Button 
                        variant={viewMode === 'table' ? 'default' : 'outline'} 
                        size="sm" 
                        onClick={() => setViewMode('table')}
                        title="Table view"
                        aria-label="Table view"
                        aria-pressed={viewMode === 'table'}
                      >
                        <svg aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <rect x="3" y="3" width="18" height="18" rx="2" />
                          <line x1="3" y1="9" x2="21" y2="9" />
                          <line x1="3" y1="15" x2="21" y2="15" />
                          <line x1="9" y1="3" x2="9" y2="21" />
                        </svg>
                      </Button>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => setAdvancedSearchOpen(!advancedSearchOpen)}>
                      <Filter className="h-4 w-4 mr-2" />
                      {advancedSearchOpen ? 'Hide' : 'Show'} Filters
                    </Button>
                  </div>

                  {/* Error Message */}
                  {error && (
                    <div className="border-2 border-red-200 bg-red-50 dark:bg-red-950 rounded-lg p-4 flex items-center gap-3">
                      <AlertCircle className="h-5 w-5 text-red-600 flex-shrink-0" />
                      <span className="text-red-700 dark:text-red-300">{error}</span>
                    </div>
                  )}

                  {/* Advanced Filters */}
                  {advancedSearchOpen && (
                    <div className="grid gap-4 md:grid-cols-3 p-4 border rounded-lg bg-muted/30">
                      <div>
                        <Label htmlFor="users-status-filter" className="text-xs font-semibold mb-2">Status</Label>
                        <select
                          id="users-status-filter"
                          value={statusFilter}
                          onChange={(e) => setStatusFilter(e.target.value as any)}
                          className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                        >
                          <option value="all">All</option>
                          <option value="active">Active</option>
                          <option value="inactive">Inactive</option>
                        </select>
                      </div>
                      <div>
                        <Label htmlFor="users-from-date" className="text-xs font-semibold mb-2">From Date</Label>
                        <Input id="users-from-date" type="date" value={dateFilter.from} onChange={(e) => setDateFilter({ ...dateFilter, from: e.target.value })} />
                      </div>
                      <div>
                        <Label htmlFor="users-to-date" className="text-xs font-semibold mb-2">To Date</Label>
                        <Input id="users-to-date" type="date" value={dateFilter.to} onChange={(e) => setDateFilter({ ...dateFilter, to: e.target.value })} />
                      </div>
                    </div>
                  )}

                  {/* Saved Filters */}
                  {savedFilters.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      <span className="text-sm text-muted-foreground flex items-center gap-2">
                        <Star className="h-4 w-4" /> Saved:
                      </span>
                      {savedFilters.map((filter, i) => (
                        <Badge key={i} variant="outline" className="hover:bg-accent">
                          <button type="button" className="rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => loadFilter(filter)}>
                            {filter.name}
                          </button>
                          <button
                            type="button"
                            className="ml-2 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            aria-label={`Remove saved filter ${filter.name}`}
                            onClick={() => deleteFilter(i)}
                          >
                            <X className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </Badge>
                      ))}
                    </div>
                  )}

                  {/* Save Filter */}
                  <div className="flex gap-2">
                    <Input placeholder="Filter name..." aria-label="Name for this filter" value={filterName} onChange={(e) => setFilterName(e.target.value)} className="max-w-xs" />
                    <Button variant="outline" size="sm" onClick={saveFilter} disabled={!filterName}>
                      <Save className="h-4 w-4 mr-2" />
                      Save Filter
                    </Button>
                  </div>

                  {/* Pagination */}
                  <div className="flex items-center justify-between gap-3 pt-2 border-t">
                    <div className="flex items-center gap-2">
                      <select
                        aria-label="Users per page"
                        value={itemsPerPage.toString()}
                        onChange={(e) => { setItemsPerPage(Number(e.target.value)); setCurrentPage(1); }}
                        className="w-16 h-8 text-xs rounded-md border border-input bg-background px-2 py-1 ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                      >
                        <option value="10">10</option>
                        <option value="25">25</option>
                        <option value="50">50</option>
                        <option value="100">100</option>
                      </select>
                      <span className="text-xs text-muted-foreground whitespace-nowrap">
                        {(currentPage - 1) * itemsPerPage + 1}-{Math.min(currentPage * itemsPerPage, filteredUsers.length)} of {filteredUsers.length}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button 
                        variant="outline" 
                        size="sm" 
                        onClick={() => setCurrentPage(1)} 
                        disabled={currentPage === 1}
                        className="h-8 px-2 text-xs"
                      >
                        First
                      </Button>
                      <Button 
                        variant="outline" 
                        size="sm" 
                        onClick={() => setCurrentPage(p => Math.max(1, p - 1))} 
                        disabled={currentPage === 1}
                        className="h-8 w-8 p-0"
                        aria-label="Previous page"
                      >
                        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                      </Button>
                      <span className="text-xs px-2 whitespace-nowrap">
                        {currentPage}/{totalPages}
                      </span>
                      <Button 
                        variant="outline" 
                        size="sm" 
                        onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))} 
                        disabled={currentPage === totalPages}
                        className="h-8 w-8 p-0"
                        aria-label="Next page"
                      >
                        <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      </Button>
                      <Button 
                        variant="outline" 
                        size="sm" 
                        onClick={() => setCurrentPage(totalPages)} 
                        disabled={currentPage === totalPages}
                        className="h-8 px-2 text-xs"
                      >
                        Last
                      </Button>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Users Grid */}
            {loading ? (
              <Card>
                <CardContent className="flex flex-col items-center justify-center py-20">
                  <div className="relative">
                    <div className="animate-spin rounded-full h-16 w-16 border-4 border-primary border-t-transparent"></div>
                    <Users className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 h-6 w-6 text-primary" />
                  </div>
                  <p className="mt-4 text-muted-foreground">Loading users...</p>
                </CardContent>
              </Card>
            ) : filteredUsers.length === 0 ? (
              <Card>
                <CardContent className="text-center py-20">
                  <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-muted mb-4">
                    <FileText className="h-8 w-8 text-muted-foreground" />
                  </div>
                  <h3 className="text-lg font-semibold mb-2">No users found</h3>
                  <p className="text-muted-foreground">
                    {searchQuery
                      ? `No users match "${searchQuery}"`
                      : `No users with role "${activeTab}"`}
                  </p>
                </CardContent>
              </Card>
            ) : viewMode === 'grid' ? (
              <>
                <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                  {paginatedUsers.map((user) => (
                    <Card key={user._id} className="hover:shadow-lg transition-shadow">
                      <CardContent className="p-6 space-y-4">
                        {/* User Header */}
                        <div className="flex items-start gap-4" onClick={() => { setSelectedUserForView(user); setViewUserDialog(true); }} style={{cursor:'pointer'}}>
                          <div className="flex items-start gap-2">
                            <Checkbox
                              checked={selectedUserIds.includes(user._id)}
                              onCheckedChange={() => toggleSelectUser(user._id)}
                              onClick={(e) => e.stopPropagation()}
                              aria-label={`Select ${user.name}`}
                              className="mt-1"
                            />
                            <div className="h-12 w-12 rounded-full bg-blue-600 flex items-center justify-center text-white font-bold text-lg flex-shrink-0">
                              {user.name.charAt(0).toUpperCase()}
                            </div>
                          </div>
                          <div className="flex-1 min-w-0">
                            <h3 className="font-semibold text-lg truncate">{user.name}</h3>
                            <p className="text-sm text-muted-foreground flex items-center gap-1 truncate">
                              <Mail className="h-3 w-3 flex-shrink-0" />
                              {user.email}
                            </p>
                            {user._id === currentUser?._id && (
                              <Badge variant="outline" className="mt-2 bg-blue-50 text-blue-700 border-blue-200">
                                <CheckCircle2 className="h-3 w-3 mr-1" /> You
                              </Badge>
                            )}
                            {user.role === UserRole.ROOT && (
                              <Badge variant="outline" className="mt-2 bg-red-50 text-red-700 border-red-200">
                                <Shield className="h-3 w-3 mr-1" /> Root
                              </Badge>
                            )}
                            <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1">
                              <Calendar className="h-3 w-3" />
                              {getRelativeTime(user.createdAt)}
                            </p>
                          </div>
                        </div>

                        {/* System Role */}
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-medium text-muted-foreground">System Role</span>
                            {canManageRoles && user._id !== currentUser?._id ? (
                              <div onClick={(e) => e.stopPropagation()}>
                                <select
                                  aria-label={`Role for ${user.name}`}
                                  value={getUserSelectValue(user)}
                                  onChange={(e) => { handleRoleChange(user._id, e.target.value); }}
                                  disabled={user.role === UserRole.ROOT && currentUser?.role !== UserRole.ROOT}
                                  className={`min-w-[120px] max-w-full h-9 rounded-md border px-3 py-1 text-sm ${getRoleBadgeColor(user.role)} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2`}
                                >
                                  <option value="" disabled>No role</option>
                                  {roles.filter(r => r.isActive).length > 0 && (
                                    <>
                                      <option disabled>── Custom Roles ──</option>
                                      {roles.filter(r => r.isActive).map(role => (
                                        <option key={role._id} value={role._id}>{role.name}</option>
                                      ))}
                                    </>
                                  )}
                                </select>
                              </div>
                            ) : (
                              <Badge className={getRoleBadgeColor(user.role)}>{getRoleDisplayName(user)}</Badge>
                            )}
                          </div>

                          {/* Every role the user holds. The dropdown above sets
                              one; a person may hold several, and their access is
                              the union of all of them. */}
                          {(user.roles?.length ?? 0) > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {user.roles!.map(r => (
                                <Badge key={r._id} variant="secondary" className="text-xs">{r.name}</Badge>
                              ))}
                            </div>
                          )}

                          {canManageRoles && user._id !== currentUser?._id && (
                            <div onClick={(e) => e.stopPropagation()}>
                              <Button
                                variant="outline"
                                size="sm"
                                className="w-full"
                                onClick={() => {
                                  setSelectedUserForRoles(user);
                                  setSelectedRoleIds(user.roles?.map(r => r._id) ?? []);
                                  setAssignRoleDialog(true);
                                }}
                              >
                                <Shield className="h-4 w-4 mr-2" />
                                Manage roles
                              </Button>
                            </div>
                          )}
                        </div>

                        {/* Actions */}
                        {canAdministerUsers && user._id !== currentUser?._id && user.role !== UserRole.ROOT && (
                          <div className="flex gap-2 pt-4 border-t">
                            <Button variant="outline" size="sm" className="flex-1" onClick={(e) => { e.stopPropagation(); router.push(`/dashboard/users/${user._id}/edit`); }}>
                              <Edit className="h-4 w-4 mr-2" /> Edit
                            </Button>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
                                <Button variant="outline" size="sm" aria-label={`More actions for ${user.name}`}>
                                  <MoreVertical className="h-4 w-4" aria-hidden="true" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                {currentUser?.role === 'root' && (
                                  <DropdownMenuItem onClick={async (e) => {
                                    e.stopPropagation();
                                    setSelectedUserForPermissions(user);
                                    try {
                                      const response = await api.get(`/rbac/users/${user._id}/permissions`);
                                      setUserCustomPermissions(response.data.customPermissions || []);
                                      setPermissionDialog(true);
                                    } catch (error) {
                                      toast({ title: "Error", description: errorText(error, "Failed to load permissions"), variant: "destructive" });
                                    }
                                  }}>
                                    <Key className="h-4 w-4 mr-2" /> Permissions
                                  </DropdownMenuItem>
                                )}
                                <DropdownMenuItem onClick={async (e) => {
                                  e.stopPropagation();
                                  setSelectedUserForSessions(user);
                                  await fetchUserSessions(user._id);
                                  setSessionDialogOpen(true);
                                }}>
                                  <MonitorSmartphone className="h-4 w-4 mr-2" /> Manage Sessions
                                </DropdownMenuItem>
                                <DropdownMenuItem disabled={!canResetPasswords} onClick={(e) => { e.stopPropagation(); setSelectedUserForPassword(user); setPasswordDialog(true); }}>
                                  <Lock className="h-4 w-4 mr-2" /> Change Password
                                </DropdownMenuItem>
                                <DropdownMenuItem disabled={!canUpdateUsers} onClick={(e) => { e.stopPropagation(); setMfaResetTarget(user); }}>
                                  <ShieldCheck className="h-4 w-4 mr-2" /> Reset Two-Step Verification
                                </DropdownMenuItem>
                                <DropdownMenuItem disabled={!canUpdateUsers} onClick={(e) => { e.stopPropagation(); setStatusTarget(user); }}>
                                  {user.status === 'inactive' ? (
                                    <><CheckCircle2 className="h-4 w-4 mr-2" /> Activate User</>
                                  ) : (
                                    <><XCircle className="h-4 w-4 mr-2" /> Deactivate User</>
                                  )}
                                </DropdownMenuItem>
                                <DropdownMenuItem className="text-error" disabled={!canDeleteUsers} onClick={(e) => { e.stopPropagation(); handleDeleteUser(user._id, user.name); }}>
                                  <Trash2 className="h-4 w-4 mr-2" /> Deactivate (keep record)
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </>
            ) : viewMode === 'list' ? (
              <>
                <Card>
                  <CardContent className="p-4">
                    <div className="space-y-2">
                      {paginatedUsers.map((user) => (
                        <div 
                          key={user._id} 
                          className="flex items-center justify-between p-4 border rounded-lg hover:bg-accent transition-colors cursor-pointer"
                          onClick={() => { setSelectedUserForView(user); setViewUserDialog(true); }}
                        >
                          <div className="flex items-center gap-4 flex-1 min-w-0">
                            <Checkbox
                              checked={selectedUserIds.includes(user._id)}
                              onCheckedChange={() => { toggleSelectUser(user._id); }}
                              onClick={(e) => e.stopPropagation()}
                              aria-label={`Select ${user.name}`}
                            />
                            <div className="h-10 w-10 rounded-full bg-blue-600 flex items-center justify-center text-white font-bold flex-shrink-0">
                              {user.name.charAt(0).toUpperCase()}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <h3 className="font-semibold truncate">{user.name}</h3>
                                {user._id === currentUser?._id && (
                                  <Badge variant="outline" className="bg-blue-50 text-blue-700 border-blue-200 text-xs">You</Badge>
                                )}
                                {user.role === UserRole.ROOT && (
                                  <Badge variant="outline" className="bg-red-50 text-red-700 border-red-200 text-xs">Root</Badge>
                                )}
                              </div>
                              <p className="text-sm text-muted-foreground truncate">{user.email}</p>
                            </div>
                          </div>
                          <div className="flex items-center gap-3 flex-shrink-0">
                            <Badge className={getRoleBadgeColor(user.role)}>{getRoleDisplayName(user)}</Badge>
                            <span className="text-xs text-muted-foreground hidden sm:block">{getRelativeTime(user.createdAt)}</span>
                            {canAdministerUsers && user._id !== currentUser?._id && user.role !== UserRole.ROOT && (
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
                                  <Button variant="ghost" size="sm" className="h-8 w-8 p-0" aria-label={`More actions for ${user.name}`}>
                                    <MoreVertical className="h-4 w-4" aria-hidden="true" />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                  <DropdownMenuItem onClick={(e) => { e.stopPropagation(); router.push(`/dashboard/users/${user._id}/edit`); }}>
                                    <Edit className="h-4 w-4 mr-2" /> Edit
                                  </DropdownMenuItem>
                                  {currentUser?.role === 'root' && (
                                    <DropdownMenuItem onClick={async (e) => {
                                      e.stopPropagation();
                                      setSelectedUserForPermissions(user);
                                      try {
                                        const response = await api.get(`/rbac/users/${user._id}/permissions`);
                                        setUserCustomPermissions(response.data.customPermissions || []);
                                        setPermissionDialog(true);
                                      } catch (error) {
                                        toast({ title: "Error", description: errorText(error, "Failed to load permissions"), variant: "destructive" });
                                      }
                                    }}>
                                      <Key className="h-4 w-4 mr-2" /> Permissions
                                    </DropdownMenuItem>
                                  )}
                                  <DropdownMenuItem onClick={async (e) => {
                                    e.stopPropagation();
                                    setSelectedUserForSessions(user);
                                    await fetchUserSessions(user._id);
                                    setSessionDialogOpen(true);
                                  }}>
                                    <MonitorSmartphone className="h-4 w-4 mr-2" /> Manage Sessions
                                  </DropdownMenuItem>
                                  <DropdownMenuItem disabled={!canResetPasswords} onClick={(e) => { e.stopPropagation(); setSelectedUserForPassword(user); setPasswordDialog(true); }}>
                                    <Lock className="h-4 w-4 mr-2" /> Password
                                  </DropdownMenuItem>
                                  <DropdownMenuItem disabled={!canUpdateUsers} onClick={(e) => { e.stopPropagation(); setStatusTarget(user); }}>
                                    {user.status === 'inactive' ? (
                                      <><CheckCircle2 className="h-4 w-4 mr-2" /> Activate</>
                                    ) : (
                                      <><XCircle className="h-4 w-4 mr-2" /> Deactivate</>
                                    )}
                                  </DropdownMenuItem>
                                  <DropdownMenuItem className="text-error" disabled={!canDeleteUsers} onClick={(e) => { e.stopPropagation(); handleDeleteUser(user._id, user.name); }}>
                                    <Trash2 className="h-4 w-4 mr-2" /> Deactivate (keep record)
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              </>
            ) : (
              <>
                <Card>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-12">
                          <Checkbox
                            checked={selectedUserIds.length === paginatedUsers.length && paginatedUsers.length > 0}
                            onCheckedChange={toggleSelectAll}
                            aria-label="Select all users on this page"
                          />
                        </TableHead>
                        <TableHead>User</TableHead>
                        <TableHead>Email</TableHead>
                        <TableHead>Role</TableHead>
                        <TableHead>Joined</TableHead>
                        <TableHead className="text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {paginatedUsers.map((user) => (
                        <TableRow key={user._id} className="cursor-pointer">
                          <TableCell>
                            <Checkbox
                              checked={selectedUserIds.includes(user._id)}
                              onCheckedChange={() => toggleSelectUser(user._id)}
                              aria-label={`Select ${user.name}`}
                            />
                          </TableCell>
                          <TableCell onClick={() => { setSelectedUserForView(user); setViewUserDialog(true); }} className="cursor-pointer">
                            <div className="flex items-center gap-3">
                              <div className="h-10 w-10 rounded-full bg-blue-600 flex items-center justify-center text-white font-bold flex-shrink-0">
                                {user.name.charAt(0).toUpperCase()}
                              </div>
                              <div>
                                <div className="font-semibold">{user.name}</div>
                                {user._id === currentUser?._id && (
                                  <Badge variant="outline" className="mt-1 bg-blue-50 text-blue-700 border-blue-200 text-xs">You</Badge>
                                )}
                                {user.role === UserRole.ROOT && (
                                  <Badge variant="outline" className="mt-1 bg-red-50 text-red-700 border-red-200 text-xs">Root</Badge>
                                )}
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="text-muted-foreground">{user.email}</TableCell>
                          <TableCell>
                            {canManageRoles && user._id !== currentUser?._id ? (
                              <div onClick={(e) => e.stopPropagation()}>
                                <select
                                  aria-label={`Role for ${user.name}`}
                                  value={getUserSelectValue(user)}
                                  onChange={(e) => handleRoleChange(user._id, e.target.value)}
                                  disabled={user.role === UserRole.ROOT && currentUser?.role !== UserRole.ROOT}
                                  className="w-40 h-9 rounded-md border border-input bg-background px-3 py-1 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                                >
                                  <option value="" disabled>No role</option>
                                  {roles.filter(r => r.isActive).length > 0 && (<><option disabled>── Custom Roles ──</option>{roles.filter(r => r.isActive).map(role => (<option key={role._id} value={role._id}>{role.name}</option>))}</>)}
                                </select>
                              </div>
                            ) : (<Badge className={getRoleBadgeColor(user.role)}>{getRoleDisplayName(user)}</Badge>)}
                          </TableCell>
                          <TableCell className="text-muted-foreground text-sm">{getRelativeTime(user.createdAt)}</TableCell>
                          <TableCell>
                            {canAdministerUsers && user._id !== currentUser?._id && user.role !== UserRole.ROOT && (
                              <div className="flex gap-2 justify-end">
                                <IconButton
                                  variant="outline"
                                  size="sm"
                                  label={`Edit ${user.name}`}
                                  icon={<Edit className="h-4 w-4" />}
                                  onClick={(e) => { e.stopPropagation(); router.push(`/dashboard/users/${user._id}/edit`); }}
                                />
                                <DropdownMenu>
                                  <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
                                    <Button variant="outline" size="sm" aria-label={`More actions for ${user.name}`}>
                                      <MoreVertical className="h-4 w-4" aria-hidden="true" />
                                    </Button>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent align="end">
                                    {currentUser?.role === 'root' && (
                                      <DropdownMenuItem onClick={async (e) => {
                                        e.stopPropagation();
                                        setSelectedUserForPermissions(user);
                                        try {
                                          const response = await api.get(`/rbac/users/${user._id}/permissions`);
                                          setUserCustomPermissions(response.data.customPermissions || []);
                                          setPermissionDialog(true);
                                        } catch (error) {
                                          toast({ title: "Error", description: errorText(error, "Failed to load permissions"), variant: "destructive" });
                                        }
                                      }}>
                                        <Key className="h-4 w-4 mr-2" /> Permissions
                                      </DropdownMenuItem>
                                    )}
                                    <DropdownMenuItem onClick={async (e) => {
                                      e.stopPropagation();
                                      setSelectedUserForSessions(user);
                                      await fetchUserSessions(user._id);
                                      setSessionDialogOpen(true);
                                    }}>
                                      <MonitorSmartphone className="h-4 w-4 mr-2" /> Manage Sessions
                                    </DropdownMenuItem>
                                    <DropdownMenuItem disabled={!canResetPasswords} onClick={(e) => { e.stopPropagation(); setSelectedUserForPassword(user); setPasswordDialog(true); }}>
                                      <Lock className="h-4 w-4 mr-2" /> Password
                                    </DropdownMenuItem>
                                    <DropdownMenuItem disabled={!canUpdateUsers} onClick={(e) => { e.stopPropagation(); setStatusTarget(user); }}>
                                      {user.status === 'inactive' ? (
                                        <><CheckCircle2 className="h-4 w-4 mr-2" /> Activate</>
                                      ) : (
                                        <><XCircle className="h-4 w-4 mr-2" /> Deactivate</>
                                      )}
                                    </DropdownMenuItem>
                                    <DropdownMenuItem className="text-error" disabled={!canDeleteUsers} onClick={(e) => { e.stopPropagation(); handleDeleteUser(user._id, user.name); }}>
                                      <Trash2 className="h-4 w-4 mr-2" /> Deactivate (keep record)
                                    </DropdownMenuItem>
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              </div>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Card>
              </>
            )}
        </div>

        <Dialog open={passwordDialog} onOpenChange={setPasswordDialog}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>Change Password</DialogTitle>
              <DialogDescription>
                Update password for {selectedUserForPassword?.name}
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleChangePassword} className="mt-6">
              <div className="space-y-4">
                <div>
                  <Label htmlFor="reset-user-password" className="text-sm font-semibold flex items-center gap-2">
                    New Password <span className="text-error">*</span>
                  </Label>
                  <div className="relative mt-1.5">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    <Input id="reset-user-password" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required minLength={8} autoComplete="new-password" className="pl-10" placeholder="••••••••" />
                  </div>
                  <p className="text-xs text-muted-foreground mt-1.5">At least 8 characters; the organisation&apos;s password policy applies.</p>
                </div>
                <Card className="border-2">
                  <CardContent className="p-4">
                    <div className="flex items-start gap-3">
                      <AlertCircle className="h-5 w-5 flex-shrink-0 mt-0.5" />
                      <div className="text-sm">
                        <p className="font-semibold mb-1">Security Notice</p>
                        <p className="text-muted-foreground text-xs">They are signed out everywhere and must choose their own password after signing in with this one. Share it securely.</p>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>
              <DialogFooter className="mt-6">
                <Button type="button" variant="outline" onClick={() => setPasswordDialog(false)} disabled={passwordSaving}>Cancel</Button>
                <SubmitButton pending={passwordSaving} pendingText="Saving…">
                  <Lock className="h-4 w-4 mr-2" />
                  Reset Password
                </SubmitButton>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        <Dialog open={permissionDialog} onOpenChange={setPermissionDialog}>
          <DialogContent className="max-w-5xl h-[90vh] flex flex-col p-0">
            <DialogHeader className="px-6 pt-6 pb-4 border-b">
              <DialogTitle className="text-2xl font-bold">
                Manage Permissions for {selectedUserForPermissions?.name}
              </DialogTitle>
              <DialogDescription>
                Assign individual permissions directly to this user (ROOT only)
              </DialogDescription>
            </DialogHeader>

            <div className="flex-1 overflow-y-auto">
              <div className="p-6 space-y-6">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Key className="h-5 w-5" />
                    <span className="font-semibold">{userCustomPermissions.length} permissions selected</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input
                        placeholder="Search permissions..."
                        aria-label="Search permissions"
                        value={permissionSearch}
                        onChange={(e) => setPermissionSearch(e.target.value)}
                        className="pl-9 h-9 w-64"
                      />
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const allPerms = permissions.map(p => p.name);
                        const allSelected = allPerms.every(p => userCustomPermissions.includes(p));
                        setUserCustomPermissions(allSelected ? [] : allPerms);
                      }}
                    >
                      {permissions.every(p => userCustomPermissions.includes(p.name)) ? 'Clear All' : 'Select All'}
                    </Button>
                  </div>
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  {Object.entries(groupedPermissions)
                    .filter(([category, perms]) =>
                      !permissionSearch ||
                      category.toLowerCase().includes(permissionSearch.toLowerCase()) ||
                      perms.some(p =>
                        p.name.toLowerCase().includes(permissionSearch.toLowerCase()) ||
                        p.description.toLowerCase().includes(permissionSearch.toLowerCase())
                      )
                    )
                    .map(([category, perms]) => {
                      const filteredPerms = perms.filter(p =>
                        !permissionSearch ||
                        p.name.toLowerCase().includes(permissionSearch.toLowerCase()) ||
                        p.description.toLowerCase().includes(permissionSearch.toLowerCase())
                      );
                      const selectedCount = filteredPerms.filter(p => userCustomPermissions.includes(p.name)).length;

                      return (
                        <Card key={category} className="border-2">
                          <CardHeader className="p-4 pb-3">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2">
                                <div className="h-2 w-2 rounded-full bg-blue-500"></div>
                                <h3 className="font-semibold text-sm">{category}</h3>
                              </div>
                              <div className="flex items-center gap-2">
                                <Badge variant={selectedCount === filteredPerms.length && filteredPerms.length > 0 ? 'default' : 'secondary'} className="text-xs">
                                  {selectedCount}/{filteredPerms.length}
                                </Badge>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="h-6 px-2 text-xs"
                                  onClick={() => {
                                    const allSelected = filteredPerms.every(p => userCustomPermissions.includes(p.name));
                                    setUserCustomPermissions(prev =>
                                      allSelected
                                        ? prev.filter(p => !filteredPerms.map(perm => perm.name).includes(p))
                                        : [...new Set([...prev, ...filteredPerms.map(p => p.name)])]
                                    );
                                  }}
                                >
                                  {filteredPerms.every(p => userCustomPermissions.includes(p.name)) ? 'Clear' : 'All'}
                                </Button>
                              </div>
                            </div>
                          </CardHeader>
                          <CardContent className="p-3 space-y-1">
                            {filteredPerms.map(perm => (
                              <div key={perm._id} className="flex items-start space-x-2 p-2 rounded-md hover:bg-accent transition-colors group">
                                <Checkbox
                                  id={`user-perm-${perm.name}`}
                                  checked={userCustomPermissions.includes(perm.name)}
                                  onCheckedChange={() => {
                                    setUserCustomPermissions(prev =>
                                      prev.includes(perm.name)
                                        ? prev.filter(p => p !== perm.name)
                                        : [...prev, perm.name]
                                    );
                                  }}
                                  className="mt-0.5"
                                />
                                <label htmlFor={`user-perm-${perm.name}`} className="flex-1 cursor-pointer">
                                  <div className="text-sm font-medium leading-tight group-hover:text-primary transition-colors">{perm.description}</div>
                                  <div className="text-xs text-muted-foreground font-mono mt-0.5">{perm.name}</div>
                                </label>
                              </div>
                            ))}
                          </CardContent>
                        </Card>
                      );
                    })}
                </div>
              </div>
            </div>

            <div className="px-6 py-4 border-t flex items-center justify-between">
              <div className="text-sm text-muted-foreground">
                {userCustomPermissions.length > 0 ? (
                  <span className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-success" />
                    {userCustomPermissions.length} permission(s) selected
                  </span>
                ) : (
                  <span className="flex items-center gap-2">
                    <AlertCircle className="h-4 w-4" />
                    No permissions selected
                  </span>
                )}
              </div>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => { setPermissionDialog(false); setPermissionSearch(''); }}>Cancel</Button>
                <SubmitButton type="button" pendingText="Saving…" onClick={async () => {
                  if (!selectedUserForPermissions) return;
                  try {
                    await api.put(`/rbac/users/${selectedUserForPermissions._id}/permissions`, { permissions: userCustomPermissions });
                    setPermissionDialog(false);
                    setPermissionSearch('');
                    toast({ title: "Success", description: "Permissions updated successfully" });
                  } catch (error) {
                    toast({ title: "Error", description: errorText(error, "Failed to update permissions"), variant: "destructive" });
                  }
                }}>
                  <Key className="h-4 w-4 mr-2" />
                  Save Permissions
                </SubmitButton>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        <Dialog open={assignRoleDialog} onOpenChange={setAssignRoleDialog}>
          <DialogContent className="max-w-2xl">
            <DialogHeader>
              <DialogTitle>Assign Custom Roles to {selectedUserForRoles?.name}</DialogTitle>
              <DialogDescription>Select one or more custom roles to grant additional permissions</DialogDescription>
            </DialogHeader>
            <div className="space-y-3 max-h-[400px] overflow-y-auto">
              {roles.filter(r => r.isActive).length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">
                  <Shield className="h-12 w-12 mx-auto mb-2 opacity-50" />
                  <p>No active roles available</p>
                </div>
              ) : (
                roles.filter(r => r.isActive).map(role => (
                  <div key={role._id} className="flex items-start space-x-3 border rounded-lg p-4 hover:bg-accent transition-colors">
                    <Checkbox
                      id={role._id}
                      checked={selectedRoleIds.includes(role._id)}
                      onCheckedChange={() => setSelectedRoleIds(prev => prev.includes(role._id) ? prev.filter(id => id !== role._id) : [...prev, role._id])}
                      className="mt-1"
                    />
                    <div className="flex-1">
                      <label htmlFor={role._id} className="font-medium cursor-pointer block">{role.name}</label>
                      <p className="text-sm text-muted-foreground mt-1">{role.description}</p>
                      <div className="flex items-center gap-2 mt-2">
                        <Badge variant="secondary" className="text-xs">
                          {role.permissions.length} permissions
                        </Badge>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setAssignRoleDialog(false)}>Cancel</Button>
              <SubmitButton type="button" onClick={handleAssignRoles} pendingText="Assigning…">
                <Shield className="h-4 w-4 mr-2" />
                Assign {selectedRoleIds.length} Role(s)
              </SubmitButton>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={importDialogOpen} onOpenChange={setImportDialogOpen}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>Import Users from CSV</DialogTitle>
              <DialogDescription>
                Upload a CSV file with columns: Name, Email, Password, Role
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 mt-4">
              <div>
                <Label htmlFor="users-import-file">CSV File</Label>
                <Input id="users-import-file" type="file" accept=".csv" onChange={(e) => setCsvFile(e.target.files?.[0] || null)} className="mt-2" />
              </div>
              <Card className="border-2">
                <CardContent className="p-4">
                  <div className="flex items-start gap-3">
                    <AlertCircle className="h-5 w-5 flex-shrink-0 mt-0.5" />
                    <div className="text-sm">
                      <p className="font-semibold mb-1">CSV Format</p>
                      <p className="text-muted-foreground text-xs">First row: Name,Email,Password,Role</p>
                      <p className="text-muted-foreground text-xs">Example: John Doe,john@example.com,Pass123,normal</p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
            <DialogFooter className="mt-6">
              <Button variant="outline" onClick={() => setImportDialogOpen(false)}>Cancel</Button>
              <SubmitButton type="button" onClick={handleImportCSV} disabled={!csvFile} pendingText="Importing…">
                <Upload className="h-4 w-4 mr-2" />
                Import Users
              </SubmitButton>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={bulkRoleDialogOpen} onOpenChange={setBulkRoleDialogOpen}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>Assign Role to {selectedUserIds.length} Users</DialogTitle>
              <DialogDescription>
                Select a role to assign to all selected users
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 mt-4">
              <div>
                <Label htmlFor="bulk-role">Select Role</Label>
                <select
                  id="bulk-role"
                  value={bulkRoleId}
                  onChange={(e) => setBulkRoleId(e.target.value)}
                  className="mt-2 flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                >
                  <option value="">Choose a role</option>
                  {roles.filter(r => r.isActive).length > 0 && (
                    <>
                      <option disabled>── Custom Roles ──</option>
                      {roles.filter(r => r.isActive).map(role => (
                        <option key={role._id} value={role._id}>{role.name}</option>
                      ))}
                    </>
                  )}
                </select>
              </div>
            </div>
            <DialogFooter className="mt-6">
              <Button variant="outline" onClick={() => setBulkRoleDialogOpen(false)}>Cancel</Button>
              <SubmitButton type="button" onClick={handleBulkRoleAssignment} disabled={!bulkRoleId} pendingText="Assigning…">
                <Shield className="h-4 w-4 mr-2" />
                Assign Role
              </SubmitButton>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={viewUserDialog} onOpenChange={setViewUserDialog}>
          <DialogContent className="max-w-3xl">
            <DialogHeader>
              <DialogTitle className="text-2xl">User Details</DialogTitle>
              <DialogDescription>Complete information about {selectedUserForView?.name}</DialogDescription>
            </DialogHeader>
            {selectedUserForView && (
              <div className="space-y-6 mt-4">
                <div className="flex items-center gap-4">
                  <div className="h-20 w-20 rounded-full bg-blue-600 flex items-center justify-center text-white font-bold text-3xl">
                    {selectedUserForView.name.charAt(0).toUpperCase()}
                  </div>
                  <div>
                    <h3 className="text-2xl font-bold">{selectedUserForView.name}</h3>
                    <p className="text-muted-foreground flex items-center gap-2 mt-1">
                      <Mail className="h-4 w-4" />
                      {selectedUserForView.email}
                    </p>
                  </div>
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <Card>
                    <CardContent className="p-4">
                      <div className="flex items-center gap-2 mb-2">
                        <Shield className="h-4 w-4 text-muted-foreground" />
                        <span className="text-sm font-semibold text-muted-foreground">System Role</span>
                      </div>
                      <Badge className={getRoleBadgeColor(selectedUserForView.role)}>
                        {getRoleDisplayName(selectedUserForView)}
                      </Badge>
                    </CardContent>
                  </Card>

                  <Card>
                    <CardContent className="p-4">
                      <div className="flex items-center gap-2 mb-2">
                        <Calendar className="h-4 w-4 text-muted-foreground" />
                        <span className="text-sm font-semibold text-muted-foreground">Joined</span>
                      </div>
                      <p className="font-semibold">{formatDate(selectedUserForView.createdAt)}</p>
                      <p className="text-xs text-muted-foreground">{getRelativeTime(selectedUserForView.createdAt)}</p>
                    </CardContent>
                  </Card>

                  <Card>
                    <CardContent className="p-4">
                      <div className="flex items-center gap-2 mb-2">
                        <Activity className="h-4 w-4 text-muted-foreground" />
                        <span className="text-sm font-semibold text-muted-foreground">Status</span>
                      </div>
                      <Badge variant={selectedUserForView.status === 'inactive' ? 'destructive' : 'default'}>
                        {selectedUserForView.status === 'inactive' ? 'Inactive' : 'Active'}
                      </Badge>
                    </CardContent>
                  </Card>

                  <Card>
                    <CardContent className="p-4">
                      <div className="flex items-center gap-2 mb-2">
                        <Users className="h-4 w-4 text-muted-foreground" />
                        <span className="text-sm font-semibold text-muted-foreground">User ID</span>
                      </div>
                      <p className="font-mono text-sm">{selectedUserForView._id}</p>
                    </CardContent>
                  </Card>
                </div>

                {selectedUserForView.roles && selectedUserForView.roles.length > 0 && (
                  <Card>
                    <CardContent className="p-4">
                      <div className="flex items-center gap-2 mb-3">
                        <Shield className="h-4 w-4 text-muted-foreground" />
                        <span className="text-sm font-semibold text-muted-foreground">Custom Roles</span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {selectedUserForView.roles.map(role => (
                          <Badge key={role._id} variant="outline">
                            {role.name}
                          </Badge>
                        ))}
                      </div>
                    </CardContent>
                  </Card>
                )}

                {selectedUserForView._id === currentUser?._id && (
                  <Card className="border-info bg-info-subtle">
                    <CardContent className="p-4">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="h-5 w-5 text-info" />
                        <span className="font-semibold text-info">This is your account</span>
                      </div>
                    </CardContent>
                  </Card>
                )}
              </div>
            )}
            <DialogFooter className="mt-6">
              <Button variant="outline" onClick={() => setViewUserDialog(false)}>Close</Button>
              {canUpdateUsers && selectedUserForView && selectedUserForView._id !== currentUser?._id && selectedUserForView.role !== UserRole.ROOT && (
                <Button onClick={() => { if (selectedUserForView) { setViewUserDialog(false); router.push(`/dashboard/users/${selectedUserForView._id}/edit`); } }}>
                  <Edit className="h-4 w-4 mr-2" />
                  Edit User
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <AlertDialog open={!!userToDeactivate} onOpenChange={(open) => { if (!open && !actionInFlight) setUserToDeactivate(null); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Deactivate {userToDeactivate?.name}?</AlertDialogTitle>
              <AlertDialogDescription>
                They are signed out everywhere and can no longer sign in. The account and its history are kept, and it can be activated again later.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={actionInFlight}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                disabled={actionInFlight}
                onClick={(e) => { e.preventDefault(); confirmDeactivateUser(); }}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              >
                {actionInFlight ? 'Deactivating...' : 'Deactivate'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <AlertDialog open={!!statusTarget} onOpenChange={(open) => { if (!open && !actionInFlight) setStatusTarget(null); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {statusTarget?.status === 'inactive' ? `Activate ${statusTarget?.name}?` : `Deactivate ${statusTarget?.name}?`}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {statusTarget?.status === 'inactive'
                  ? 'They will be able to sign in again with their existing password and roles.'
                  : 'They are signed out everywhere and can no longer sign in until activated again.'}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={actionInFlight}>Cancel</AlertDialogCancel>
              <AlertDialogAction disabled={actionInFlight} onClick={(e) => { e.preventDefault(); confirmStatusChange(); }}>
                {actionInFlight ? 'Saving...' : statusTarget?.status === 'inactive' ? 'Activate' : 'Deactivate'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <AlertDialog open={!!mfaResetTarget} onOpenChange={(open) => { if (!open && !actionInFlight) setMfaResetTarget(null); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Reset two-step verification for {mfaResetTarget?.name}?</AlertDialogTitle>
              <AlertDialogDescription>
                Their authenticator and recovery codes stop working and they are signed out everywhere.
                If two-step verification is required, they set it up again at their next sign-in.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={actionInFlight}>Cancel</AlertDialogCancel>
              <AlertDialogAction disabled={actionInFlight} onClick={(e) => { e.preventDefault(); confirmMfaReset(); }}>
                {actionInFlight ? 'Resetting...' : 'Reset'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <AlertDialog open={bulkDeleteOpen} onOpenChange={(open) => { if (!actionInFlight) setBulkDeleteOpen(open); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Deactivate {selectedUserIds.length} user(s)?</AlertDialogTitle>
              <AlertDialogDescription>
                Each one is signed out everywhere and can no longer sign in. Their records are kept.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={actionInFlight}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                disabled={actionInFlight}
                onClick={(e) => { e.preventDefault(); confirmBulkDelete(); }}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              >
                {actionInFlight ? 'Deactivating...' : 'Deactivate'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {/* Session Management Sidebar */}
        <Sheet open={sessionDialogOpen} onOpenChange={setSessionDialogOpen}>
          <SheetContent side="right" className="overflow-y-auto">
            <SheetHeader>
              <SheetTitle className="flex items-center gap-2">
                <MonitorSmartphone className="h-5 w-5" />
                Active Sessions
              </SheetTitle>
              <SheetDescription>
                {selectedUserForSessions?.name} - Maximum 2 sessions allowed
              </SheetDescription>
            </SheetHeader>
            
            <div className="space-y-4 mt-6">
              {userSessions.length === 0 ? (
                <div className="text-center py-12">
                  <MonitorSmartphone className="h-12 w-12 mx-auto text-muted-foreground mb-3" />
                  <p className="text-muted-foreground">No active sessions</p>
                </div>
              ) : (
                <>
                  {userSessions.length >= 2 && (
                    <Card className="border-warning bg-warning-subtle">
                      <CardContent className="p-4 flex items-start gap-3">
                        <AlertCircle className="h-5 w-5 text-warning flex-shrink-0 mt-0.5" />
                        <div className="text-sm text-warning">
                          <p className="font-semibold mb-1">Maximum sessions reached</p>
                          <p className="text-xs">Next login will automatically remove the oldest session.</p>
                        </div>
                      </CardContent>
                    </Card>
                  )}
                  
                  <div className="space-y-3">
                    {userSessions.map((session, index) => (
                      <Card key={session._id} className="hover:shadow-md transition-shadow">
                        <CardContent className="p-4">
                          <div className="flex items-start justify-between gap-4">
                            <div className="flex items-start gap-3 flex-1">
                              <div className="p-2 rounded-lg bg-info-subtle">
                                <MonitorSmartphone className="h-5 w-5 text-info" />
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2 mb-1">
                                  <h4 className="font-semibold text-sm truncate">
                                    {session.deviceInfo || "Unknown Device"}
                                  </h4>
                                  {index === 0 && (
                                    <Badge variant="outline" className="text-xs bg-green-50 text-green-700 border-green-200">
                                      Most Recent
                                    </Badge>
                                  )}
                                </div>
                                <div className="space-y-1 text-xs text-muted-foreground">
                                  <div className="flex items-center gap-2">
                                    <span className="font-medium">IP:</span>
                                    <Badge variant="outline" className="text-xs">
                                      {session.ipAddress || "Unknown"}
                                    </Badge>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <Calendar className="h-3 w-3" />
                                    <span>Created {formatDateTime(session.createdAt)}</span>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <Clock className="h-3 w-3" />
                                    <span>Last active: </span>
                                    <Badge variant="secondary" className="text-xs">
                                      {formatRelative(session.lastActivity)}
                                    </Badge>
                                  </div>
                                </div>
                              </div>
                            </div>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-error hover:text-error hover:bg-error-subtle"
                              onClick={() => handleRevokeSession(session._id)}
                            >
                              <XCircle className="h-4 w-4 mr-1" />
                              Revoke
                            </Button>
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                  
                  {userSessions.length > 0 && (
                    <Card className="border-error bg-error-subtle">
                      <CardContent className="p-4">
                        <div className="flex items-center justify-between gap-4">
                          <div className="flex items-start gap-3">
                            <AlertCircle className="h-5 w-5 text-error flex-shrink-0 mt-0.5" />
                            <div className="text-sm">
                              <p className="font-semibold text-error mb-1">Revoke All Sessions</p>
                              <p className="text-xs text-error">This will log out the user from all {userSessions.length} device(s).</p>
                            </div>
                          </div>
                          <Button variant="destructive" size="sm" onClick={handleRevokeAllSessions}>
                            Revoke All
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  )}
                </>
              )}
            </div>
          </SheetContent>
        </Sheet>
          </TabsContent>
          )}

          {canSeeRolesTab && (
            <TabsContent value="roles" className="mt-0">
              <RolesPermissionsTab />
            </TabsContent>
          )}

          {canSeeApprovalsTab && (
            <TabsContent value="approvals" className="mt-0">
              <SignupApprovalsTab
                onDecision={() => { fetchPendingSignupCount(); fetchUsers(); }}
              />
            </TabsContent>
          )}
        </Tabs>
      </div>
    </PageShell>
  );
};

export default UserManagement;