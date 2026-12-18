import mongoose, { Document, Schema } from 'mongoose';

export interface IServiceAgreement extends Document {
  agreementDay: string;
  agreementMonth: string;
  agreementYear: string;
  /**
   * The team member this agreement belongs to. Optional because agreements
   * created before this field existed have no link — `teamMemberName` was free
   * text and cannot be matched back reliably (names collide and change). An
   * unlinked agreement is visible only to permission holders, never to an
   * team member, so a missing link fails closed. Backfill via the admin action
   * rather than by name matching.
   */
  teamMember?: mongoose.Types.ObjectId;
  teamMemberName: string;
  parentName: string;
  teamMemberAge: string;
  teamMemberAddress: string;
  designation: string;
  salary: number;
  agreementDate: Date;
  /** When the agreement takes effect, and when it runs out. */
  startDate?: Date;
  endDate?: Date;
  status: 'draft' | 'active' | 'expired' | 'terminated';
  renewalStatus: 'not_due' | 'due' | 'renewed' | 'not_renewing';
  /**
   * A signed copy uploaded against the record, as opposed to the DOCX this
   * system generates from the fields. Both can exist: the generated one is the
   * draft, the uploaded one is what was actually signed.
   */
  file?: {
    name: string;
    path: string;
    uploadedAt: Date;
    uploadedBy: mongoose.Types.ObjectId;
  };
  generatedBy: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const serviceAgreementSchema = new Schema<IServiceAgreement>({
  agreementDay: { type: String, required: true, trim: true },
  agreementMonth: { type: String, required: true, trim: true },
  agreementYear: { type: String, required: true, trim: true },
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', index: true },
  teamMemberName: { type: String, required: true, trim: true },
  parentName: { type: String, required: true, trim: true },
  teamMemberAge: { type: String, required: true, trim: true },
  teamMemberAddress: { type: String, required: true, trim: true },
  designation: { type: String, required: true, trim: true },
  salary: { type: Number, required: true, min: 0 },
  agreementDate: { type: Date, required: true, default: Date.now },
  startDate: { type: Date },
  endDate: { type: Date, index: true },
  status: {
    type: String,
    enum: ['draft', 'active', 'expired', 'terminated'],
    default: 'draft',
    index: true,
  },
  renewalStatus: {
    type: String,
    enum: ['not_due', 'due', 'renewed', 'not_renewing'],
    default: 'not_due',
  },
  file: {
    name: { type: String, trim: true },
    path: { type: String, trim: true },
    uploadedAt: { type: Date },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  generatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });

// The daily expiry sweep queries by status and end date.
serviceAgreementSchema.index({ status: 1, endDate: 1 });
serviceAgreementSchema.index({ renewalStatus: 1, endDate: 1 });

serviceAgreementSchema.pre('validate', function (next) {
  // An agreement ending before it starts would never match a date query and so
  // would never show as due for renewal.
  if (this.startDate && this.endDate && this.endDate < this.startDate) {
    return next(new Error('endDate must not be before startDate'));
  }
  next();
});

export default mongoose.model<IServiceAgreement>('ServiceAgreement', serviceAgreementSchema);
