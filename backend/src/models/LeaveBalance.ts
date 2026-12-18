import mongoose, { Document, Schema } from 'mongoose';

export interface ILeaveBalance extends Document {
  teamMember: mongoose.Types.ObjectId;
  year: number;
  balances: {
    leaveType: string;
    total: number;
    used: number;
    carriedForward: number;
    encashed: number;
    available: number;
    donated: number;
    received: number;
    negativeBalance: number;
    negativeBalanceApproved: boolean;
    /** Credits that lapsed unused (comp-off past its expiry). */
    expired: number;
  }[];
  compOffBalance: number;
  createdAt: Date;
  updatedAt: Date;
}

const leaveBalanceSchema = new Schema<ILeaveBalance>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  year: { type: Number, required: true, index: true },
  balances: [{
    leaveType: { type: String, required: true },
    total: { type: Number, default: 0 },
    used: { type: Number, default: 0 },
    carriedForward: { type: Number, default: 0 },
    encashed: { type: Number, default: 0 },
    available: { type: Number, default: 0 },
    donated: { type: Number, default: 0 },
    received: { type: Number, default: 0 },
    negativeBalance: { type: Number, default: 0 },
    negativeBalanceApproved: { type: Boolean, default: false },
    expired: { type: Number, default: 0 }
  }],
  compOffBalance: { type: Number, default: 0 }
}, { timestamps: true });

leaveBalanceSchema.index({ teamMember: 1, year: 1 }, { unique: true });

export default mongoose.model<ILeaveBalance>('LeaveBalance', leaveBalanceSchema);
