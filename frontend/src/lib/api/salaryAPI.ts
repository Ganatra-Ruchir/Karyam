import api from './client';
import { downloadAuthed } from '@/lib/downloadAuth';

const salaryAPI = {
  getAll: async (params?: any) => {
    const response = await api.get('/salaries', { params });
    return response.data;
  },

  getCurrent: async (teamMemberId: string) => {
    const response = await api.get(`/salaries/team-member/${teamMemberId}`);
    return response.data;
  },

  getHistory: async (teamMemberId: string) => {
    const response = await api.get(`/salaries/team-member/${teamMemberId}/history`);
    return response.data;
  },

  getAuditTrail: async (teamMemberId: string) => {
    const response = await api.get(`/salaries/team-member/${teamMemberId}/audit`);
    return response.data;
  },

  create: async (data: any) => {
    const response = await api.post('/salaries', data);
    return response.data;
  },

  update: async (teamMemberId: string, data: any) => {
    const response = await api.put(`/salaries/team-member/${teamMemberId}`, data);
    return response.data;
  },

  downloadSlip: (salaryId: string) =>
    downloadAuthed(
      `${process.env.NEXT_PUBLIC_API_URL}/api/salaries/slip/${salaryId}/download`,
      `salary-slip-${salaryId}.pdf`
    ),
};

export default salaryAPI;
