// path: frontend/src/lib/api/authAPI.ts
import api from './client';

export const authAPI = {
  login: async (email: string, password: string) => {
    const response = await api.post('/auth/login', { email, password });
    return response.data;
  },

  register: async (userData: any) => {
    const response = await api.post('/auth/register', userData);
    return response.data;
  },

  getProfile: async () => {
    const response = await api.get('/auth/me');
    return response.data;
  },

  me: async () => {
    const response = await api.get('/auth/me');
    return response.data;
  },

  uploadAvatar: async (userId: string, file: File) => {
    const formData = new FormData();
    formData.append('avatar', file);
    const response = await api.post(`/avatars/user/${userId}`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    const data = response.data;
    // Resolve relative avatarUrl to absolute so it can be used in <img> tags
    if (data.avatarUrl && data.avatarUrl.startsWith('/')) {
      const base = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000';
      data.avatarUrl = `${base}${data.avatarUrl}`;
    }
    return data;
  },

  deleteAvatar: async (userId: string) => {
    const response = await api.delete(`/avatars/user/${userId}`);
    return response.data;
  },

  logout: async () => {
    const response = await api.post('/auth/logout');
    return response.data;
  },

  initialSetup: async () => {
    const response = await api.get('/auth/initial-setup');
    return response.data;
  },

  /** The rule password forms should state, and whether email reset is offered. */
  getPasswordPolicy: async (): Promise<PasswordPolicy> => {
    const response = await api.get('/auth/password-policy');
    return response.data;
  },

  /** Always resolves the same way whether or not the address has an account. */
  forgotPassword: async (email: string): Promise<{ success: boolean; message: string }> => {
    const response = await api.post('/auth/forgot-password', { email });
    return response.data;
  },

  resetPassword: async (token: string, password: string): Promise<{ success: boolean; message: string }> => {
    const response = await api.post('/auth/reset-password', { token, password });
    return response.data;
  },
};

export interface PasswordPolicy {
  level: 'low' | 'medium' | 'high';
  minLength: number;
  description: string;
  allowPasswordReset: boolean;
}

export default authAPI;
