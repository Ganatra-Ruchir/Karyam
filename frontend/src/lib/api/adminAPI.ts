// path: frontend/src/lib/api/adminAPI.ts
import api from './client';

export interface AdminStats {
  totalUsers: number;
  activeUsers: number;
  pendingApprovals: number;
  systemAlerts: number;
  /** How many days of errors `systemAlerts` counts. Absent on older backends. */
  systemAlertWindowDays?: number;
}

export interface AdminUser {
  id: string;
  _id?: string;
  name: string;
  email: string;
  role: string;
  roles?: string[];
  status: string;
  lastLogin: string;
  hasTeamMemberRecord?: boolean;
  teamMemberId?: string | null;
  teamMemberName?: string | null;
}

export interface ActivityLog {
  id: string;
  timestamp: string;
  user: string;
  action: string;
  resource: string;
  status: string;
  details: string;
  ipAddress: string;
}

export interface AdminGeneralSettings {
  companyName: string;
  supportEmail: string;
  timezone: string;
  dateFormat: string;
  currency: string;
  language: string;
}

export interface AdminSecuritySettings {
  requireMfa: boolean;
  passwordComplexity: string;
  sessionTimeout: string;
  maxLoginAttempts: string;
  allowPasswordReset: boolean;
}

export interface AdminNotificationSettings {
  emailNotifications: boolean;
  systemAlerts: boolean;
  userActivityAlerts: boolean;
  maintenanceAlerts: boolean;
}

export type BackupFrequency = 'daily' | 'weekly' | 'monthly';
export type BackupRetentionPeriod = '7d' | '14d' | '30d' | '90d' | '365d';

/** The writable backup schedule. Run state comes from getBackups(). */
export interface AdminBackupSettings {
  autoBackup: boolean;
  backupFrequency: BackupFrequency;
  retentionPeriod: BackupRetentionPeriod | string;
}

export interface BackupSummary {
  id: string;
  filename: string;
  sizeBytes: number;
  createdAt: string;
  trigger: 'manual' | 'scheduled' | 'unknown';
  triggeredByName: string | null;
  collectionCount: number;
  documentCount: number | null;
}

export interface BackupStatus {
  running: boolean;
  runningSince: string | null;
  /** Time of the newest backup actually stored — not a settings field. */
  lastSuccessAt: string | null;
  lastStatus: 'success' | 'failed' | null;
  lastError: string | null;
  lastAttemptAt: string | null;
}

export interface BackupOverview {
  backups: BackupSummary[];
  status: BackupStatus;
  settings: AdminBackupSettings;
  options: { frequencies: BackupFrequency[]; retentionPeriods: BackupRetentionPeriod[] };
}

export interface AdminAttendanceSettings {
  checkInOpensAt: string;
  checkInClosesAt: string;
  minWorkHours: number;
  maxWorkHours: number;
  earlyCheckInRequiresReview: boolean;
  lateCheckInRequiresReview: boolean;
  reviewDayTypeOptions: string[];
}

export interface AdminSettings {
  general: AdminGeneralSettings;
  security: AdminSecuritySettings;
  notifications: AdminNotificationSettings;
  backup: AdminBackupSettings;
  /** Absent on settings documents written before the attendance block existed. */
  attendance?: AdminAttendanceSettings;
}

export interface RoleData {
  _id?: string;
  id?: string;
  name: string;
  description?: string;
  permissions: string[];
  isActive?: boolean;
}

export interface LogFilterParams {
  page?: number;
  limit?: number;
  action?: string;
  resource?: string;
  status?: string;
  startDate?: string;
  endDate?: string;
}

// Raw user shape returned by the backend before mapping
interface RawAdminUser {
  _id?: string;
  id?: string;
  name: string;
  email: string;
  role: string;
  roles?: string[];
  status: string;
  lastLogin: string;
  hasTeamMemberRecord?: boolean;
  teamMemberId?: string | null;
  teamMemberName?: string | null;
}

// Raw user input for create/update
export interface AdminUserInput {
  name: string;
  email: string;
  password?: string;
  /** An active Role's id (or exact name). Bare labels such as "admin" are refused. */
  roleId?: string;
  /** @deprecated send roleId */
  role?: string;
  /** Only 'active' or 'inactive' can be set; signup requests are decided in the approval queue. */
  status?: string;
}

const mapUser = (user: RawAdminUser): AdminUser => ({
  _id: user._id ?? user.id,
  id: user._id ?? user.id ?? '',
  name: user.name,
  email: user.email,
  role: user.role,
  roles: user.roles,
  status: user.status,
  lastLogin: user.lastLogin,
  hasTeamMemberRecord: user.hasTeamMemberRecord,
  teamMemberId: user.teamMemberId,
  teamMemberName: user.teamMemberName,
});

const adminAPI = {
  getStats: async (): Promise<AdminStats> => {
    const response = await api.get<AdminStats>('/admin/stats');
    return response.data;
  },

  getUsers: async (): Promise<AdminUser[]> => {
    const response = await api.get<RawAdminUser[]>('/admin/users');
    return response.data.map(mapUser);
  },

  createUser: async (userData: AdminUserInput): Promise<AdminUser> => {
    const response = await api.post<RawAdminUser>('/admin/users', userData);
    return mapUser(response.data);
  },

  updateUser: async (userId: string, userData: Partial<AdminUserInput>): Promise<AdminUser> => {
    const response = await api.put<RawAdminUser>(`/admin/users/${userId}`, userData);
    return mapUser(response.data);
  },

  deleteUser: async (userId: string): Promise<void> => {
    await api.delete(`/admin/users/${userId}`);
  },

  getLogs: async (params?: LogFilterParams): Promise<ActivityLog[]> => {
    const response = await api.get<ActivityLog[]>('/admin/logs', { params });
    return response.data;
  },

  getSettings: async (): Promise<AdminSettings> => {
    const response = await api.get<AdminSettings>('/admin/settings');
    return response.data;
  },

  updateGeneralSettings: async (settings: AdminGeneralSettings): Promise<AdminGeneralSettings> => {
    const response = await api.put<AdminGeneralSettings>('/admin/settings/general', settings);
    return response.data;
  },

  updateAttendanceSettings: async (settings: AdminAttendanceSettings): Promise<AdminAttendanceSettings> => {
    const response = await api.put<AdminAttendanceSettings>('/admin/settings/attendance', settings);
    return response.data;
  },

  updateSecuritySettings: async (settings: AdminSecuritySettings): Promise<AdminSecuritySettings> => {
    const response = await api.put<AdminSecuritySettings>('/admin/settings/security', settings);
    return response.data;
  },

  updateNotificationSettings: async (settings: AdminNotificationSettings): Promise<AdminNotificationSettings> => {
    const response = await api.put<AdminNotificationSettings>('/admin/settings/notifications', settings);
    return response.data;
  },

  updateBackupSettings: async (settings: AdminBackupSettings): Promise<AdminBackupSettings> => {
    const response = await api.put<AdminBackupSettings>('/admin/settings/backup', settings);
    return response.data;
  },

  getBackups: async (): Promise<BackupOverview> => {
    const response = await api.get<{ success: boolean; data: BackupOverview }>('/admin/backups');
    return response.data.data;
  },

  /** Starts a backup on the server (202). Poll getBackups() until status.running is false. */
  startBackup: async (): Promise<{ startedAt: string }> => {
    const response = await api.post<{ success: boolean; data: { startedAt: string } }>('/admin/backups');
    return response.data.data;
  },

  /** The backup file as a Blob, fetched with the session's Authorization header. */
  downloadBackup: async (backupId: string): Promise<Blob> => {
    const response = await api.get<Blob>(`/admin/backups/${backupId}/download`, {
      responseType: 'blob',
      timeout: 10 * 60 * 1000,
    });
    return response.data;
  },

  // Roles & permissions — mounted at /api/rbac in routes/index.ts
  getRoles: async (): Promise<RoleData[]> => {
    const response = await api.get<RoleData[]>('/rbac/roles').catch(() => ({ data: [] as RoleData[] }));
    return response.data;
  },

  getPermissions: async (): Promise<string[]> => {
    const response = await api.get<string[]>('/rbac/permissions').catch(() => ({ data: [] as string[] }));
    return response.data;
  },

  createRole: async (roleData: Omit<RoleData, '_id' | 'id' | 'isActive'>): Promise<RoleData> => {
    const response = await api.post<RoleData>('/rbac/roles', roleData);
    return response.data;
  },

  updateRole: async (roleId: string, roleData: Omit<RoleData, '_id' | 'id'>): Promise<RoleData> => {
    const response = await api.put<RoleData>(`/rbac/roles/${roleId}`, roleData);
    return response.data;
  },

  deleteRole: async (roleId: string): Promise<void> => {
    await api.delete(`/rbac/roles/${roleId}`);
  },

  /**
   * Assign a set of roles to a user.
   *
   * Goes to the RBAC endpoint, which stores the whole array. It used to post
   * `roleIds[0]` to the single-role auth endpoint, so a user given two roles in
   * the picker silently kept only the first — which is why one person could
   * never hold, say, HR Executive and Manager at once. Their effective
   * permissions are the union of every role assigned here.
   */
  assignRolesToUser: async (userId: string, roleIds: string[]): Promise<AdminUser> => {
    const response = await api.put<RawAdminUser>(`/rbac/users/${userId}/roles`, { roleIds });
    return mapUser(response.data);
  },

  /** Give a user one role (replacing their roles). `roleId` is an active Role's id. */
  updateUserRole: async (userId: string, roleId: string): Promise<AdminUser> => {
    const response = await api.put<{ user: RawAdminUser }>(`/auth/users/${userId}/role`, { roleId });
    return mapUser(response.data.user);
  },
};

// Named export for backward compat
export const adminApi = adminAPI;

export default adminAPI;
