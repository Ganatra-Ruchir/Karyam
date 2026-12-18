import api from './client';
import { normalizePage, type Page } from './pagination';

/**
 * Company expenses: spend charged to a project or budget. A team member's own
 * out-of-pocket spend is a reimbursement, not an expense. Amounts are paise.
 */

export const EXPENSE_CATEGORIES = ['travel', 'procurement', 'software', 'services', 'marketing', 'utilities', 'events', 'other'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export type ExpenseStatus = 'draft' | 'submitted' | 'approved' | 'rejected' | 'paid' | 'cancelled';

export interface ExpenseLine {
  _id?: string;
  description: string;
  quantity: number;
  unitPaise: number;
  amountPaise: number;
}

export interface Expense {
  _id: string;
  title?: string;
  category?: ExpenseCategory;
  description?: string;
  vendor?: string;
  invoiceNumber?: string;
  expenseDate?: string;
  project?: { _id: string; name?: string } | null;
  budget?: { _id: string; name?: string; fiscalYear?: string; totalAmount?: number } | null;
  lineItems: ExpenseLine[];
  amountPaise: number;
  receipts: string[];
  status: ExpenseStatus;
  teamMemberId?: { _id: string; firstName?: string; lastName?: string; teamMemberId?: string };
  submittedBy?: { _id: string; name?: string };
  approvedBy?: { _id: string; name?: string };
  paidBy?: { _id: string; name?: string };
  rejectionReason?: string;
  paymentReference?: string;
  paidAt?: string;
  createdAt: string;
  history?: Array<{ action: string; by?: { name?: string }; at: string; reason?: string }>;
}

export interface ExpenseDraft {
  title: string;
  category: ExpenseCategory;
  description?: string;
  vendor?: string;
  invoiceNumber?: string;
  expenseDate?: string;
  project?: string;
  budget?: string;
  /** Unit amounts in rupees. */
  lineItems: Array<{ description: string; quantity: number; unitAmount: number }>;
}

export interface ExpenseTargets {
  budgets: Array<{ _id: string; name?: string; fiscalYear?: string; totalAmount?: number }>;
  projects: Array<{ _id: string; name?: string }>;
}

const toForm = (draft: Partial<ExpenseDraft>, files: File[]): FormData | Partial<ExpenseDraft> => {
  if (!files.length) return draft;
  const form = new FormData();
  Object.entries(draft).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    form.append(key, key === 'lineItems' ? JSON.stringify(value) : String(value));
  });
  files.forEach((file) => form.append('receipts', file));
  return form;
};

export const expenseAPI = {
  list: async (params: { status?: string; page?: number; limit?: number } = {}): Promise<Page<Expense>> =>
    normalizePage<Expense>((await api.get('/expenses', { params })).data, params),
  get: async (id: string): Promise<Expense> => (await api.get(`/expenses/${id}`)).data?.data,
  targets: async (): Promise<ExpenseTargets> => (await api.get('/expenses/targets')).data?.data ?? { budgets: [], projects: [] },
  create: async (draft: ExpenseDraft, files: File[] = []): Promise<Expense> =>
    (await api.post('/expenses', toForm(draft, files))).data?.data,
  update: async (id: string, draft: Partial<ExpenseDraft>, files: File[] = []): Promise<Expense> =>
    (await api.put(`/expenses/${id}`, toForm(draft, files))).data?.data,
  submit: async (id: string): Promise<Expense> => (await api.post(`/expenses/${id}/submit`)).data?.data,
  cancel: async (id: string): Promise<Expense> => (await api.post(`/expenses/${id}/cancel`)).data?.data,
  approve: async (id: string): Promise<Expense> => (await api.patch(`/expenses/${id}/approve`)).data?.data,
  reject: async (id: string, reason: string): Promise<Expense> => (await api.patch(`/expenses/${id}/reject`, { reason })).data?.data,
  pay: async (id: string, paymentReference: string): Promise<Expense> =>
    (await api.patch(`/expenses/${id}/pay`, { paymentReference })).data?.data,
};

export default expenseAPI;
