import mongoose, { Document, Schema } from 'mongoose';

export interface IPerformanceReview extends Document {
  teamMember: mongoose.Types.ObjectId;
  reviewer: mongoose.Types.ObjectId;
  reviewCycle: string;
  reviewPeriod: { startDate: Date; endDate: Date };
  reviewType: 'annual' | 'quarterly' | 'probation' | 'project' | 'custom';
  status: 'draft' | 'pending' | 'in_progress' | 'completed' | 'acknowledged';
  overallRating: number;
  ratings: Array<{
    competency: string;
    rating: number;
    comments?: string;
  }>;
  strengths: string[];
  areasForImprovement: string[];
  achievements: string[];
  goals: string[];
  reviewerComments: string;
  teamMemberComments?: string;
  acknowledgedAt?: Date;
  dueDate: Date;
  completedAt?: Date;
}

const performanceReviewSchema = new Schema<IPerformanceReview>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  reviewer: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true },
  reviewCycle: { type: String, required: true },
  reviewPeriod: {
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true }
  },
  reviewType: { type: String, enum: ['annual', 'quarterly', 'probation', 'project', 'custom'], default: 'quarterly' },
  status: { type: String, enum: ['draft', 'pending', 'in_progress', 'completed', 'acknowledged'], default: 'draft', index: true },
  overallRating: { type: Number, min: 1, max: 5 },
  ratings: [{
    competency: { type: String, required: true },
    rating: { type: Number, required: true, min: 1, max: 5 },
    comments: String,
    _id: false
  }],
  strengths: [String],
  areasForImprovement: [String],
  achievements: [String],
  goals: [String],
  reviewerComments: { type: String, required: true },
  teamMemberComments: String,
  acknowledgedAt: Date,
  dueDate: { type: Date, required: true },
  completedAt: Date
}, { timestamps: true });

performanceReviewSchema.index({ teamMember: 1, reviewCycle: 1 });
performanceReviewSchema.index({ reviewer: 1, status: 1 });
performanceReviewSchema.index({ status: 1, dueDate: 1 });

export default mongoose.model<IPerformanceReview>('PerformanceReview', performanceReviewSchema);
