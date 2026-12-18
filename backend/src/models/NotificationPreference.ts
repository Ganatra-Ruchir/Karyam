import mongoose, { Document, Schema } from 'mongoose';

// Categories map to families of notification types that fire from controllers.
// When a user toggles a category off, the matching dispatch points skip
// creating the in-app Notification record and skip sending email.
// Categories deliberately omit features that have no backend dispatch yet
// (e.g. payroll-finalized) — we don't ship UI toggles that don't do anything.
export const NOTIFICATION_CATEGORIES = [
  'tasks',      // TASK_ASSIGNED / TASK_COMMENT / TASK_STATUS_CHANGED / TASK_UPDATED
  'leave',      // LEAVE_APPROVED / LEAVE_REJECTED / LEAVE_REQUEST_PENDING
  'attendance', // WORK_HOURS_ALERT
  'policies',   // POLICY_PUBLISHED / POLICY_REMINDER / POLICY_OVERDUE / POLICY_EXPIRING
  'meetings',   // MEETING_SCHEDULED / MEETING_UPDATED / MEETING_CANCELLED / MEETING_REMOVED
  'messages',   // MESSAGE_RECEIVED
  'allocations', // ALLOCATION_ASSIGNED / ALLOCATION_OVERLOAD
] as const;

export type NotificationCategory = typeof NOTIFICATION_CATEGORIES[number];

export interface INotificationPreference extends Document {
  userId: mongoose.Types.ObjectId;
  inApp: Record<NotificationCategory, boolean>;
  email: Record<NotificationCategory, boolean>;
  createdAt: Date;
  updatedAt: Date;
}

const defaultsAllOn = () =>
  Object.fromEntries(NOTIFICATION_CATEGORIES.map(c => [c, true])) as Record<NotificationCategory, boolean>;

const NotificationPreferenceSchema = new Schema<INotificationPreference>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
    inApp: {
      type: Map,
      of: Boolean,
      default: defaultsAllOn,
    },
    email: {
      type: Map,
      of: Boolean,
      default: defaultsAllOn,
    },
  },
  { timestamps: true }
);

export default mongoose.model<INotificationPreference>('NotificationPreference', NotificationPreferenceSchema);
