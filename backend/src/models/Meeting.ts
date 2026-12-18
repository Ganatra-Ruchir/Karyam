//path: backend/src/models/Meeting.ts

import mongoose, { Document, Schema } from 'mongoose';

/**
 * A scheduled meeting.
 *
 * `startsAt`/`endsAt` are absolute instants, not a date plus an HH:MM string. The
 * reminder cron and the "is this in the past" checks both compare against `now`,
 * and a date+time-string pair cannot be compared or indexed without reconstructing
 * it on every read. The daily and monthly calendar views range-query `startsAt`.
 */

export type MeetingStatus = 'scheduled' | 'cancelled' | 'completed';

export interface IMeetingParticipant {
  user: mongoose.Types.ObjectId;
  /** Response to the invitation. Informational — it does not gate the meeting. */
  response: 'pending' | 'accepted' | 'declined';
  respondedAt?: Date;
}

export interface IMeeting extends Document {
  title: string;
  description?: string;
  agenda?: string;
  organizer: mongoose.Types.ObjectId;
  participants: IMeetingParticipant[];
  startsAt: Date;
  endsAt: Date;
  location?: string;
  meetingLink?: string;
  status: MeetingStatus;
  cancellationReason?: string;
  cancelledBy?: mongoose.Types.ObjectId;
  cancelledAt?: Date;
  /** Minutes before `startsAt` at which to remind. 0 disables the reminder. */
  reminderMinutesBefore: number;
  reminderSentAt?: Date;
  /**
   * The Google Calendar event this meeting was imported from, when it was.
   * Present only on meetings pulled in from a connected account; meetings
   * created here carry the reverse link as a private property on the Google
   * event instead. Either way it is what stops a meeting round-tripping into a
   * duplicate of itself.
   */
  googleEventId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const participantSchema = new Schema<IMeetingParticipant>({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  response: { type: String, enum: ['pending', 'accepted', 'declined'], default: 'pending' },
  respondedAt: Date
}, { _id: false });

const meetingSchema = new Schema<IMeeting>({
  title: { type: String, required: true, trim: true, maxlength: 200 },
  description: { type: String, trim: true, maxlength: 2000 },
  agenda: { type: String, trim: true, maxlength: 4000 },
  organizer: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  participants: { type: [participantSchema], default: [] },
  startsAt: { type: Date, required: true, index: true },
  endsAt: { type: Date, required: true },
  location: { type: String, trim: true, maxlength: 300 },
  // Rendered as a clickable link for every participant: web addresses only.
  meetingLink: {
    type: String,
    trim: true,
    maxlength: 500,
    validate: {
      validator: (value: string) => !value || /^https?:\/\//i.test(value),
      message: 'Meeting link must start with http:// or https://',
    },
  },
  status: {
    type: String,
    enum: ['scheduled', 'cancelled', 'completed'],
    default: 'scheduled',
    index: true
  },
  cancellationReason: { type: String, trim: true, maxlength: 2000 },
  cancelledBy: { type: Schema.Types.ObjectId, ref: 'User' },
  cancelledAt: Date,
  reminderMinutesBefore: { type: Number, default: 15, min: 0, max: 10080 },
  reminderSentAt: Date,
  // Only meetings imported from Google carry one. Uniqueness is per organizer (see the
  // compound index below): several invitees import the same Google event.
  googleEventId: { type: String, trim: true }
}, { timestamps: true });

// Calendar views range-query by time within a status; the participant index backs
// "my meetings".
meetingSchema.index({ status: 1, startsAt: 1 });
meetingSchema.index(
  { organizer: 1, googleEventId: 1 },
  { unique: true, partialFilterExpression: { googleEventId: { $type: 'string' } } }
);
meetingSchema.index({ 'participants.user': 1, startsAt: 1 });
// Backs the organiser side of the double-booking check.
meetingSchema.index({ organizer: 1, status: 1, startsAt: 1 });

meetingSchema.pre('validate', function (next) {
  // A meeting that ends before it starts would occupy a negative span, which the
  // overlap and availability checks would read as no time at all.
  if (this.startsAt && this.endsAt && this.endsAt <= this.startsAt) {
    return next(new Error('endsAt must be after startsAt'));
  }
  next();
});

export default mongoose.model<IMeeting>('Meeting', meetingSchema);
