import mongoose, { Document, Schema } from 'mongoose';

export interface ISandwichRule extends Document {
  name: string;
  department?: string;
  leaveTypes: string[];
  ruleType: 'none' | 'weekend_only' | 'holiday_only' | 'both' | 'extended';
  includeWeekends: boolean;
  includeHolidays: boolean;
  customDayCombinations?: {
    dayOfWeek: number[];
    description: string;
  };
  isDefault: boolean;
  isActive: boolean;
  priority: number;
  createdAt: Date;
  updatedAt: Date;
}

const sandwichRuleSchema = new Schema<ISandwichRule>({
  name: { type: String, required: true },
  department: { type: String, index: true },
  leaveTypes: [{ type: String, required: true }],
  ruleType: { 
    type: String, 
    enum: ['none', 'weekend_only', 'holiday_only', 'both', 'extended'], 
    default: 'none',
    index: true
  },
  includeWeekends: { type: Boolean, default: false },
  includeHolidays: { type: Boolean, default: false },
  customDayCombinations: {
    dayOfWeek: [{ type: Number, min: 0, max: 6 }],
    description: { type: String }
  },
  isDefault: { type: Boolean, default: false, index: true },
  isActive: { type: Boolean, default: true, index: true },
  priority: { type: Number, default: 0 }
}, { timestamps: true });

sandwichRuleSchema.index({ department: 1, isActive: 1 });
sandwichRuleSchema.index({ isDefault: 1, isActive: 1 });

export default mongoose.model<ISandwichRule>('SandwichRule', sandwichRuleSchema);
