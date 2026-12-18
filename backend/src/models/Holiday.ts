import mongoose, { Document, Schema } from 'mongoose';

export interface IHoliday extends Document {
  name: string;
  date: Date;
  type: 'public' | 'optional' | 'restricted' | 'floating';
  departments?: string[];
  locations?: string[];
  offices?: string[];
  region?: string;
  state?: string;
  country?: string;
  description?: string;
  isFloating: boolean;
  maxFloatingSelections?: number;
  isActive: boolean;
  year: number;
  createdAt: Date;
  updatedAt: Date;
}

const holidaySchema = new Schema<IHoliday>({
  name: { type: String, required: true },
  date: { type: Date, required: true, index: true },
  type: { type: String, enum: ['public', 'optional', 'restricted', 'floating'], default: 'public', index: true },
  departments: [{ type: String }],
  locations: [{ type: String, index: true }],
  offices: [{ type: String, index: true }],
  region: { type: String, index: true },
  state: { type: String, index: true },
  country: { type: String, index: true },
  description: { type: String },
  isFloating: { type: Boolean, default: false, index: true },
  maxFloatingSelections: { type: Number, default: 0 },
  isActive: { type: Boolean, default: true, index: true },
  year: { type: Number, required: true, index: true }
}, { timestamps: true });

holidaySchema.index({ date: 1, isActive: 1 });
holidaySchema.index({ year: 1, country: 1, state: 1 });
holidaySchema.index({ locations: 1, isActive: 1 });
holidaySchema.index({ type: 1, isActive: 1 });

export default mongoose.model<IHoliday>('Holiday', holidaySchema);
