import mongoose, { Document, Schema } from 'mongoose';

export interface IGoal extends Document {
  teamMember: mongoose.Types.ObjectId;
  title: string;
  description: string;
  type: 'OKR' | 'KPI' | 'personal' | 'team' | 'company';
  category: string;
  priority: 'low' | 'medium' | 'high' | 'critical';
  status: 'not_started' | 'in_progress' | 'at_risk' | 'completed' | 'cancelled';
  progress: number;
  targetValue?: number;
  currentValue?: number;
  unit?: string;
  startDate: Date;
  dueDate: Date;
  completedAt?: Date;
  keyResults?: Array<{
    description: string;
    targetValue: number;
    currentValue: number;
    unit: string;
    completed: boolean;
  }>;
  milestones?: Array<{
    title: string;
    dueDate: Date;
    completed: boolean;
    completedAt?: Date;
  }>;
  assignedBy?: mongoose.Types.ObjectId;
  linkedReview?: mongoose.Types.ObjectId;
  notes?: string;
}

const goalSchema = new Schema<IGoal>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  title: { type: String, required: true, trim: true },
  description: { type: String, required: true },
  type: { type: String, enum: ['OKR', 'KPI', 'personal', 'team', 'company'], default: 'personal' },
  category: { type: String, required: true },
  priority: { type: String, enum: ['low', 'medium', 'high', 'critical'], default: 'medium' },
  status: { type: String, enum: ['not_started', 'in_progress', 'at_risk', 'completed', 'cancelled'], default: 'not_started', index: true },
  progress: { type: Number, default: 0, min: 0, max: 100 },
  targetValue: Number,
  currentValue: { type: Number, default: 0 },
  unit: String,
  startDate: { type: Date, required: true },
  dueDate: { type: Date, required: true },
  completedAt: Date,
  keyResults: [{
    description: { type: String, required: true },
    targetValue: { type: Number, required: true },
    currentValue: { type: Number, default: 0 },
    unit: String,
    completed: { type: Boolean, default: false },
    _id: false
  }],
  milestones: [{
    title: { type: String, required: true },
    dueDate: { type: Date, required: true },
    completed: { type: Boolean, default: false },
    completedAt: Date
  }],
  assignedBy: { type: Schema.Types.ObjectId, ref: 'TeamMember' },
  linkedReview: { type: Schema.Types.ObjectId, ref: 'PerformanceReview' },
  notes: String
}, { timestamps: true });

goalSchema.index({ teamMember: 1, status: 1 });
goalSchema.index({ dueDate: 1, status: 1 });

export default mongoose.model<IGoal>('Goal', goalSchema);
