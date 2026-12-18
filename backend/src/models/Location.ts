import mongoose, { Document, Schema } from 'mongoose';

export interface ILocation extends Document {
  name: string;
  code: string;
  type: 'office' | 'branch' | 'region' | 'state' | 'country';
  address: {
    street?: string;
    city?: string;
    state?: string;
    zipCode?: string;
    country: string;
  };
  timezone: string;
  parentLocation?: mongoose.Types.ObjectId;
  isActive: boolean;
  /**
   * Never populated. Membership is TeamMember.locationId; the path stays only so
   * older documents still load.
   */
  teamMembers?: mongoose.Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
}

const locationSchema = new Schema<ILocation>({
  name: { type: String, required: true },
  code: { type: String, required: true, unique: true, uppercase: true, trim: true },
  type: { type: String, enum: ['office', 'branch', 'region', 'state', 'country'], required: true, index: true },
  address: {
    street: { type: String },
    city: { type: String },
    state: { type: String },
    zipCode: { type: String },
    country: { type: String, required: true }
  },
  // IANA name, validated by the controller (Intl), e.g. Asia/Kolkata.
  timezone: { type: String, required: true, default: 'Asia/Kolkata', trim: true },
  parentLocation: { type: Schema.Types.ObjectId, ref: 'Location', index: true },
  isActive: { type: Boolean, default: true, index: true },
  teamMembers: [{ type: Schema.Types.ObjectId, ref: 'TeamMember' }]
}, { timestamps: true });

locationSchema.index({ type: 1, isActive: 1 });
locationSchema.index({ 'address.country': 1, 'address.state': 1 });

export default mongoose.model<ILocation>('Location', locationSchema);
