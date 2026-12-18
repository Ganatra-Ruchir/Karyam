import mongoose, { Document, Schema } from 'mongoose';

/**
 * An appointment letter issued to a team member.
 *
 *   draft → issued → accepted
 *              ↘ revoked (from issued or accepted, reason required)
 *
 * Money is integer paise. Identity numbers are kept to what a letter needs:
 * PAN (validated), the last four digits of Aadhaar only — the full number is
 * never stored — and UAN.
 *
 * Rows written by the previous generator carry the legacy fields at the bottom
 * (free-text name, rupee salary, a `cnic` number) and no `teamMember`. They stay
 * readable; the API maps them onto the current shape and never returns `cnic`.
 */
export const APPOINTMENT_LETTER_STATUSES = ['draft', 'issued', 'accepted', 'revoked'] as const;
export type AppointmentLetterStatus = (typeof APPOINTMENT_LETTER_STATUSES)[number];

export const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'contract', 'intern'] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export interface ICtcComponent {
  label: string;
  annualPaise: number;
}

export interface IAppointmentLetter extends Document {
  letterNumber?: string;
  teamMember?: mongoose.Types.ObjectId;
  candidateName?: string;
  fatherName?: string;
  candidateAddress?: string;
  designation: string;
  department: string;
  employmentType?: EmploymentType;
  joiningDate: Date;
  workLocation?: string;
  reportingManager?: mongoose.Types.ObjectId;
  reportingManagerName?: string;
  ctcAnnualPaise?: number;
  ctcBreakup?: ICtcComponent[];
  probationMonths?: number;
  noticePeriodDays?: number;
  workingHours?: string;
  identifiers?: { pan?: string; aadhaarLast4?: string; uan?: string };
  terms?: string;
  signatoryName?: string;
  signatoryDesignation?: string;
  letterDate: Date;
  status?: AppointmentLetterStatus;
  issuedAt?: Date;
  issuedBy?: mongoose.Types.ObjectId;
  acceptedAt?: Date;
  revokedAt?: Date;
  revokedBy?: mongoose.Types.ObjectId;
  revocationReason?: string;
  generatedBy: mongoose.Types.ObjectId;
  updatedBy?: mongoose.Types.ObjectId;

  // Legacy (pre-rebuild) fields.
  teamMemberName?: string;
  salary?: number;
  salaryInWords?: string;
  teamMemberAddress?: string;
  cnic?: string;
  probationPeriod?: string;
  reportingTo?: string;

  createdAt: Date;
  updatedAt: Date;
}

const ctcComponentSchema = new Schema<ICtcComponent>({
  label: { type: String, required: true, trim: true, maxlength: 80 },
  annualPaise: { type: Number, required: true, min: 0, validate: Number.isInteger },
}, { _id: false });

const appointmentLetterSchema = new Schema<IAppointmentLetter>({
  letterNumber: { type: String, trim: true },
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', index: true },
  candidateName: { type: String, trim: true, maxlength: 120 },
  fatherName: { type: String, trim: true, maxlength: 120 },
  candidateAddress: { type: String, trim: true, maxlength: 500 },
  designation: { type: String, required: true, trim: true, maxlength: 120 },
  department: { type: String, required: true, trim: true, maxlength: 120 },
  employmentType: { type: String, enum: EMPLOYMENT_TYPES, default: 'full_time' },
  joiningDate: { type: Date, required: true },
  workLocation: { type: String, trim: true, maxlength: 200 },
  reportingManager: { type: Schema.Types.ObjectId, ref: 'TeamMember' },
  reportingManagerName: { type: String, trim: true, maxlength: 120 },
  ctcAnnualPaise: { type: Number, min: 0, validate: Number.isInteger },
  ctcBreakup: { type: [ctcComponentSchema], default: undefined },
  probationMonths: { type: Number, min: 0, max: 24 },
  noticePeriodDays: { type: Number, min: 0, max: 365 },
  workingHours: { type: String, trim: true, maxlength: 120 },
  identifiers: {
    pan: { type: String, trim: true, uppercase: true, match: /^[A-Z]{5}[0-9]{4}[A-Z]$/ },
    aadhaarLast4: { type: String, trim: true, match: /^[0-9]{4}$/ },
    uan: { type: String, trim: true, match: /^[0-9]{12}$/ },
  },
  terms: { type: String, trim: true, maxlength: 10000 },
  signatoryName: { type: String, trim: true, maxlength: 120 },
  signatoryDesignation: { type: String, trim: true, maxlength: 120 },
  letterDate: { type: Date, required: true, default: Date.now },
  status: { type: String, enum: APPOINTMENT_LETTER_STATUSES, default: 'draft', index: true },
  issuedAt: Date,
  issuedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  acceptedAt: Date,
  revokedAt: Date,
  revokedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  revocationReason: { type: String, trim: true, maxlength: 1000 },
  generatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },

  teamMemberName: { type: String, trim: true },
  salary: { type: Number, min: 0 },
  salaryInWords: { type: String, trim: true },
  teamMemberAddress: { type: String, trim: true },
  cnic: { type: String, trim: true },
  probationPeriod: { type: String },
  reportingTo: { type: String, trim: true },
}, { timestamps: true });

appointmentLetterSchema.index({ letterNumber: 1 }, { unique: true, sparse: true });
appointmentLetterSchema.index({ status: 1, createdAt: -1 });

export default mongoose.model<IAppointmentLetter>('AppointmentLetter', appointmentLetterSchema);
