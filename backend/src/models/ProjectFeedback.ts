// path: backend/src/models/ProjectFeedback.ts

import mongoose, { Document, Schema } from 'mongoose';

export interface IProjectFeedback extends Document {
  project: mongoose.Types.ObjectId;
  rating: number;
  comment: string;
  feedbackId: string;
  createdBy: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const projectFeedbackSchema = new Schema<IProjectFeedback>({
  project: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
  rating: { type: Number, required: true, min: 1, max: 5 },
  comment: { type: String, default: '', maxlength: 2000, trim: true },
  feedbackId: { type: String, required: true, unique: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true }
}, { timestamps: true });

// One feedback per user per project
projectFeedbackSchema.index({ project: 1, createdBy: 1 }, { unique: true });

export default mongoose.model<IProjectFeedback>('ProjectFeedback', projectFeedbackSchema);
