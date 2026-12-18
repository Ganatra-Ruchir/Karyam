import api from './client';

export interface User {
  _id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export const usersAPI = {
  getAll: async (includeInactive = false) => {
    const response = await api.get('/users', {
      params: { includeInactive }
    });
    return response.data.users || [];
  },

  getById: async (id: string) => {
    const response = await api.get(`/users/${id}`);
    return response.data.user;
  },

  update: async (id: string, data: Partial<User>) => {
    const response = await api.put(`/users/${id}`, data);
    return response.data.user;
  },

  updateRole: async (id: string, role: string) => {
    const response = await api.put(`/auth/users/${id}/role`, { role });
    return response.data.user;
  },

  changePassword: async (id: string, password: string) => {
    const response = await api.patch(`/auth/users/${id}/password`, { password });
    return response.data;
  },

  delete: async (id: string) => {
    const response = await api.delete(`/users/${id}`);
    return response.data;
  }
};

export default usersAPI;
