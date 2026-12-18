import mongoose, { Schema, Document } from 'mongoose';

export interface INotification extends Document {
  type: 'LOW_STOCK' | 'OUT_OF_STOCK' | 'STOCK_ALERT'
    | 'TASK_ASSIGNED' | 'TASK_COMMENT' | 'TASK_STATUS_CHANGED' | 'TASK_UPDATED'
    | 'TASK_SUBMITTED' | 'TASK_REWORK_REQUESTED' | 'TASK_FEEDBACK'
    | 'MEETING_SCHEDULED' | 'MEETING_UPDATED' | 'MEETING_CANCELLED' | 'MEETING_REMOVED'
    | 'PLANNER_TASK_ASSIGNED'
    | 'MESSAGE_RECEIVED'
    | 'ALLOCATION_ASSIGNED' | 'ALLOCATION_OVERLOAD'
    | 'REIMBURSEMENT_APPROVED' | 'REIMBURSEMENT_REJECTED'
    | 'TASK_SUBMISSION_DEADLINE'
    | 'POLICY_PUBLISHED' | 'POLICY_REMINDER' | 'POLICY_OVERDUE' | 'POLICY_EXPIRING'
    | 'CONTRACT_EXPIRING' | 'SERVICE_AGREEMENT_EXPIRING'
    | 'APPROVAL_REQUIRED' | 'APPROVAL_DECIDED' | 'PAYSLIP_RELEASED'
    | 'CHAMPION_NOMINATED' | 'CHAMPION_ANNOUNCED'
    | 'WORK_HOURS_ALERT'
    | 'LEAVE_APPROVED' | 'LEAVE_REJECTED' | 'LEAVE_REQUEST_PENDING'
    | 'LEAVE_COMMENT_MENTION' | 'LEAVE_HANDOVER_ASSIGNED'
    | 'ATTENDANCE_REVIEW_RESOLVED' | 'ATTENDANCE_REVIEW_REQUIRED'
    | 'SIGNUP_PENDING_APPROVAL' | 'SIGNUP_APPROVED' | 'SIGNUP_REJECTED'
    | 'CONTACT_PENDING_APPROVAL' | 'CONTACT_APPROVED' | 'CONTACT_REJECTED'
    | 'HR_LIFECYCLE' | 'TRAINING' | 'PERFORMANCE';
  title: string;
  message: string;
  productId?: mongoose.Types.ObjectId;
  taskId?: mongoose.Types.ObjectId;
  policyId?: mongoose.Types.ObjectId;
  meetingId?: mongoose.Types.ObjectId;
  userId?: mongoose.Types.ObjectId;
  isRead: boolean;
  createdAt: Date;
}

const NotificationSchema: Schema = new Schema(
  {
    type: {
      type: String,
      enum: [
        'LOW_STOCK', 'OUT_OF_STOCK', 'STOCK_ALERT',
        'TASK_ASSIGNED', 'TASK_COMMENT', 'TASK_STATUS_CHANGED', 'TASK_UPDATED',
        'TASK_SUBMITTED', 'TASK_REWORK_REQUESTED', 'TASK_FEEDBACK',
        'MEETING_SCHEDULED', 'MEETING_UPDATED', 'MEETING_CANCELLED', 'MEETING_REMOVED',
        'PLANNER_TASK_ASSIGNED',
        'MESSAGE_RECEIVED',
        'ALLOCATION_ASSIGNED', 'ALLOCATION_OVERLOAD',
        'REIMBURSEMENT_APPROVED', 'REIMBURSEMENT_REJECTED',
        'TASK_SUBMISSION_DEADLINE',
        'POLICY_PUBLISHED', 'POLICY_REMINDER', 'POLICY_OVERDUE', 'POLICY_EXPIRING',
        'CONTRACT_EXPIRING', 'SERVICE_AGREEMENT_EXPIRING',
        'APPROVAL_REQUIRED', 'APPROVAL_DECIDED', 'PAYSLIP_RELEASED',
        'CHAMPION_NOMINATED', 'CHAMPION_ANNOUNCED',
        'WORK_HOURS_ALERT',
        'LEAVE_APPROVED', 'LEAVE_REJECTED', 'LEAVE_REQUEST_PENDING',
        'LEAVE_COMMENT_MENTION', 'LEAVE_HANDOVER_ASSIGNED',
        'ATTENDANCE_REVIEW_RESOLVED', 'ATTENDANCE_REVIEW_REQUIRED',
        'SIGNUP_PENDING_APPROVAL', 'SIGNUP_APPROVED', 'SIGNUP_REJECTED',
        'CONTACT_PENDING_APPROVAL', 'CONTACT_APPROVED', 'CONTACT_REJECTED',
        'HR_LIFECYCLE', 'TRAINING', 'PERFORMANCE'
      ],
      required: true
    },
    title: {
      type: String,
      required: true
    },
    message: {
      type: String,
      required: true
    },
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product'
    },
    taskId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Task'
    },
    policyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Policy'
    },
    meetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting'
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    isRead: {
      type: Boolean,
      default: false
    }
  },
  {
    timestamps: true
  }
);

NotificationSchema.index({ userId: 1, isRead: 1, createdAt: -1 });
// Backs the bell's newest-first cursor paging over all of a user's notifications.
NotificationSchema.index({ userId: 1, createdAt: -1, _id: -1 });

export default mongoose.model<INotification>('Notification', NotificationSchema);
