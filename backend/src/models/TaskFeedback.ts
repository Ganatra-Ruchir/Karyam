//path: backend/src/models/TaskFeedback.ts

import mongoose, { Document, Schema } from 'mongoose';

export interface ITaskFeedback extends Document {
  taskId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId; // The person giving the feedback (usually the assigner)
  rating: number; // 1-5
  comment: string;
  feedbackId: string; // Unique human-readable ID or just MongoDB ID as string
  type: 'completion' | 'periodic';
  /**
   * Which side of the task this feedback comes from.
   *
   * Review used to be one-directional: only the assigner's rating existed, and
   * it also closed the task. Both parties may now rate the collaboration, so the
   * side has to be recorded — it is what decides whether a piece of feedback
   * finalises the task (reviewer) or is simply the assignee's view of how the
   * work was handed to them (assignee).
   */
  authorRole: 'reviewer' | 'assignee';
  createdAt: Date;
  updatedAt: Date;
}

const taskFeedbackSchema = new Schema<ITaskFeedback>({
  taskId: { type: Schema.Types.ObjectId, ref: 'Task', required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  rating: { type: Number, required: true, min: 1, max: 5 },
  comment: { type: String, trim: true, maxlength: 2000 },
  feedbackId: { type: String, required: true, unique: true },
  type: { 
    type: String, 
    enum: ['completion', 'periodic'], 
    default: 'completion' 
  },
  authorRole: {
    type: String,
    enum: ['reviewer', 'assignee'],
    default: 'reviewer',
    index: true,
  }
}, { timestamps: true });

// One completion rating per person per task per side. `authorRole` is part of
// the key so the reviewer's rating and the assignee's rating can coexist —
// without it the second one to arrive would collide on the old three-field index.
taskFeedbackSchema.index({ taskId: 1, userId: 1, type: 1, authorRole: 1 }, { unique: true });

export default mongoose.model<ITaskFeedback>('TaskFeedback', taskFeedbackSchema);
