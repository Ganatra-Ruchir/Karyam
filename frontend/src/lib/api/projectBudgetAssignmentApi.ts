import apiClient from './client';

export interface AssignedBudget {
  _id: string;
  name: string;
  description?: string;
  type: 'general' | 'project';
  fiscalYear: number;
  status: 'pending' | 'approved' | 'rejected' | 'review' | 'discarded';
  totalAmount: number;
  spentAmount: number;
  remainingAmount: number;
  categories: {
    name: string;
    allocatedAmount: number;
    spentAmount: number;
    description?: string;
    percentage?: number;
  }[];
  createdBy: { _id: string; name: string; email: string };
  approvedBy?: { _id: string; name: string; email: string };
  approvedAt?: string;
  rejectionReason?: string;
}

export interface AvailableBudget {
  _id: string;
  name: string;
  description?: string;
  fiscalYear: number;
  totalAmount: number;
  categories: { name: string; allocatedAmount: number }[];
  createdBy: { name: string };
}

// Get project's assigned budget
export const getProjectAssignedBudget = async (projectId: string): Promise<AssignedBudget | null> => {
  const response = await apiClient.get(`/projects/${projectId}/assigned-budget`);
  return response.data.data;
};

// Assign budget to project
export const assignBudgetToProject = async (projectId: string, budgetId: string): Promise<void> => {
  await apiClient.post(`/projects/${projectId}/assign-budget`, { budgetId });
};

// Unassign budget from project
export const unassignBudgetFromProject = async (projectId: string): Promise<void> => {
  await apiClient.delete(`/projects/${projectId}/unassign-budget`);
};

// Get available budgets for assignment
export const getAvailableBudgets = async (): Promise<AvailableBudget[]> => {
  const response = await apiClient.get('/budgets/available');
  return response.data.data;
};
