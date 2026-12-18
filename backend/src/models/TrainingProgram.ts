import mongoose, { Document, Schema } from 'mongoose';

export interface ITrainingProgram extends Document {
  title: string;
  description: string;
  category: string;
  duration: number; // in hours
  level: 'beginner' | 'intermediate' | 'advanced';
  instructor: string;
  maxParticipants: number;
  skills: string[];
  startDate: Date;
  endDate: Date;
  status: 'scheduled' | 'ongoing' | 'completed' | 'cancelled';
  location: string;
  mode: 'online' | 'offline' | 'hybrid';
  cost: number;
  materials: string[];
  prerequisites: string[];
  /**
   * Minimum score (0-100) to pass. Unset means the programme has no
   * assessment: attending to completion is enough for a certificate.
   */
  passMark?: number;
  /** Minimum attendance (0-100 %) to pass, when attendance is tracked. */
  minAttendancePercent?: number;
  cancellationReason?: string;
  cancelledAt?: Date;
  cancelledBy?: mongoose.Types.ObjectId;
  createdBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const trainingProgramSchema = new Schema<ITrainingProgram>({
  title: { type: String, required: true },
  description: { type: String, required: true },
  category: { type: String, required: true },
  duration: { type: Number, required: true },
  level: { type: String, enum: ['beginner', 'intermediate', 'advanced'], required: true },
  instructor: { type: String, required: true },
  maxParticipants: { type: Number, default: 30 },
  skills: [String],
  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true },
  status: { type: String, enum: ['scheduled', 'ongoing', 'completed', 'cancelled'], default: 'scheduled' },
  location: { type: String, required: true },
  mode: { type: String, enum: ['online', 'offline', 'hybrid'], default: 'online' },
  cost: { type: Number, default: 0 },
  materials: [String],
  prerequisites: [String],
  passMark: { type: Number, min: 0, max: 100 },
  minAttendancePercent: { type: Number, min: 0, max: 100 },
  cancellationReason: { type: String, trim: true, maxlength: 1000 },
  cancelledAt: Date,
  cancelledBy: { type: Schema.Types.ObjectId, ref: 'User' },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

trainingProgramSchema.index({ status: 1, startDate: 1 });

export default mongoose.model<ITrainingProgram>('TrainingProgram', trainingProgramSchema);
