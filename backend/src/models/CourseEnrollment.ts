import mongoose, { Document, Schema } from 'mongoose';

export interface ICourseEnrollment extends Document {
  teamMember: mongoose.Types.ObjectId;
  program: mongoose.Types.ObjectId;
  enrollmentDate: Date;
  status: 'enrolled' | 'in-progress' | 'completed' | 'dropped' | 'failed';
  progress: number; // 0-100
  completionDate?: Date;
  score?: number;
  feedback?: string;
  certificateIssued: boolean;
  certificateIssuedAt?: Date;
  certificateIssuedBy?: mongoose.Types.ObjectId;
  /** Attendance over the programme, 0-100 %, when the trainer records it. */
  attendancePercent?: number;
  /** Who recorded the outcome (completed or failed). */
  completedBy?: mongoose.Types.ObjectId;
  /** Why the enrolment ended without completion (programme cancelled, withdrawn by HR). */
  dropReason?: string;
  /** Set when the start-of-programme reminder went out, so a rerun does not resend it. */
  reminderSentAt?: Date;
  /**
   * What this person attends as. Recorded on the enrolment rather than on the
   * person, because the same individual can be a trainee on one programme and
   * a beneficiary of another; it describes the attendance, not the human.
   */
  participantType?: 'employee' | 'trainee' | 'intern' | 'beneficiary';
  /** Who placed this enrolment — the assigner, or the member themselves. */
  enrolledBy?: mongoose.Types.ObjectId;
  selfEnrolled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const courseEnrollmentSchema = new Schema<ICourseEnrollment>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true },
  program: { type: Schema.Types.ObjectId, ref: 'TrainingProgram', required: true },
  enrollmentDate: { type: Date, default: Date.now },
  status: { type: String, enum: ['enrolled', 'in-progress', 'completed', 'dropped', 'failed'], default: 'enrolled' },
  progress: { type: Number, default: 0, min: 0, max: 100 },
  completionDate: Date,
  score: { type: Number, min: 0, max: 100 },
  feedback: { type: String, trim: true, maxlength: 2000 },
  certificateIssued: { type: Boolean, default: false },
  certificateIssuedAt: Date,
  certificateIssuedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  attendancePercent: { type: Number, min: 0, max: 100 },
  completedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  dropReason: { type: String, trim: true, maxlength: 1000 },
  reminderSentAt: Date,
  participantType: {
    type: String,
    enum: ['employee', 'trainee', 'intern', 'beneficiary'],
    default: 'employee',
  },
  enrolledBy: { type: Schema.Types.ObjectId, ref: 'User' },
  // Distinguishes someone who signed themselves up from someone who was assigned.
  selfEnrolled: { type: Boolean, default: false }
}, { timestamps: true });

courseEnrollmentSchema.index({ teamMember: 1, program: 1 }, { unique: true });
courseEnrollmentSchema.index({ program: 1, status: 1 });

export default mongoose.model<ICourseEnrollment>('CourseEnrollment', courseEnrollmentSchema);
