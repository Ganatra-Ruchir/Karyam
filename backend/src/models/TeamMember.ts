import mongoose, { Document, Schema } from 'mongoose';

/**
 * The original fixed list of fields of work, kept for records created before
 * departments were linked by id and offered when an organisation has not set
 * up any Department yet.
 *
 * `department` stays the human-readable name because leave policies, holidays,
 * analytics and reports key off it; `departmentId` is the link of record. A
 * Department rename rewrites the name on every linked member, which is why the
 * name path carries no enum — a renamed department is not in any fixed list.
 */
export const TEAM_MEMBER_FIELDS = [
  'Project',
  'Programme',
  'Creative',
  'Finance',
  'HR',
  'Marketing',
  'Data',
] as const;

export type TeamMemberField = (typeof TEAM_MEMBER_FIELDS)[number];

export interface ITeamMember extends Document {
  teamMemberId: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  /** Department name (denormalised from `departmentId`, or a legacy field value). */
  department?: string;
  departmentId?: mongoose.Types.ObjectId;
  /** Primary work location. */
  locationId?: mongoose.Types.ObjectId;
  position: string;
  salary: number;
  salaryType: 'annual' | 'monthly';
  hireDate: Date;
  status: 'active' | 'inactive' | 'terminated';
  avatarUrl?: string;
  gender?: 'male' | 'female' | 'other' | 'prefer_not_to_say';
  maritalStatus?: 'single' | 'married';
  dateOfBirth?: Date;
  bloodGroup?: 'A+' | 'A-' | 'B+' | 'B-' | 'AB+' | 'AB-' | 'O+' | 'O-';
  address: {
    street: string;
    city: string;
    state: string;
    zipCode: string;
    country: string;
  };
  emergencyContact: {
    name: string;
    relationship: string;
    phone: string;
  };
  skills: Array<{
    name: string;
    proficiency: 'beginner' | 'intermediate' | 'advanced' | 'expert';
  }>;
  socialProfiles?: {
    linkedin?: string;
    instagram?: string;
    twitter?: string;
    portfolio?: string;
  };
  documents?: Array<{
    type: 'resume' | 'certificate' | 'id' | 'other';
    name: string;
    url: string;
    uploadedAt: Date;
  }>;
  manager?: mongoose.Types.ObjectId;
  userId?: mongoose.Types.ObjectId;
  shift?: mongoose.Types.ObjectId;
  biometricId?: number;
  createdAt: Date;
  updatedAt: Date;
}

const teamMemberSchema = new Schema<ITeamMember>({
  teamMemberId: { type: String, required: true, unique: true },
  firstName: { type: String, required: true, trim: true },
  lastName: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  phone: { type: String, required: true },
  // Optional in the schema so the `getMyTeamMember` auto-create stub and records
  // that predate the field still save; `createTeamMember` enforces it on the form.
  department: { type: String, required: false, trim: true },
  departmentId: { type: Schema.Types.ObjectId, ref: 'Department', index: true },
  locationId: { type: Schema.Types.ObjectId, ref: 'Location', index: true },
  position: { type: String, required: true },
  salary: { type: Number, required: true, min: 0 },
  salaryType: { type: String, enum: ['annual', 'monthly'], default: 'annual' },
  hireDate: { type: Date, required: true },
  status: { type: String, enum: ['active', 'inactive', 'terminated'], default: 'active', index: true },
  avatarUrl: { type: String, trim: true },
  // Mandatory on the new-team-member form, but deliberately optional in the
  // schema: `getMyTeamMember` auto-creates a stub record for a user who has none,
  // and existing records predate these fields. `createTeamMember` is where the
  // requirement is enforced.
  gender: { type: String, enum: ['male', 'female', 'other', 'prefer_not_to_say'] },
  maritalStatus: { type: String, enum: ['single', 'married'] },
  dateOfBirth: { type: Date },
  bloodGroup: { type: String, enum: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] },
  address: {
    street: String,
    city: String,
    state: String,
    zipCode: String,
    country: String
  },
  emergencyContact: {
    name: String,
    relationship: String,
    phone: String
  },
  skills: [{
    name: { type: String, required: true, trim: true },
    proficiency: { type: String, enum: ['beginner', 'intermediate', 'advanced', 'expert'], required: true },
    _id: false
  }],
  socialProfiles: {
    linkedin: { type: String, trim: true },
    instagram: { type: String, trim: true },
    twitter: { type: String, trim: true },
    portfolio: { type: String, trim: true }
  },
  documents: [{
    type: { type: String, enum: ['resume', 'certificate', 'id', 'other'], required: true },
    name: { type: String, required: true, trim: true },
    url: { type: String, required: true, trim: true },
    uploadedAt: { type: Date, default: Date.now }
  }],
  manager: { type: Schema.Types.ObjectId, ref: 'TeamMember', index: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
  shift: { type: Schema.Types.ObjectId, ref: 'Shift' },
  biometricId: { type: Number, index: true, unique: true, sparse: true }
}, { timestamps: true });

// Critical indexes for performance
teamMemberSchema.index({ department: 1, status: 1 });
teamMemberSchema.index({ 'skills.name': 1 });
teamMemberSchema.index({ email: 1 });
teamMemberSchema.index({ teamMemberId: 1 });
teamMemberSchema.index({ manager: 1 });
teamMemberSchema.index({ userId: 1 });
teamMemberSchema.index({ status: 1, department: 1 });
teamMemberSchema.index({ hireDate: 1 });
teamMemberSchema.index({ position: 1 });

export default mongoose.model<ITeamMember>('TeamMember', teamMemberSchema);