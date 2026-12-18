import mongoose, { Document, Schema } from 'mongoose';

export interface IPolicyCategory extends Document {
  name: string;
  description?: string;
  isActive: boolean;
  createdBy: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const policyCategorySchema = new Schema<IPolicyCategory>({
  name: { 
    type: String, 
    required: true, 
    unique: true,
    trim: true 
  },
  description: { 
    type: String,
    trim: true
  },
  isActive: { 
    type: Boolean, 
    default: true 
  },
  createdBy: { 
    type: Schema.Types.ObjectId, 
    ref: 'User', 
    required: true 
  }
}, { timestamps: true });

policyCategorySchema.index({ name: 1 });
policyCategorySchema.index({ isActive: 1 });

export default mongoose.model<IPolicyCategory>('PolicyCategory', policyCategorySchema);
