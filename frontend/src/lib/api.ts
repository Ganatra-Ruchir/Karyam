// path: frontend/src/lib/api.ts
// Re-export the unified API instance
export { default } from './api/index';

// Import the api instance for use in this file
import api from './api/index';

// ============================
//        Auth API
// ============================
// ============================
//      Partners API
// ============================
// The Partner record shape lives with the partners client; one definition only.
import type { Partner } from './api/partnersAPI';
export type { Partner };

export interface PartnerInput {
  name: string;
  email: string;
  phone: string;
  address: {
    street: string;
    city: string;
    state: string;
    zipCode: string;
    country: string;
  };
  contactPerson?: string;
  partnerType: 'regular' | 'wholesale' | 'vip';
  taxId?: string;
  creditLimit?: number;
  notes?: string;
  active?: boolean;
  tags?: string[];
}

export interface PartnerStats {
  totalCount: number;
  activeCount: number;
  inactiveCount: number;
  byType: Array<{
    _id: string;
    count: number;
  }>;
  byCountry: Array<{
    _id: string;
    count: number;
  }>;
  recentlyAdded: Partner[];
}

export interface PaginatedResponse<T> {
  data: T[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    pages: number;
  };
}

export interface PartnerFilterParams {
  page?: number;
  limit?: number;
  sort?: string;
  order?: 'asc' | 'desc';
  search?: string;
  type?: 'regular' | 'wholesale' | 'vip';
  active?: boolean;
  city?: string;
  country?: string;
  tags?: string;
  startDate?: string;
  endDate?: string;
}

export const partnersAPI = {
  // Get all partners with optional filtering and pagination
  getAll: async (params: PartnerFilterParams = {}): Promise<PaginatedResponse<Partner>> => {
    const response = await api.get("/partners", { params });
    return response.data;
  },

  // Get partner by ID
  getById: async (id: string): Promise<Partner> => {
    const response = await api.get(`/partners/${id}`);
    return response.data;
  },

  // Create a new partner
  create: async (partnerData: PartnerInput): Promise<Partner> => {
    const response = await api.post("/partners", partnerData);
    return response.data;
  },

  // Update an existing partner
  update: async (id: string, partnerData: Partial<PartnerInput>): Promise<Partner> => {
    const response = await api.put(`/partners/${id}`, partnerData);
    return response.data;
  },

  // Delete a partner
  delete: async (id: string): Promise<{message: string, partner?: Partner}> => {
    const response = await api.delete(`/partners/${id}`);
    return response.data;
  },
  
  // Get partners by type
  getByType: async (type: 'regular' | 'wholesale' | 'vip'): Promise<Partner[]> => {
    const response = await api.get(`/partners/type/${type}`);
    return response.data;
  },
  
  // Get partners by tag
  getByTag: async (tag: string): Promise<Partner[]> => {
    const response = await api.get(`/partners/tag/${tag}`);
    return response.data;
  },
  
  // Search partners
  search: async (query: string): Promise<Partner[]> => {
    const response = await api.get(`/partners/search`, { params: { q: query } });
    return response.data;
  },
  
  // Get partner statistics
  getStats: async (): Promise<PartnerStats> => {
    const response = await api.get(`/partners/stats`);
    return response.data;
  },
  
  // Update partner status
  updateStatus: async (id: string, active: boolean): Promise<Partner> => {
    const response = await api.patch(`/partners/${id}/status`, { active });
    return response.data;
  },
  
  // Add tags to partner
  addTags: async (id: string, tags: string[]): Promise<Partner> => {
    const response = await api.patch(`/partners/${id}/tags/add`, { tags });
    return response.data;
  },
  
  // Remove tags from partner
  removeTags: async (id: string, tags: string[]): Promise<Partner> => {
    const response = await api.patch(`/partners/${id}/tags/remove`, { tags });
    return response.data;
  },

  // validateCredit removed alongside its twin in lib/api/partnersAPI.ts:
  // /partners/:id/credit-check has no route on the server.
};

// Export individual functions for flexibility
export const getAllPartners = partnersAPI.getAll;
export const getPartnerById = partnersAPI.getById;
export const createPartner = partnersAPI.create;
export const updatePartner = partnersAPI.update;
export const deletePartner = partnersAPI.delete;
export const getPartnersByType = partnersAPI.getByType;
export const getPartnersByTag = partnersAPI.getByTag;
export const searchPartners = partnersAPI.search;
export const getPartnerStats = partnersAPI.getStats;
export const updatePartnerStatus = partnersAPI.updateStatus;
export const addPartnerTags = partnersAPI.addTags;
export const removePartnerTags = partnersAPI.removeTags;

// ============================
//      Team Members API
// ============================
export const teamsAPI = {
  getAll: async (params = {}) => {
    const response = await api.get("/team-members", { params });
    return response.data;
  },

  getById: async (id: string) => {
    const response = await api.get(`/team-members/${id}`);
    return response.data;
  },

  create: async (memberData: any) => {
    const response = await api.post("/team-members", memberData);
    return response.data;
  },

  update: async (id: string, memberData: any) => {
    const response = await api.put(`/team-members/${id}`, memberData);
    return response.data;
  },

  delete: async (id: string) => {
    const response = await api.delete(`/team-members/${id}`);
    return response.data;
  },
};

// Backward compatibility
export const teamMembersAPI = teamsAPI;


// ============================
//      Contact API
// ============================
// Contact interfaces

// frontend/src/utils/contactsApi.ts
interface Contact {
  _id?: string;
  name: string;
  email?: string;
  phone: string;
  company?: string;
  position?: string;
  address?: string;
  notes?: string;
  tags?: string[];
  createdAt?: Date;
  updatedAt?: Date;
}

const BASE_URL = 'contacts';

// Get all contacts
export const getContacts = async (): Promise<Contact[]> => {
  const response = await api.get('/contacts');
  return response.data;
};

// Get a single contact
export const getContact = async (id: string): Promise<Contact> => {
  const response = await api.get(`/contacts/${id}`);
  return response.data;
};

// Create a new contact
export const createContact = async (contactData: Contact): Promise<Contact> => {
  const response = await api.post('/contacts', contactData);
  return response.data;
};

// Update an existing contact
export const updateContact = async (id: string, contactData: Partial<Contact>): Promise<Contact> => {
  const response = await api.put(`/contacts/${id}`, contactData);
  return response.data;
};

// Delete a contact
export const deleteContact = async (id: string): Promise<{ message: string }> => {
  const response = await api.delete(`/contacts/${id}`);
  return response.data;
};

// Search contacts
export const searchContacts = async (query: string): Promise<Contact[]> => {
  const response = await api.get(`/contacts/search?query=${encodeURIComponent(query)}`);
  return response.data;
};

export type { Contact };

// ============================
//        Settings API
// ============================

// Settings enums and interfaces
export enum SettingScope {
  GLOBAL = 'global',
  ORGANIZATION = 'organization',
  USER = 'user'
}

export interface Setting {
  _id?: string;
  key: string;
  value: any;
  scope: SettingScope;
  userId?: string;
  organizationId?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface UserProfileSettings {
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  jobTitle?: string;
  avatarUrl?: string;
  bio?: string;
}

export interface NotificationSettings {
  emailNotifications: boolean;
  orderNotifications: boolean;
  inventoryAlerts: boolean;
  weeklyReports: boolean;
  supplierUpdates: boolean;
}

export interface AppearanceSettings {
  theme: 'light' | 'dark' | 'system';
  compactMode: boolean;
  fontSize: 'small' | 'medium' | 'large';
  sidebarCollapsed: boolean;
}

export interface SecuritySettings {
  twoFactorEnabled: boolean;
  sessionTimeout: number; // in minutes
  lastPasswordChange?: Date;
}

export const settingsAPI = {
  // Get settings with optional key and format parameters
  getSettings: async (scope: SettingScope, key?: string, format: 'keyValue' | 'array' = 'array') => {
    const params = new URLSearchParams();
    params.append('scope', scope);
    
    if (key) {
      params.append('key', key);
    }
    
    if (format === 'keyValue') {
      params.append('format', 'keyValue');
    }
    
    const response = await api.get(`/settings?${params.toString()}`);
    return response.data;
  },

  // Update a single setting
  updateSetting: async (key: string, value: any, scope: SettingScope) => {
    const response = await api.put('/settings', { key, value, scope });
    return response.data;
  },

  // Bulk update settings
  bulkUpdateSettings: async (settings: Array<{ key: string, value: any }>, scope: SettingScope) => {
    const response = await api.put('/settings/bulk', { settings, scope });
    return response.data;
  },

  // Delete a setting
  deleteSetting: async (id: string) => {
    const response = await api.delete(`/settings/${id}`);
    return response.data;
  },
  
  // Get user profile settings
  getUserProfile: async () => {
    const response = await api.get('/settings?scope=user&key=profile&format=keyValue');
    return response.data.profile || {};
  },
  
  // Update user profile settings
  updateUserProfile: async (profileData: UserProfileSettings) => {
    const response = await api.put('/settings', { 
      key: 'profile', 
      value: profileData, 
      scope: SettingScope.USER 
    });
    return response.data;
  },
  
  // Get notification settings
  getNotificationSettings: async () => {
    const response = await api.get('/settings?scope=user&key=notifications&format=keyValue');
    return response.data.notifications || {
      emailNotifications: true,
      orderNotifications: true,
      inventoryAlerts: true,
      weeklyReports: true,
      supplierUpdates: true
    };
  },
  
  // Update notification settings
  updateNotificationSettings: async (notificationData: NotificationSettings) => {
    const response = await api.put('/settings', { 
      key: 'notifications', 
      value: notificationData, 
      scope: SettingScope.USER 
    });
    return response.data;
  },
  
  // Get appearance settings
  getAppearanceSettings: async () => {
    const response = await api.get('/settings?scope=user&key=appearance&format=keyValue');
    return response.data.appearance || {
      theme: 'system',
      compactMode: false,
      fontSize: 'medium',
      sidebarCollapsed: false
    };
  },
  
  // Update appearance settings
  updateAppearanceSettings: async (appearanceData: AppearanceSettings) => {
    const response = await api.put('/settings', { 
      key: 'appearance', 
      value: appearanceData, 
      scope: SettingScope.USER 
    });
    return response.data;
  },
  
  // Get security settings
  getSecuritySettings: async () => {
    const response = await api.get('/settings?scope=user&key=security&format=keyValue');
    return response.data.security || {
      twoFactorEnabled: false,
      sessionTimeout: 30
    };
  },
  
  // Update security settings
  updateSecuritySettings: async (securityData: SecuritySettings) => {
    const response = await api.put('/settings', { 
      key: 'security', 
      value: securityData, 
      scope: SettingScope.USER 
    });
    return response.data;
  }
};

// Export individual functions for flexibility
export const getSettings = settingsAPI.getSettings;
export const updateSetting = settingsAPI.updateSetting;
export const bulkUpdateSettings = settingsAPI.bulkUpdateSettings;
export const deleteSetting = settingsAPI.deleteSetting;
export const getUserProfile = settingsAPI.getUserProfile;
export const updateUserProfile = settingsAPI.updateUserProfile;
export const getNotificationSettings = settingsAPI.getNotificationSettings;
export const updateNotificationSettings = settingsAPI.updateNotificationSettings;
export const getAppearanceSettings = settingsAPI.getAppearanceSettings;
export const updateAppearanceSettings = settingsAPI.updateAppearanceSettings;
export const getSecuritySettings = settingsAPI.getSecuritySettings;
export const updateSecuritySettings = settingsAPI.updateSecuritySettings;

// ============================
//        Admin API
// ============================

// Admin interfaces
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

export interface AdminUser {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  lastLogin: string;
  hasTeamMemberRecord?: boolean;
  teamMemberId?: string | null;
  teamMemberName?: string | null;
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

export interface AdminBackupSettings {
  autoBackup: boolean;
  backupFrequency: string;
  retentionPeriod: string;
}

export interface RBACRole {
  _id: string;
  name: string;
  description?: string;
  permissions: string[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RBACPermission {
  _id: string;
  name: string;
  description?: string;
  category: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export const adminAPI = {
  // Get admin stats
  getStats: async () => {
    const response = await api.get('/admin/stats');
    return response.data;
  },

  // Get activity logs
  getLogs: async () => {
    const response = await api.get('/admin/logs');
    return response.data;
  },

  // User management
  getUsers: async () => {
    const response = await api.get('/admin/users');
    return response.data;
  },

  createUser: async (userData: any) => {
    const response = await api.post('/admin/users', userData);
    return response.data;
  },

  updateUser: async (userId: string, userData: any) => {
    const response = await api.put(`/admin/users/${userId}`, userData);
    return response.data;
  },

  deleteUser: async (userId: string) => {
    const response = await api.delete(`/admin/users/${userId}`);
    return response.data;
  },

  // Settings management
  getSettings: async () => {
    const response = await api.get('/admin/settings');
    return response.data;
  },

  updateGeneralSettings: async (settings: AdminGeneralSettings) => {
    const response = await api.put('/admin/settings/general', settings);
    return response.data;
  },

  updateSecuritySettings: async (settings: AdminSecuritySettings) => {
    const response = await api.put('/admin/settings/security', settings);
    return response.data;
  },

  updateNotificationSettings: async (settings: AdminNotificationSettings) => {
    const response = await api.put('/admin/settings/notifications', settings);
    return response.data;
  },

  updateBackupSettings: async (settings: AdminBackupSettings) => {
    const response = await api.put('/admin/settings/backup', settings);
    return response.data;
  },

  // Backup management — starts a run on the server; see lib/api/adminAPI getBackups for its result
  triggerManualBackup: async () => {
    const response = await api.post('/admin/backups');
    return response.data;
  }
};

// Export individual admin functions
export const getAdminStats = adminAPI.getStats;
export const getActivityLogs = adminAPI.getLogs;
export const getAdminUsers = adminAPI.getUsers;
export const createAdminUser = adminAPI.createUser;
export const updateAdminUser = adminAPI.updateUser;
export const deleteAdminUser = adminAPI.deleteUser;
export const getAdminSettings = adminAPI.getSettings;
export const updateAdminGeneralSettings = adminAPI.updateGeneralSettings;
export const updateAdminSecuritySettings = adminAPI.updateSecuritySettings;
export const updateAdminNotificationSettings = adminAPI.updateNotificationSettings;
export const updateAdminBackupSettings = adminAPI.updateBackupSettings;
export const triggerAdminManualBackup = adminAPI.triggerManualBackup;
