import mongoose, { Document, Schema } from 'mongoose';

export interface IBiometricMachine extends Document {
  name: string;
  ipAddress?: string;
  port?: number;
  serialNumber?: string;
  connectionType: 'sdk' | 'push';
  protocol: 'zk' | 'adms' | 'icms';
  status: 'online' | 'offline';
  lastSync?: Date;
  /** Last time this device pushed anything (handshake or logs). */
  lastPushAt?: Date;
  /**
   * SHA-256 of the device's push token. The token itself is shown once, when
   * it is issued; a push must present it along with the serial number.
   */
  pushTokenHash?: string;
  location?: string;
  isActive: boolean;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const biometricMachineSchema = new Schema<IBiometricMachine>({
  name: { type: String, required: true, trim: true },
  ipAddress: { type: String, trim: true },
  port: { type: Number, default: 4370 },
  serialNumber: { type: String, unique: true, sparse: true, trim: true },
  connectionType: { type: String, enum: ['sdk', 'push'], default: 'sdk' },
  protocol: { type: String, enum: ['zk', 'adms', 'icms'], default: 'zk' },
  status: { type: String, enum: ['online', 'offline'], default: 'offline' },
  lastSync: Date,
  lastPushAt: Date,
  pushTokenHash: { type: String, select: false },
  location: String,
  isActive: { type: Boolean, default: true },
  notes: String
}, { timestamps: true });

biometricMachineSchema.index({ status: 1 });
biometricMachineSchema.index({ connectionType: 1 });

export default mongoose.model<IBiometricMachine>('BiometricMachine', biometricMachineSchema);
