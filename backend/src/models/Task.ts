//path: backend/src/models/Task.ts

import mongoose, { Document, Schema } from 'mongoose';

export interface IChecklistItem {
  _id?: mongoose.Types.ObjectId;
  title: string;
  completed: boolean;
  completedAt?: Date;
  completedBy?: mongoose.Types.ObjectId;
  order: number;
}

export interface ITimerSession {
  _id?: mongoose.Types.ObjectId;
  startedAt: Date;
  endedAt?: Date;
  durationSeconds?: number;
  user: mongoose.Types.ObjectId;
}

export interface IActiveTimerSession {
  startedAt: Date;
  user: mongoose.Types.ObjectId;
}

export interface IActivityLogEntry {
  _id?: mongoose.Types.ObjectId;
  action: string;
  description: string;
  user: mongoose.Types.ObjectId;
  timestamp: Date;
  meta?: Record<string, any>;
}

export type TaskCategory =
  | 'Coordination'
  | 'Documentation'
  | 'Execution'
  | 'Planning'
  | 'Monitoring'
  | 'Field Work'
  | 'Communication'
  | 'Procurement'
  | 'Training'
  | 'Research'
  | 'Design'
  | 'Follow up';

export interface ITask extends Document {
  title: string;
  description: string;
  status: 'todo' | 'in-progress' | 'review' | 'feedback' | 'completed';
  priority: 'low' | 'medium' | 'high' | 'critical';
  category?: TaskCategory;
  project?: mongoose.Types.ObjectId;
  assignedTo: mongoose.Types.ObjectId;
  assignedBy: mongoose.Types.ObjectId;
  taskType: 'general' | 'project';
  dueDate?: Date;
  estimatedHours: number;
  actualHours: number;
  tags: string[];
  attachments: {
    _id?: mongoose.Types.ObjectId;
    name: string;
    url: string;
    /** Bytes for an uploaded file. A link has no size. */
    size?: number;
    /**
     * How the work was submitted. Optional because a `.lean()` read of a record
     * written before links existed carries no such field — absent means 'file'.
     */
    kind?: 'file' | 'link';
    uploadedBy: mongoose.Types.ObjectId;
    uploadedAt: Date;
  }[];
  comments: {
    _id?: mongoose.Types.ObjectId;
    user: mongoose.Types.ObjectId;
    comment: string;
    mentions: mongoose.Types.ObjectId[];
    createdAt: Date;
  }[];
  // Checklist
  checklist: IChecklistItem[];
  // Timer tracking
  timerSessions: ITimerSession[];
  totalTimerSeconds: number;
  activeTimerSession?: IActiveTimerSession;
  // Nested tasks
  parentTask?: mongoose.Types.ObjectId;
  // Activity log
  activityLog: IActivityLogEntry[];
  isOverdue: boolean;
  completedAt?: Date;
  assignedAt: Date;
  assignDate?: Date; // User-assignable date for start or official assignment
  delays: {
    status: string;
    reason: string;
    timestamp: Date;
  }[];
  feedback?: mongoose.Types.ObjectId; // Reference to TaskFeedback
  // The assignee's own attestation that their part is finished. Distinct from
  // `status`: the work can be submitted without the reviewer having accepted it.
  completedFromMySide: boolean;
  completedFromMySideAt?: Date;
  // Who is expected to review this task's submission. Defaults to whoever
  // assigned it; an admin may reassign it. Distinct from `review.reviewedBy`,
  // which records who actually did.
  reviewer?: mongoose.Types.ObjectId;
  // When the submission entered review, and by when feedback is expected.
  reviewRequestedAt?: Date;
  reviewDueAt?: Date;
  // Given by the assignee when submitting after the due date (plus grace).
  lateSubmissionReason?: string;
  // Outcome of the reviewer's decision on the submission.
  review?: {
    decision: 'approved' | 'rework';
    rating?: number;          // 1-5, recorded on approval
    reason?: string;          // mandatory when rework is requested
    reviewedBy: mongoose.Types.ObjectId;
    reviewedAt: Date;
  };
  isArchived: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const taskSchema = new Schema<ITask>({
  title: { type: String, required: true, trim: true, maxlength: 200 },
  description: { type: String, trim: true, maxlength: 2000, default: '' },
  status: {
    type: String,
    enum: ['todo', 'in-progress', 'review', 'feedback', 'completed'],
    default: 'todo'
  },
  priority: {
    type: String,
    enum: ['low', 'medium', 'high', 'critical'],
    default: 'medium'
  },
  category: {
    type: String,
    enum: [
      'Coordination', 'Documentation', 'Execution', 'Planning', 'Monitoring',
      'Field Work', 'Communication', 'Procurement', 'Training', 'Research',
      'Design', 'Follow up'
    ]
  },
  project: { type: Schema.Types.ObjectId, ref: 'Project' },
  assignedTo: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  assignedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  taskType: { type: String, enum: ['general', 'project'], default: 'general' },
  dueDate: { type: Date },
  estimatedHours: { type: Number, default: 0, min: 0 },
  actualHours: { type: Number, default: 0, min: 0 },
  reviewer: { type: Schema.Types.ObjectId, ref: 'User', index: true },
  reviewRequestedAt: { type: Date },
  reviewDueAt: { type: Date, index: true },
  lateSubmissionReason: { type: String, trim: true, maxlength: 1000 },
  tags: [{ type: String, trim: true }],
  attachments: [{
    name: { type: String, required: true },
    url: { type: String, required: true },
    // Optional: a link — a shared drive, a repository, a deployed page — has no
    // byte count, and requiring one is what made link-only submission
    // impossible. Uploaded files still carry theirs.
    size: { type: Number },
    // Defaults to 'file' so attachments written before links existed keep
    // rendering and downloading as they always did.
    kind: { type: String, enum: ['file', 'link'], default: 'file' },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    uploadedAt: { type: Date, default: Date.now }
  }],
  comments: [{
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    comment: { type: String, required: true, trim: true, maxlength: 1000 },
    mentions: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    createdAt: { type: Date, default: Date.now }
  }],
  checklist: [{
    title: { type: String, required: true, trim: true, maxlength: 300 },
    completed: { type: Boolean, default: false },
    completedAt: { type: Date },
    completedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    order: { type: Number, default: 0 }
  }],
  timerSessions: [{
    startedAt: { type: Date, required: true },
    endedAt: { type: Date },
    durationSeconds: { type: Number },
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true }
  }],
  totalTimerSeconds: { type: Number, default: 0 },
  activeTimerSession: {
    startedAt: { type: Date },
    user: { type: Schema.Types.ObjectId, ref: 'User' }
  },
  parentTask: { type: Schema.Types.ObjectId, ref: 'Task' },
  activityLog: [{
    action: { type: String, required: true },
    description: { type: String, required: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    timestamp: { type: Date, default: Date.now },
    meta: { type: Schema.Types.Mixed }
  }],
  isOverdue: { type: Boolean, default: false },
  completedAt: { type: Date },
  assignedAt: { type: Date, default: Date.now },
  assignDate: { type: Date, default: Date.now },
  delays: [{
    status: { type: String, required: true },
    reason: { type: String, required: true },
    timestamp: { type: Date, default: Date.now }
  }],
  feedback: { type: Schema.Types.ObjectId, ref: 'TaskFeedback' },
  completedFromMySide: { type: Boolean, default: false },
  completedFromMySideAt: { type: Date },
  review: {
    type: new Schema({
      decision: { type: String, enum: ['approved', 'rework'], required: true },
      rating: { type: Number, min: 1, max: 5 },
      reason: { type: String, trim: true, maxlength: 2000 },
      reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
      reviewedAt: { type: Date, default: Date.now }
    }, { _id: false }),
    required: false,
    default: undefined
  },
  isArchived: { type: Boolean, default: false }
}, { timestamps: true });

// Validation: Project tasks must have a project
taskSchema.pre('save', async function () {
  if (this.taskType === 'project' && !this.project) {
    throw new Error('Project tasks must have a project assigned');
  }

  // Set completedAt when status changes to completed
  if (this.isModified('status') && this.status === 'completed' && !this.completedAt) {
    this.completedAt = new Date();
  }

  // Update isOverdue flag.
  //
  // Against the END of the due day in the organisation's zone, not the stored
  // UTC midnight. Comparing with the raw `dueDate` marked a task overdue from
  // the first moment of the day it was due — so a task due tomorrow was already
  // flagged today on any server running ahead of the organisation's zone.
  if (this.dueDate && this.status !== 'completed') {
    const { resolveOrgTimeZone } = await import('./AdminSettings');
    const { isPastDue } = await import('../constants/taskRules');
    this.isOverdue = isPastDue(this.dueDate, await resolveOrgTimeZone());
  } else {
    this.isOverdue = false;
  }
});

// Critical indexes for performance
taskSchema.index({ status: 1 });
taskSchema.index({ project: 1 });
taskSchema.index({ assignedTo: 1 });
taskSchema.index({ assignedBy: 1 });
taskSchema.index({ dueDate: 1 });
taskSchema.index({ priority: 1 });
taskSchema.index({ taskType: 1 });
taskSchema.index({ isOverdue: 1 });
taskSchema.index({ status: 1, assignedTo: 1 });
taskSchema.index({ project: 1, status: 1 });
taskSchema.index({ dueDate: 1, status: 1 });
taskSchema.index({ taskType: 1, assignedTo: 1 });
taskSchema.index({ assignedTo: 1, status: 1, dueDate: 1 });
taskSchema.index({ tags: 1 });
taskSchema.index({ parentTask: 1 });
taskSchema.index({ createdAt: -1 });
taskSchema.index({ category: 1 });

export default mongoose.model<ITask>('Task', taskSchema);