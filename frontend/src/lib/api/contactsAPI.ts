// path: frontend/src/lib/api/contactsAPI.ts
import api from './client';

/** Kept in step with CONTACT_CATEGORIES in backend/src/models/Contact.ts. */
export const CONTACT_CATEGORY_OPTIONS = [
  { value: 'vendor', label: 'Vendor' },
  { value: 'partner', label: 'Partner' },
  { value: 'donor', label: 'Donor' },
  { value: 'volunteer', label: 'Volunteer' },
] as const;

export type ContactCategory = (typeof CONTACT_CATEGORY_OPTIONS)[number]['value'];

export interface Contact {
  _id?: string;
  name: string;
  /** Mandatory — it is how everything downstream reaches a contact. */
  email: string;
  phone: string;
  /** A contact may be several of these at once. */
  categories?: ContactCategory[];
  /** Free-form: the organisation's own vendor taxonomy, not a fixed enum. */
  vendorTypes?: string[];
  /** Statutory identifiers and registered address. Asked for only when the
   *  contact is a vendor; never required, since paperwork can arrive later. */
  gstNumber?: string;
  panNumber?: string;
  registeredAddress?: string;
  company?: string;
  position?: string;
  address?: string;
  notes?: string;
  tags?: string[];
  /**
   * Where this contact is in the approval workflow. Absent on records written
   * before the workflow existed — those are already in the directory, so treat
   * an absent status as approved.
   */
  status?: ContactStatus;
  createdBy?: string;
  reviewedBy?: string;
  reviewedAt?: Date;
  /** Why it was rejected, so the proposer can correct it. */
  reviewNote?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export type ContactStatus = 'pending' | 'approved' | 'rejected';

/** Absent means a record that predates the workflow — already in the directory. */
export const contactStatusOf = (contact: Contact): ContactStatus =>
  contact.status ?? 'approved';

export const getContacts = async (): Promise<Contact[]> => {
  const response = await api.get('/contacts');
  return response.data;
};

export const getContact = async (id: string): Promise<Contact> => {
  const response = await api.get(`/contacts/${id}`);
  return response.data;
};

export const createContact = async (contactData: Contact): Promise<Contact> => {
  const response = await api.post('/contacts', contactData);
  return response.data;
};

export const updateContact = async (id: string, contactData: Partial<Contact>): Promise<Contact> => {
  const response = await api.put(`/contacts/${id}`, contactData);
  return response.data;
};

export const deleteContact = async (id: string): Promise<{ message: string }> => {
  const response = await api.delete(`/contacts/${id}`);
  return response.data;
};

export const searchContacts = async (query: string): Promise<Contact[]> => {
  const response = await api.get(`/contacts/search`, { params: { query } });
  return response.data;
};

/**
 * Create up to 500 contacts at once. Each row follows the single-create rules;
 * rows the server rejects come back by 1-based index with the reason.
 */
export const importContacts = async (
  rows: Array<Partial<Contact>>,
): Promise<{ created: number; failed: Array<{ row: number; message: string }> }> => {
  const response = await api.post('/contacts/import', { rows });
  return response.data;
};

/** Approve or reject a proposed contact. A rejection must say why. */
export const reviewContact = async (
  id: string,
  decision: Exclude<ContactStatus, 'pending'>,
  note?: string,
): Promise<Contact> => {
  const response = await api.patch(`/contacts/${id}/review`, { decision, note });
  return response.data;
};

export const contactsAPI = {
  getAll: getContacts,
  review: reviewContact,
  getById: getContact,
  create: createContact,
  update: updateContact,
  delete: deleteContact,
  search: searchContacts,
};

export default contactsAPI;
