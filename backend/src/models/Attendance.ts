import mongoose, { Document, Schema } from 'mongoose';

export interface IAttendance extends Document {
  teamMember: mongoose.Types.ObjectId;
  date: Date;
  checkIn: Date;
  checkOut?: Date;
  /**
   * Working a day other than the agreed one. Raised automatically on check-in
   * before the day starts, check-out after it ends, or check-out before it
   * ends, each carrying the reason its owner gave, and each awaiting a
   * decision.
   */
  exceptions: {
    type: 'early_check_in' | 'late_check_out' | 'early_check_out';
    reason: string;
    at: Date;
    status: 'pending' | 'approved' | 'rejected';
    reviewedBy?: mongoose.Types.ObjectId;
    reviewedAt?: Date;
    decisionNote?: string;
  }[];
  cardEntryTime?: Date;
  cardExitTime?: Date;
  cardId?: string;
  entrySource: 'manual' | 'card' | 'system' | 'biometric' | 'face_recognition' | 'gps' | 'mobile';
  approvalStatus: 'pending' | 'approved' | 'rejected';
  approvedBy?: mongoose.Types.ObjectId;
  approvedAt?: Date;
  rejectionReason?: string;
  breakTime: number;
  totalHours: number;
  status: 'present' | 'absent' | 'late' | 'half-day' | 'early_departure';
  notes?: string;
  shift?: mongoose.Types.ObjectId;
  workLocation: 'office' | 'remote' | 'wfh' | 'field' | 'client_site';
  /**
   * The allowed location or geofence the arrival fix fell inside, resolved at
   * check-in. It was previously only put in the response and spelled into
   * `notes`, so nothing could read it back — the live team view needs the area
   * a person checked in from, and parsing it out of a free-text note would
   * break the first time that sentence is reworded.
   */
  checkInLocationName?: string;
  gpsLocation?: {
    latitude: number;
    longitude: number;
    accuracy: number;
    timestamp: Date;
  };
  /** Where the day was closed from. Separate from `gpsLocation`, which is the
   *  arrival fix — recording both is what makes a field day auditable. */
  checkOutGpsLocation?: {
    latitude: number;
    longitude: number;
    accuracy: number;
    timestamp: Date;
  };
  biometricData?: {
    deviceId: string;
    biometricId: number;
    verificationMethod: 'fingerprint' | 'face' | 'iris';
    confidence: number;
  };
  anomalyDetected?: boolean;
  anomalyType?: 'late_arrival' | 'early_departure' | 'missing_checkout' | 'unusual_location' | 'duplicate_entry';
  anomalyDetails?: string;
  /**
   * How the arrival read against the working day, decided once at check-in in
   * the organisation's own zone and kept, so check-out and every later report
   * agree with what the person was told at the time.
   */
  punctuality?: 'early' | 'on_time' | 'late' | 'unscheduled';
  /** Which start window the arrival fell in; what the day can be worth. */
  startWindow?: 'full_day' | 'half_day' | 'none';
  /** What the completed day was judged to be worth. */
  dayType?: 'full_day' | 'half_day' | 'needs_review';
  reviewReason?: 'early_check_in' | 'late_check_in' | 'outside_geofence' | 'manual';
  reviewResolution?: 'full_day' | 'half_day' | 'absent';
  reviewedBy?: mongoose.Types.ObjectId;
  reviewedAt?: Date;
  reviewNotes?: string;
  /** When the working day was due to start and end, fixed at check-in from the member's shift or the organisation day. */
  scheduledStart?: Date;
  scheduledEnd?: Date;
  /** Closed by the nightly job because nobody checked out. */
  autoClosed?: boolean;
  /** The regularization that last set this day's times. */
  regularization?: mongoose.Types.ObjectId;
  /** Every change made to the day after it was recorded, by whom and why. */
  changeLog: {
    by?: mongoose.Types.ObjectId;
    at: Date;
    action: 'mark' | 'update' | 'delete' | 'regularize' | 'auto_close' | 'review';
    reason?: string;
    summary?: string;
  }[];
  createdAt: Date;
  updatedAt: Date;
}

const attendanceSchema = new Schema<IAttendance>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  date: { type: Date, required: true, index: true },
  checkIn: { type: Date, required: true },
  checkOut: Date,
  exceptions: [{
    type: { type: String, enum: ['early_check_in', 'late_check_out', 'early_check_out'], required: true },
    reason: { type: String, required: true, trim: true, maxlength: 1000 },
    at: { type: Date, required: true },
    status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: { type: Date },
    decisionNote: { type: String, trim: true, maxlength: 1000 },
  }],
  cardEntryTime: Date,
  cardExitTime: Date,
  cardId: { type: String, trim: true },
  entrySource: { type: String, enum: ['manual', 'card', 'system', 'biometric', 'face_recognition', 'gps', 'mobile'], default: 'system', index: true },
  approvalStatus: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'approved', index: true },
  approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  approvedAt: Date,
  rejectionReason: { type: String, trim: true },
  breakTime: { type: Number, default: 0 },
  totalHours: { type: Number, default: 0 },
  status: { 
    type: String, 
    enum: ['present', 'absent', 'late', 'half-day', 'early_departure'], 
    default: 'present',
    index: true
  },
  notes: String,
  shift: { type: Schema.Types.ObjectId, ref: 'Shift' },
  workLocation: { type: String, enum: ['office', 'remote', 'wfh', 'field', 'client_site'], default: 'office', index: true },
  checkInLocationName: { type: String, trim: true },
  gpsLocation: {
    latitude: { type: Number },
    longitude: { type: Number },
    accuracy: { type: Number },
    timestamp: { type: Date }
  },
  checkOutGpsLocation: {
    latitude: { type: Number },
    longitude: { type: Number },
    accuracy: { type: Number },
    timestamp: { type: Date }
  },
  biometricData: {
    deviceId: { type: String },
    biometricId: { type: Number },
    verificationMethod: { type: String, enum: ['fingerprint', 'face', 'iris'] },
    confidence: { type: Number, min: 0, max: 100 }
  },
  anomalyDetected: { type: Boolean, default: false, index: true },
  anomalyType: { type: String, enum: ['late_arrival', 'early_departure', 'missing_checkout', 'unusual_location', 'duplicate_entry'] },
  anomalyDetails: { type: String },
  punctuality: { type: String, enum: ['early', 'on_time', 'late', 'unscheduled'], index: true },
  startWindow: { type: String, enum: ['full_day', 'half_day', 'none'] },
  dayType: { type: String, enum: ['full_day', 'half_day', 'needs_review'], index: true },
  reviewReason: { type: String, enum: ['early_check_in', 'late_check_in', 'outside_geofence', 'manual'], index: true },
  reviewResolution: { type: String, enum: ['full_day', 'half_day', 'absent'] },
  reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: Date,
  reviewNotes: { type: String, trim: true },
  scheduledStart: { type: Date },
  scheduledEnd: { type: Date },
  autoClosed: { type: Boolean, default: false },
  regularization: { type: Schema.Types.ObjectId, ref: 'AttendanceRegularization' },
  changeLog: [{
    by: { type: Schema.Types.ObjectId, ref: 'User' },
    at: { type: Date, required: true },
    action: { type: String, enum: ['mark', 'update', 'delete', 'regularize', 'auto_close', 'review'], required: true },
    reason: { type: String, trim: true, maxlength: 1000 },
    summary: { type: String, trim: true, maxlength: 500 },
  }]
}, { timestamps: true });

attendanceSchema.index({ teamMember: 1, date: 1 }, { unique: true });
attendanceSchema.index({ approvalStatus: 1, date: -1 });
attendanceSchema.index({ anomalyDetected: 1, date: -1 });
attendanceSchema.index({ entrySource: 1, date: -1 });
attendanceSchema.index({ checkOut: 1, checkIn: 1 });

export default mongoose.model<IAttendance>('Attendance', attendanceSchema);