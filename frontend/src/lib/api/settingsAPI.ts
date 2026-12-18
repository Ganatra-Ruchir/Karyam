// path: frontend/src/lib/api/settingsAPI.ts
import api from './client';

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
  sessionTimeout: number;
  lastPasswordChange?: Date;
}

export const settingsAPI = {
  getSettings: async (scope: SettingScope, key?: string, format: 'keyValue' | 'array' = 'array') => {
    const params = new URLSearchParams();
    params.append('scope', scope);
    if (key) params.append('key', key);
    if (format === 'keyValue') params.append('format', 'keyValue');
    const response = await api.get(`/settings?${params.toString()}`);
    return response.data;
  },

  updateSetting: async (key: string, value: any, scope: SettingScope) => {
    const response = await api.put('/settings', { key, value, scope });
    return response.data;
  },

  bulkUpdateSettings: async (settings: Array<{ key: string; value: any }>, scope: SettingScope) => {
    const response = await api.put('/settings/bulk', { settings, scope });
    return response.data;
  },

  deleteSetting: async (id: string) => {
    const response = await api.delete(`/settings/${id}`);
    return response.data;
  },

  getUserProfile: async () => {
    const response = await api.get('/settings?scope=user&key=profile&format=keyValue');
    return response.data.profile || {};
  },

  updateUserProfile: async (profileData: UserProfileSettings) => {
    const response = await api.put('/settings', { key: 'profile', value: profileData, scope: SettingScope.USER });
    return response.data;
  },

  getNotificationSettings: async () => {
    const response = await api.get('/settings?scope=user&key=notifications&format=keyValue');
    return response.data.notifications || {
      emailNotifications: true,
      orderNotifications: true,
      inventoryAlerts: true,
      weeklyReports: true,
      supplierUpdates: true,
    };
  },

  updateNotificationSettings: async (notificationData: NotificationSettings) => {
    const response = await api.put('/settings', { key: 'notifications', value: notificationData, scope: SettingScope.USER });
    return response.data;
  },

  getAppearanceSettings: async () => {
    const response = await api.get('/settings?scope=user&key=appearance&format=keyValue');
    return response.data.appearance || { theme: 'system', compactMode: false, fontSize: 'medium', sidebarCollapsed: false };
  },

  updateAppearanceSettings: async (appearanceData: AppearanceSettings) => {
    const response = await api.put('/settings', { key: 'appearance', value: appearanceData, scope: SettingScope.USER });
    return response.data;
  },

  getSecuritySettings: async () => {
    const response = await api.get('/settings?scope=user&key=security&format=keyValue');
    return response.data.security || { twoFactorEnabled: false, sessionTimeout: 30 };
  },

  updateSecuritySettings: async (securityData: SecuritySettings) => {
    const response = await api.put('/settings', { key: 'security', value: securityData, scope: SettingScope.USER });
    return response.data;
  },
};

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

export default settingsAPI;
