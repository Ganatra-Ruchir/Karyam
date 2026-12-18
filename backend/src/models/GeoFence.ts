import mongoose, { Document, Schema } from 'mongoose';

export type GeoFenceType = 'circle' | 'polygon';

export interface IGeoFence extends Document {
  name: string;
  description?: string;
  organizationId?: mongoose.Types.ObjectId;
  locationId?: mongoose.Types.ObjectId;
  type: GeoFenceType;
  // Circle
  center?: {
    latitude: number;
    longitude: number;
  };
  radiusMeters?: number;
  // Polygon (GeoJSON coordinate order: [lng, lat])
  polygon?: Array<[number, number]>;
  // Optional policy knobs
  allowDirectAttendance: boolean;
  isActive: boolean;
  createdBy?: mongoose.Types.ObjectId;
  updatedBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const geoFenceSchema = new Schema<IGeoFence>(
  {
    name: { type: String, required: true, trim: true, index: true },
    description: { type: String, trim: true },

    // Tenancy hook (the codebase currently has Settings.organizationId but no Organization model)
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', index: true },
    // Optional link to your Location model (not geo-aware today, but useful grouping)
    locationId: { type: Schema.Types.ObjectId, ref: 'Location', index: true },

    type: { type: String, enum: ['circle', 'polygon'], required: true, index: true },

    center: {
      latitude: { type: Number },
      longitude: { type: Number }
    },
    radiusMeters: { type: Number, min: 1 },

    polygon: {
      type: [[Number]],
      validate: {
        validator: function (value: Array<[number, number]>) {
          // Minimum 3 vertices; we don't require explicit closing point.
          // An empty array is "no polygon" (a circle fence); once points are given, 3 are needed.
          return !value || (Array.isArray(value) && (value.length === 0 || value.length >= 3));
        },
        message: 'Polygon must have at least 3 points'
      }
    },

    allowDirectAttendance: { type: Boolean, default: true, index: true },
    isActive: { type: Boolean, default: true, index: true },

    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' }
  },
  { timestamps: true }
);

geoFenceSchema.index({ organizationId: 1, isActive: 1, type: 1 });
geoFenceSchema.index({ locationId: 1, isActive: 1 });

export default mongoose.model<IGeoFence>('GeoFence', geoFenceSchema);

