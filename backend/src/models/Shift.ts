import mongoose, { Document, Schema } from 'mongoose';

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export interface IShift extends Document {
  name: string;
  type: 'day' | 'night' | 'rotational' | 'flexible';
  /** 'HH:mm' in the organisation's zone. An end before the start means the shift crosses midnight. */
  startTime: string;
  endTime: string;
  workDays: number[];
  isActive: boolean;
  nightShiftAllowance?: number;
  rotationPattern?: {
    sequence: string[];
    cycleDays: number;
  };
  /** Minutes. */
  breakDuration?: number;
  gracePeriodMinutes?: number;
  overtimeMultiplier?: number;
  createdAt: Date;
  updatedAt: Date;
}

const shiftSchema = new Schema<IShift>({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  type: { type: String, enum: ['day', 'night', 'rotational', 'flexible'], required: true, index: true },
  startTime: { type: String, required: true, match: [HHMM, 'startTime must be HH:mm'] },
  endTime: { type: String, required: true, match: [HHMM, 'endTime must be HH:mm'] },
  workDays: {
    type: [{ type: Number, min: 0, max: 6 }],
    default: [1, 2, 3, 4, 5],
    validate: { validator: (v: number[]) => Array.isArray(v) && v.length > 0 && new Set(v).size === v.length, message: 'workDays must list each working weekday once' },
  },
  isActive: { type: Boolean, default: true, index: true },
  nightShiftAllowance: { type: Number, default: 0, min: 0 },
  rotationPattern: {
    sequence: [{ type: String }],
    cycleDays: { type: Number, min: 1 }
  },
  breakDuration: { type: Number, default: 60, min: 0, max: 240 },
  gracePeriodMinutes: { type: Number, default: 15, min: 0, max: 120 },
  overtimeMultiplier: { type: Number, default: 1.5, min: 1, max: 4 }
}, { timestamps: true });

shiftSchema.index({ type: 1, isActive: 1 });

export default mongoose.model<IShift>('Shift', shiftSchema);
