import mongoose, { Document, Schema } from 'mongoose';

export interface IDepartment extends Document {
  name: string;
  code: string;
  description?: string;
  head?: mongoose.Types.ObjectId;
  costCenter?: string;
  parentDepartment?: mongoose.Types.ObjectId;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const departmentSchema = new Schema<IDepartment>({
  name: { type: String, required: true, trim: true },
  code: { type: String, required: true, unique: true, uppercase: true, trim: true, index: true },
  description: { type: String, trim: true },
  // Members link by TeamMember.departmentId (the name is kept alongside on the
  // member); `head` is the department's own pointer to its head.
  head: { type: Schema.Types.ObjectId, ref: 'TeamMember', index: true },
  costCenter: { type: String, trim: true },
  parentDepartment: { type: Schema.Types.ObjectId, ref: 'Department', index: true },
  isActive: { type: Boolean, default: true, index: true }
}, { timestamps: true });

departmentSchema.index({ isActive: 1, name: 1 });
// Members used to be matched to a department by name, and names are still
// what people type, so two departments may not share one in any letter case.
departmentSchema.index(
  { name: 1 },
  { unique: true, collation: { locale: 'en', strength: 2 }, name: 'name_ci_unique' },
);

export default mongoose.model<IDepartment>('Department', departmentSchema);
