/** Must stay in step with the `category` enum in backend/src/models/Partner.ts. */
export const PARTNER_CATEGORIES = [
  { value: 'corporate', label: 'Corporate' },
  { value: 'government', label: 'Government' },
  { value: 'educational_institute', label: 'Educational Institute' },
  { value: 'ngo', label: 'NGO' },
  { value: 'other', label: 'Other' },
] as const;

// path: frontend/src/lib/api/partnersAPI.ts
import api from './client';

export interface Partner {
  _id: string;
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
  designation?: string;
  partnerType: 'regular' | 'wholesale' | 'vip';
  /** Required. Kept in step with the Partner model's enum. */
  category: 'corporate' | 'government' | 'educational_institute' | 'ngo' | 'other';
  panNumber?: string;
  gstNumber?: string;
  taxId?: string;
  creditLimit?: number;
  creditStatus?: 'good' | 'review' | 'hold';
  notes?: string;
  active: boolean;
  totalOrders?: number;
  totalSpent?: number;
  lastPurchaseDate?: string;
  loyaltyPoints?: number;
  tags?: string[];
  createdAt: string;
  updatedAt: string;
}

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
  designation?: string;
  partnerType: 'regular' | 'wholesale' | 'vip';
  /** Required. Kept in step with the Partner model's enum. */
  category: 'corporate' | 'government' | 'educational_institute' | 'ngo' | 'other';
  panNumber?: string;
  gstNumber?: string;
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
  byType: Array<{ _id: string; count: number }>;
  byCountry: Array<{ _id: string; count: number }>;
  recentlyAdded: Partner[];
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

/** A project the partner leads or collaborates on (summary only — no finance). */
export interface PartnerProject {
  _id: string;
  name: string;
  status: 'planning' | 'active' | 'on-hold' | 'completed' | 'cancelled';
  priority?: 'low' | 'medium' | 'high' | 'critical';
  startDate: string;
  endDate?: string;
  isOngoing?: boolean;
  isArchived: boolean;
  role: 'lead' | 'collaborating';
  manager: string | null;
}

export interface PaginatedResponse<T> {
  data: T[];
  pagination: { total: number; page: number; limit: number; pages: number };
}

export const partnersAPI = {
  getAll: async (params: PartnerFilterParams = {}): Promise<PaginatedResponse<Partner>> => {
    const response = await api.get('/partners', { params });
    return response.data;
  },

  getById: async (id: string): Promise<Partner> => {
    const response = await api.get(`/partners/${id}`);
    return response.data;
  },

  create: async (partnerData: PartnerInput): Promise<Partner> => {
    const response = await api.post('/partners', partnerData);
    return response.data;
  },

  update: async (id: string, partnerData: Partial<PartnerInput>): Promise<Partner> => {
    const response = await api.put(`/partners/${id}`, partnerData);
    return response.data;
  },

  delete: async (id: string): Promise<{ message: string; partner?: Partner }> => {
    const response = await api.delete(`/partners/${id}`);
    return response.data;
  },

  getByType: async (type: 'regular' | 'wholesale' | 'vip'): Promise<Partner[]> => {
    const response = await api.get(`/partners/type/${type}`);
    return response.data;
  },

  getByTag: async (tag: string): Promise<Partner[]> => {
    const response = await api.get(`/partners/tag/${encodeURIComponent(tag)}`);
    return response.data;
  },

  search: async (query: string): Promise<Partner[]> => {
    const response = await api.get('/partners/search', { params: { q: query } });
    return response.data;
  },

  getProjects: async (id: string, params: { page?: number; limit?: number } = {}): Promise<PaginatedResponse<PartnerProject>> => {
    const response = await api.get(`/partners/${id}/projects`, { params });
    return response.data;
  },

  getStats: async (): Promise<PartnerStats> => {
    const response = await api.get('/partners/stats');
    return response.data;
  },

  updateStatus: async (id: string, active: boolean): Promise<Partner> => {
    const response = await api.patch(`/partners/${id}/status`, { active });
    return response.data;
  },

  addTags: async (id: string, tags: string[]): Promise<Partner> => {
    const response = await api.patch(`/partners/${id}/tags/add`, { tags });
    return response.data;
  },

  removeTags: async (id: string, tags: string[]): Promise<Partner> => {
    const response = await api.patch(`/partners/${id}/tags/remove`, { tags });
    return response.data;
  },

  // GET /partners/:id/credit-check has no route on the server and nothing called
  // this, so validateCredit is gone rather than left as a method that 404s. It
  // was an order-flow concept, from the same inventory-ERP layer as the products
  // and orders APIs removed alongside it.
};

export const getAllPartners = partnersAPI.getAll;
export const getPartnerById = partnersAPI.getById;
export const createPartner = partnersAPI.create;
export const updatePartner = partnersAPI.update;
export const deletePartner = partnersAPI.delete;
export const getPartnersByType = partnersAPI.getByType;
export const getPartnersByTag = partnersAPI.getByTag;
export const searchPartners = partnersAPI.search;
export const getPartnerStats = partnersAPI.getStats;
export const getPartnerProjects = partnersAPI.getProjects;
export const updatePartnerStatus = partnersAPI.updateStatus;
export const addPartnerTags = partnersAPI.addTags;
export const removePartnerTags = partnersAPI.removeTags;

export default partnersAPI;
