// path: backend/src/models/PerformanceFeedback.ts

import mongoose, { Document, Schema } from 'mongoose';

export interface IPerformanceFeedback extends Document {
  teamMember: mongoose.Types.ObjectId;
  provider: mongoose.Types.ObjectId;
  feedbackType: 'self' | 'manager' | 'peer' | 'subordinate' | 'customer';
  linkedReview?: mongoose.Types.ObjectId;
  ratings: Array<{
    competency: string;
    rating: number;
    comments?: string;
  }>;
  strengths: string[];
  improvements: string[];
  generalComments: string;
  isAnonymous: boolean;
  status: 'pending' | 'submitted' | 'reviewed';
  submittedAt?: Date;
}

const performanceFeedbackSchema = new Schema<IPerformanceFeedback>({
  // The subject is a TeamMember (what every form sends); the provider is the
  // login that wrote it. Keying the subject as a User meant nobody's own
  // feedback ever matched their login, and populate returned null.
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  provider: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  feedbackType: { type: String, enum: ['self', 'manager', 'peer', 'subordinate', 'customer'], required: true },
  linkedReview: { type: Schema.Types.ObjectId, ref: 'PerformanceReview' },
  ratings: [{
    competency: { type: String, required: true },
    rating: { type: Number, required: true, min: 1, max: 5 },
    comments: String,
    _id: false
  }],
  strengths: [String],
  improvements: [String],
  generalComments: { type: String, required: true },
  isAnonymous: { type: Boolean, default: false },
  status: { type: String, enum: ['pending', 'submitted', 'reviewed'], default: 'pending', index: true },
  submittedAt: Date
}, { timestamps: true });

performanceFeedbackSchema.index({ teamMember: 1, feedbackType: 1 });
performanceFeedbackSchema.index({ linkedReview: 1 });

export default mongoose.model<IPerformanceFeedback>('PerformanceFeedback', performanceFeedbackSchema);
