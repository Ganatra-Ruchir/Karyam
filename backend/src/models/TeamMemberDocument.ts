import mongoose, { Document, Schema } from 'mongoose';

/**
 * Statutory and onboarding paperwork the organisation keeps per team member.
 * Extends the original generic set rather than replacing it, so documents
 * already filed under the old types keep validating.
 */
export const TEAM_MEMBER_DOCUMENT_TYPES = [
  'aadhaar_card',
  'pan_card',
  'cancelled_cheque',
  'cv',
  'id_proof',
  'certificate',
  'contract',
  'offer_letter',
  'separation',
  'other',
] as const;

export type TeamMemberDocumentType = (typeof TEAM_MEMBER_DOCUMENT_TYPES)[number];

export interface ITeamMemberDocument extends Document {
  teamMemberId: mongoose.Types.ObjectId;
  documentType: TeamMemberDocumentType;
  documentName: string;
  documentNumber?: string;
  // GridFS id for documents stored through the current upload path. Absent on
  // records written before storage moved off the local disk.
  fileId?: mongoose.Types.ObjectId;
  filePath: string;
  fileSize: number;
  mimeType: string;
  uploadedBy: mongoose.Types.ObjectId;
  expiryDate?: Date;
  isVerified: boolean;
  verifiedBy?: mongoose.Types.ObjectId;
  verifiedAt?: Date;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const teamMemberDocumentSchema = new Schema<ITeamMemberDocument>({
  teamMemberId: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true },
  documentType: { 
    type: String, 
    enum: TEAM_MEMBER_DOCUMENT_TYPES,
    required: true 
  },
  documentName: { type: String, required: true },
  documentNumber: String,
  fileId: { type: Schema.Types.ObjectId },
  filePath: { type: String, required: true },
  fileSize: { type: Number, required: true },
  mimeType: { type: String, required: true },
  uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  expiryDate: Date,
  isVerified: { type: Boolean, default: false },
  verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  verifiedAt: Date,
  notes: String
}, { timestamps: true });

teamMemberDocumentSchema.index({ teamMemberId: 1, documentType: 1 });

export default mongoose.model<ITeamMemberDocument>('TeamMemberDocument', teamMemberDocumentSchema);
