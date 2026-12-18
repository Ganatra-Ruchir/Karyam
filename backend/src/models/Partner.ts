// project\backend\src\models\Partner.ts

import mongoose, { Schema, Document } from 'mongoose';

interface IAddress {
  street: string;
  city: string;
  state: string;
  zipCode: string;
  country: string;
}

export interface IPartner extends Document {
  name: string;
  email: string;
  phone: string;
  address: IAddress;
  contactPerson?: string;
  designation?: string;
  partnerType: 'regular' | 'wholesale' | 'vip';
  /** What kind of organisation this partner is. Required. */
  category: 'corporate' | 'government' | 'educational_institute' | 'ngo' | 'other';
  /** Indian tax identifiers, optional and normalised to upper case. */
  panNumber?: string;
  gstNumber?: string;
  taxId?: string;
  notes?: string;
  active: boolean;
  tags?: string[];
  createdAt: Date;
  updatedAt: Date;
  // Purchase history tracking
  lastPurchaseDate?: Date;
  totalOrders?: number;
  totalSpent?: number;
  creditLimit?: number;
  creditStatus?: 'good' | 'review' | 'hold';
  // Add the loyaltyPoints field
  loyaltyPoints?: number;
}

const PartnerSchema: Schema = new Schema(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [
        /^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/,
        'Please add a valid email'
      ]
    },
    phone: {
      type: String,
      required: [true, 'Phone number is required'],
      trim: true
    },
    address: {
      street: {
        type: String,
        required: [true, 'Street address is required']
      },
      city: {
        type: String,
        required: [true, 'City is required']
      },
      state: {
        type: String,
        required: [true, 'State is required']
      },
      zipCode: {
        type: String,
        required: [true, 'Zip code is required']
      },
      country: {
        type: String,
        required: [true, 'Country is required']
      }
    },
    contactPerson: {
      type: String,
      trim: true,
      maxlength: [100, 'Contact person name cannot exceed 100 characters']
    },
    designation: {
      type: String,
      trim: true,
      maxlength: [100, 'Designation cannot exceed 100 characters']
    },
    partnerType: {
      type: String,
      enum: ['regular', 'wholesale', 'vip'],
      default: 'regular'
    },
    category: {
      type: String,
      enum: {
        values: ['corporate', 'government', 'educational_institute', 'ngo', 'other'],
        message: 'Category must be one of: corporate, government, educational_institute, ngo, other',
      },
      required: [true, 'Category is required'],
      index: true,
    },
    // Stored upper-case so lookups and duplicate checks are not case-sensitive.
    panNumber: { type: String, trim: true, uppercase: true },
    gstNumber: { type: String, trim: true, uppercase: true },
    taxId: {
      type: String,
      trim: true
    },
    notes: {
      type: String
    },
    active: {
      type: Boolean,
      default: true
    },
    tags: [String],
    // Purchase history tracking fields
    lastPurchaseDate: {
      type: Date
    },
    totalOrders: {
      type: Number,
      default: 0
    },
    totalSpent: {
      type: Number,
      default: 0
    },
    creditLimit: {
      type: Number,
      default: 5000 // Default credit limit
    },
    creditStatus: {
      type: String,
      enum: ['good', 'review', 'hold'],
      default: 'good'
    },
    // Add loyaltyPoints field to schema
    loyaltyPoints: {
      type: Number,
      default: 0
    }
  },
  {
    timestamps: true
  }
);

// Add text index for searching
PartnerSchema.index({ name: 'text', email: 'text', 'address.city': 'text' });
PartnerSchema.index({ email: 1 });
PartnerSchema.index({ partnerType: 1, active: 1 });
PartnerSchema.index({ active: 1 });
PartnerSchema.index({ lastPurchaseDate: -1 });
PartnerSchema.index({ totalSpent: -1 });
PartnerSchema.index({ creditStatus: 1 });
PartnerSchema.index({ tags: 1 });

export default mongoose.model<IPartner>('Partner', PartnerSchema);
