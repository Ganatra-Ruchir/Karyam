import mongoose, { Document, Schema } from 'mongoose';

/** One exit interview per separation, conducted by someone other than the leaver. */
export interface IExitInterview extends Document {
  teamMember: mongoose.Types.ObjectId;
  separation: mongoose.Types.ObjectId;
  interviewDate: Date;
  /** The login that conducted it. */
  conductedBy: mongoose.Types.ObjectId;
  reasonForLeaving: string;
  workEnvironmentRating: number;
  managementRating: number;
  careerGrowthRating: number;
  workLifeBalanceRating: number;
  wouldRecommend: boolean;
  feedback?: string;
  suggestions?: string;
  createdAt: Date;
  updatedAt: Date;
}

const rating = { type: Number, min: 1, max: 5, required: true };

const exitInterviewSchema = new Schema<IExitInterview>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  separation: { type: Schema.Types.ObjectId, ref: 'Separation', required: true, unique: true },
  interviewDate: { type: Date, required: true },
  conductedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  reasonForLeaving: { type: String, required: true, trim: true, maxlength: 2000 },
  workEnvironmentRating: rating,
  managementRating: rating,
  careerGrowthRating: rating,
  workLifeBalanceRating: rating,
  wouldRecommend: { type: Boolean, required: true },
  feedback: { type: String, trim: true, maxlength: 4000 },
  suggestions: { type: String, trim: true, maxlength: 4000 },
}, { timestamps: true });

export default mongoose.model<IExitInterview>('ExitInterview', exitInterviewSchema);
