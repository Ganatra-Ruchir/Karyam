import mongoose, { Document, Schema } from 'mongoose';

export interface IPerformanceImprovement extends Document {
  teamMember: mongoose.Types.ObjectId;
  manager: mongoose.Types.ObjectId;
  title: string;
  reason: string;
  status: 'active' | 'completed' | 'failed' | 'cancelled';
  startDate: Date;
  endDate: Date;
  reviewDate?: Date;
  areasOfConcern: Array<{
    area: string;
    description: string;
    severity: 'low' | 'medium' | 'high';
  }>;
  goals: Array<{
    description: string;
    targetDate: Date;
    status: 'pending' | 'in_progress' | 'completed' | 'not_met';
    completedAt?: Date;
    notes?: string;
  }>;
  supportProvided: string[];
  checkIns: Array<{
    date: Date;
    notes: string;
    progress: string;
    conductedBy: mongoose.Types.ObjectId;
  }>;
  outcome?: string;
  finalReview?: {
    date: Date;
    result: 'successful' | 'unsuccessful' | 'extended';
    comments: string;
    nextSteps?: string;
  };
}

const performanceImprovementSchema = new Schema<IPerformanceImprovement>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  manager: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true },
  title: { type: String, required: true, trim: true },
  reason: { type: String, required: true },
  status: { type: String, enum: ['active', 'completed', 'failed', 'cancelled'], default: 'active', index: true },
  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true },
  reviewDate: Date,
  areasOfConcern: [{
    area: { type: String, required: true },
    description: { type: String, required: true },
    severity: { type: String, enum: ['low', 'medium', 'high'], required: true }
  }],
  goals: [{
    description: { type: String, required: true },
    targetDate: { type: Date, required: true },
    status: { type: String, enum: ['pending', 'in_progress', 'completed', 'not_met'], default: 'pending' },
    completedAt: Date,
    notes: String
  }],
  supportProvided: [String],
  checkIns: [{
    date: { type: Date, required: true },
    notes: { type: String, required: true },
    progress: { type: String, required: true },
    conductedBy: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true }
  }],
  outcome: String,
  finalReview: {
    date: Date,
    result: { type: String, enum: ['successful', 'unsuccessful', 'extended'] },
    comments: String,
    nextSteps: String
  }
}, { timestamps: true });

performanceImprovementSchema.index({ teamMember: 1, status: 1 });
performanceImprovementSchema.index({ endDate: 1, status: 1 });

export default mongoose.model<IPerformanceImprovement>('PerformanceImprovement', performanceImprovementSchema);
