import mongoose, { Document, Schema } from 'mongoose';

export interface IFiscalPeriod extends Document {
  isActive: boolean;
  isClosed: boolean;
  startDate: Date;
  endDate: Date;
}

const FiscalPeriodSchema = new Schema<IFiscalPeriod>(
  {
    isActive: { type: Boolean, default: false },
    isClosed: { type: Boolean, default: false },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
  },
  { timestamps: true }
);

export default mongoose.model<IFiscalPeriod>('FiscalPeriod', FiscalPeriodSchema);
