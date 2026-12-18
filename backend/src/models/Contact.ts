// backend/src/models/Contact.ts
import mongoose, { Schema, Document } from 'mongoose';
import { CONTACT_STATUS, CONTACT_STATUSES, type ContactStatus } from '../constants/contactApproval';

/** A contact can be several of these at once — a vendor who also donates. */
export const CONTACT_CATEGORIES = ['vendor', 'partner', 'donor', 'volunteer'] as const;
export type ContactCategory = (typeof CONTACT_CATEGORIES)[number];

export interface IContact extends Document {
  name: string;
  email: string;
  phone: string;
  categories: ContactCategory[];
  /**
   * Free-form rather than an enum: what counts as a type of vendor is the
   * organisation's own taxonomy, and hardcoding a list here would force a
   * redeploy every time they add one. Only meaningful when `categories`
   * includes 'vendor'.
   */
  vendorTypes: string[];
  /**
   * Statutory identifiers and the address a vendor is registered at. Only
   * meaningful when `categories` includes 'vendor'; the form asks for them only
   * then, and nothing here requires them, because a vendor may be onboarded
   * before its paperwork arrives.
   *
   * Stored uppercase and unspaced. GST and PAN are case-insensitive in practice
   * and are quoted inconsistently, so normalising on the way in is what makes
   * two records for one vendor findable as duplicates later.
   */
  gstNumber?: string;
  panNumber?: string;
  registeredAddress?: string;
  company?: string;
  position?: string;
  address?: string;
  notes?: string;
  tags?: string[];
  createdBy: mongoose.Types.ObjectId;
  /**
   * Where this contact is in the approval workflow.
   *
   * Anyone may propose a contact; only an approver admits one to the shared
   * directory. Until then it is the proposer's own draft — visible to them and
   * to the people who decide, and to nobody else.
   */
  status: ContactStatus;
  reviewedBy?: mongoose.Types.ObjectId;
  reviewedAt?: Date;
  /** Why it was rejected, so the proposer can correct and resubmit. */
  reviewNote?: string;
  createdAt: Date;
  updatedAt: Date;
}

const ContactSchema: Schema = new Schema(
  {
    name: { type: String, required: [true, 'Name is required'], trim: true },
    // Email is now mandatory: it is how everything downstream reaches a contact.
    email: {
      type: String,
      required: [true, 'Email is required'],
      trim: true,
      lowercase: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Please add a valid email'],
    },
    phone: { type: String, required: [true, 'Phone number is required'], trim: true },
    categories: {
      type: [{ type: String, enum: CONTACT_CATEGORIES }],
      default: [],
      index: true,
    },
    vendorTypes: { type: [String], default: [] },
    // 15 characters: 2 state code, 10 PAN, 1 entity number, 1 'Z', 1 checksum.
    gstNumber: {
      type: String,
      trim: true,
      uppercase: true,
      match: [/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/, 'Please add a valid 15-character GST number'],
    },
    // 10 characters: 5 letters, 4 digits, 1 letter.
    panNumber: {
      type: String,
      trim: true,
      uppercase: true,
      match: [/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'Please add a valid 10-character PAN'],
    },
    registeredAddress: { type: String, trim: true },
    company: { type: String, required: false },
    position: { type: String, required: false },
    address: { type: String, required: false },
    notes: { type: String, required: false },
    tags: [{ type: String, required: false }],
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    // Defaults to pending: a contact is admitted to the shared directory by a
    // decision, never by arriving. Records written before the workflow existed
    // carry no `status`, and are read as approved — see APPROVED_FILTER.
    status: {
      type: String,
      enum: CONTACT_STATUSES,
      default: CONTACT_STATUS.PENDING,
      index: true,
    },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: { type: Date },
    reviewNote: { type: String, trim: true, maxlength: 500 },
  },
  {
    timestamps: true,
  }
);

// Add index for better search performance
ContactSchema.index({ name: 'text', email: 'text', phone: 'text', company: 'text' });

export default mongoose.model<IContact>('Contact', ContactSchema);