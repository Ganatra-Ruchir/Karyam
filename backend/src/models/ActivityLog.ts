import mongoose, { Document, Schema } from 'mongoose';

export interface IActivityLog extends Document {
  timestamp: Date;
  user: mongoose.Types.ObjectId;
  action: string;
  resource: string;
  status: 'success' | 'error' | 'warning';
  details: string;
  ipAddress: string;
  /** 'client' for entries a browser submitted about its own user; everything else is recorded by the server. */
  origin?: 'server' | 'client';
}

const ActivityLogSchema = new Schema<IActivityLog>({
  timestamp: {
    type: Date,
    default: Date.now,
    required: true
  },
  user: {
    type: Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  action: {
    type: String,
    required: true,
    enum: ['login', 'logout', 'create', 'update', 'delete', 'view', 'export', 'import']
  },
  resource: {
    type: String,
    required: true
  },
  status: {
    type: String,
    required: true,
    enum: ['success', 'error', 'warning'],
    default: 'success'
  },
  details: {
    type: String,
    required: true
  },
  ipAddress: {
    type: String,
    required: true
  },
  origin: {
    type: String,
    enum: ['server', 'client'],
    default: 'server'
  }
}, {
  timestamps: true
});

// Index for better query performance
ActivityLogSchema.index({ timestamp: -1 });
ActivityLogSchema.index({ user: 1, timestamp: -1 }); // compound for user activity queries
ActivityLogSchema.index({ action: 1 });
ActivityLogSchema.index({ status: 1 });
ActivityLogSchema.index({ resource: 1, timestamp: -1 }); // compound for resource-based queries

export default mongoose.model<IActivityLog>('ActivityLog', ActivityLogSchema);