import mongoose, { Document, Schema } from 'mongoose';

export interface IPolicyAccessLog extends Document {
  policyId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  teamMemberId?: mongoose.Types.ObjectId;
  action: 'view' | 'download' | 'acknowledge' | 'print' | 'share' | 'search' | 'filter';
  actionDetails?: string;
  ipAddress?: string;
  userAgent?: string;
  deviceInfo?: string;
  location?: {
    country?: string;
    city?: string;
    coordinates?: {
      latitude: number;
      longitude: number;
    };
  };
  sessionId?: string;
  duration?: number; // Time spent viewing in seconds
  accessedAt: Date;
  createdAt: Date;
}

const policyAccessLogSchema = new Schema<IPolicyAccessLog>({
  policyId: { type: Schema.Types.ObjectId, ref: 'Policy', required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  teamMemberId: { type: Schema.Types.ObjectId, ref: 'TeamMember' },
  action: { 
    type: String, 
    enum: ['view', 'download', 'acknowledge', 'print', 'share', 'search', 'filter'],
    required: true 
  },
  actionDetails: { type: String },
  ipAddress: { type: String },
  userAgent: { type: String },
  deviceInfo: { type: String },
  location: {
    country: String,
    city: String,
    coordinates: {
      latitude: Number,
      longitude: Number
    }
  },
  sessionId: { type: String },
  duration: { type: Number },
  accessedAt: { type: Date, default: Date.now }
}, { timestamps: true });

policyAccessLogSchema.index({ policyId: 1, accessedAt: -1 });
policyAccessLogSchema.index({ userId: 1, accessedAt: -1 });
policyAccessLogSchema.index({ action: 1 });
policyAccessLogSchema.index({ accessedAt: -1 });

export default mongoose.model<IPolicyAccessLog>('PolicyAccessLog', policyAccessLogSchema);
