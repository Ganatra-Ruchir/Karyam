//path: backend/src/models/Analytics.ts

import mongoose, { Document, Schema } from 'mongoose';

export interface IAnalytics extends Document {
  type: 'hourly' | 'daily' | 'weekly' | 'snapshot';
  metrics: {
    projects: {
      total: number;
      active: number;
      completed: number;
      onHold: number;
      avgProgress: number;
      highPriority: number;
      avgProjectDelayHours: number;
      delayedProjectCount: number;
    };
    tasks: {
      total: number;
      pending: number;
      completed: number;
      overdue: number;
      avgCompletionTime: number; // in hours
      byStatus: Record<string, number>;
      byPriority: Record<string, number>;
      avgDelayHours: number;
      delayedTaskCount: number;
    };
    hr: {
      attendanceRate: number; // percentage
      onLeave: number;
      leaveRequestsPending: number;
      sosRequests: number;
    };
    performance: {
      avgRating: number;
      reviewsCompleted: number;
      goalsAchieved: number;
      activeGoals: number;
    };
    teamMembers: {
      total: number;
      active: number;
      byDepartment: Record<string, number>;
    };
  };
  timestamp: Date;
  /** Organisation-zone day ('YYYY-MM-DD') a daily snapshot belongs to. */
  dayKey?: string;
  metadata?: Record<string, any>;
}

const analyticsSchema = new Schema<IAnalytics>({
  type: { 
    type: String, 
    enum: ['hourly', 'daily', 'weekly', 'snapshot'], 
    default: 'snapshot' 
  },
  metrics: {
    projects: {
      total: { type: Number, default: 0 },
      active: { type: Number, default: 0 },
      completed: { type: Number, default: 0 },
      onHold: { type: Number, default: 0 },
      avgProgress: { type: Number, default: 0 },
      highPriority: { type: Number, default: 0 },
      avgProjectDelayHours: { type: Number, default: 0 },
      delayedProjectCount: { type: Number, default: 0 }
    },
    tasks: {
      total: { type: Number, default: 0 },
      pending: { type: Number, default: 0 },
      completed: { type: Number, default: 0 },
      overdue: { type: Number, default: 0 },
      avgCompletionTime: { type: Number, default: 0 },
      byStatus: { type: Map, of: Number, default: {} },
      byPriority: { type: Map, of: Number, default: {} },
      avgDelayHours: { type: Number, default: 0 },
      delayedTaskCount: { type: Number, default: 0 }
    },
    hr: {
      attendanceRate: { type: Number, default: 0 },
      onLeave: { type: Number, default: 0 },
      leaveRequestsPending: { type: Number, default: 0 },
      sosRequests: { type: Number, default: 0 }
    },
    performance: {
      avgRating: { type: Number, default: 0 },
      reviewsCompleted: { type: Number, default: 0 },
      goalsAchieved: { type: Number, default: 0 },
      activeGoals: { type: Number, default: 0 }
    },
    teamMembers: {
      total: { type: Number, default: 0 },
      active: { type: Number, default: 0 },
      byDepartment: { type: Map, of: Number, default: {} }
    }
  },
  timestamp: { type: Date, default: Date.now, index: true },
  dayKey: { type: String },
  metadata: { type: Schema.Types.Mixed }
}, { timestamps: true });

// Index for trend queries
analyticsSchema.index({ type: 1, timestamp: -1 });
// One daily snapshot per organisation day.
analyticsSchema.index(
  { type: 1, dayKey: 1 },
  { unique: true, partialFilterExpression: { dayKey: { $type: 'string' } } }
);

export default mongoose.model<IAnalytics>('Analytics', analyticsSchema);
