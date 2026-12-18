import mongoose, { Document, Schema } from 'mongoose';

export interface ISkillGap extends Document {
  teamMember: mongoose.Types.ObjectId;
  department: string;
  position: string;
  requiredSkills: Array<{ skill: string; level: number; priority: 'high' | 'medium' | 'low' }>;
  currentSkills: Array<{ skill: string; level: number }>;
  gaps: Array<{ skill: string; gap: number; recommendedTraining: string[] }>;
  assessmentDate: Date;
  nextReviewDate: Date;
  status: 'identified' | 'in-progress' | 'closed';
  createdAt: Date;
  updatedAt: Date;
}

const skillGapSchema = new Schema<ISkillGap>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true },
  department: { type: String, required: true },
  position: { type: String, required: true },
  requiredSkills: [{
    skill: String,
    level: { type: Number, min: 1, max: 5 },
    priority: { type: String, enum: ['high', 'medium', 'low'] }
  }],
  currentSkills: [{
    skill: String,
    level: { type: Number, min: 1, max: 5 }
  }],
  gaps: [{
    skill: String,
    gap: Number,
    recommendedTraining: [String]
  }],
  assessmentDate: { type: Date, default: Date.now },
  nextReviewDate: Date,
  status: { type: String, enum: ['identified', 'in-progress', 'closed'], default: 'identified' }
}, { timestamps: true });

export default mongoose.model<ISkillGap>('SkillGap', skillGapSchema);
