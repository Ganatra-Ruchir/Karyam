import mongoose, { Document, Schema } from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

export enum UserRole {
  ROOT = 'root',
  SUPER_ADMIN = 'super_admin',
  ADMIN = 'admin',
  MANAGER = 'manager',
  TEAM_MEMBER = 'teamMember',
  NORMAL = 'normal',
  CUSTOM = 'custom',
  /**
   * Holding role for a self-service signup that nobody has approved yet.
   *
   * It grants nothing: there is no Role document behind it, so
   * `resolveUserPermissions` returns an empty set and every `requirePermission`
   * check fails. The approval gate in auth.middleware refuses the account
   * outright, so the empty permission set is a second line rather than the only
   * one. An account leaves this role exactly once, when an approver assigns a
   * real one — that assignment IS the approval.
   */
  PENDING = 'pending'
}

/**
 * Lifecycle of an account, independent of what it may do once it is live.
 *
 * `pending`  — signed up, waiting on a human. Can authenticate, can reach
 *              nothing (see APPROVAL_EXEMPT in auth.middleware).
 * `rejected` — an approver turned the request down. Cannot log in at all, and
 *              the address stays claimed so the queue cannot be re-spammed.
 * `inactive` — was live, then deactivated (e.g. the team member was
 *              terminated). Cannot log in.
 * `active`   — normal.
 */
export const USER_STATUSES = ['active', 'inactive', 'pending', 'rejected'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

/**
 * True only for a self-service signup that nobody has approved yet.
 *
 * Deliberately requires BOTH the holding role and the pending status.
 * `status: 'pending'` alone is not enough: `createTeamMember` also creates its
 * accounts pending (there, it means "has not set their own password yet"), and
 * those are approved by construction — HR created them on purpose. Gating on
 * status alone would lock every new joiner out of the change-password flow.
 *
 * The single source of truth for the approval gate in auth.middleware and for
 * the `approvalPending` flag the client routes on.
 */
export const isAwaitingApproval = (user: {
  role?: unknown;
  status?: unknown;
} | null | undefined): boolean =>
  !!user && user.status === 'pending' && user.role === UserRole.PENDING;

export interface IUser extends Document {
  name: string;
  email: string;
  password: string;
  role: string;
  roles?: string[];
  customPermissions?: string[];
  status?: string;
  lastLogin?: Date;
  avatarUrl?: string;
  mustChangePassword?: boolean;
  onboardingCompleted?: boolean;
  onboardingCompletedAt?: Date;
  // Signup-approval trail. Only populated on accounts that came in through
  // self-service signup; admin-created accounts never enter the queue.
  signupRequestedAt?: Date;
  reviewedBy?: mongoose.Types.ObjectId;
  reviewedAt?: Date;
  rejectionReason?: string;
  // Account lockout after repeated wrong passwords (security.maxLoginAttempts).
  failedLoginAttempts?: number;
  lockUntil?: Date;
  // Self-service password reset: hash of the emailed single-use token.
  passwordResetTokenHash?: string;
  passwordResetExpires?: Date;
  // Authenticator-app two-step sign-in (services/totpMfa.ts). Secrets are
  // stored encrypted; recovery codes as hashes.
  mfaEnabled?: boolean;
  mfaEnrolledAt?: Date;
  mfaTotpSecret?: string;
  mfaTotpPendingSecret?: string;
  mfaTotpLastStep?: number;
  mfaRecoveryCodes?: string[];
  createdAt: Date;
  updatedAt: Date;
  comparePassword(candidatePassword: string): Promise<boolean>;
  generateAuthToken(): string;
}

const userSchema = new Schema<IUser>(
  {
    name: {
      type: String,
      required: [true, 'Please provide a name'],
      trim: true,
      maxlength: [50, 'Name cannot be more than 50 characters'],
    },
    email: {
      type: String,
      required: [true, 'Please provide an email'],
      unique: true,
      match: [
        /^(([^<>()[\]\\.,;:\s@"]+(\.[^<>()[\]\\.,;:\s@"]+)*)|(".+"))@((\[[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\])|(([a-zA-Z\-0-9]+\.)+[a-zA-Z]{2,}))$/,
        'Please provide a valid email',
      ],
      lowercase: true,
    },
    password: {
      type: String,
      required: [true, 'Please provide a password'],
      minlength: [8, 'Password must be at least 8 characters'],
      select: false,
    },
    role: {
      type: Schema.Types.Mixed,
      default: 'custom',
    },
    roles: [{
      type: Schema.Types.ObjectId,
      ref: 'Role'
    }],
    customPermissions: [{
      type: String
    }],
    status: {
      type: String,
      enum: USER_STATUSES,
      default: 'active',
    },
    lastLogin: {
      type: Date,
    },
    avatarUrl: {
      type: String,
      trim: true,
    },
    mustChangePassword: {
      type: Boolean,
      default: false,
    },
    // Deliberately has NO schema default. The onboarding gate tests for an
    // explicit `false`, which only `createTeamMember` sets — accounts that predate
    // onboarding read as `undefined` and are never locked out of a flow that did
    // not exist when they joined.
    onboardingCompleted: {
      type: Boolean,
    },
    onboardingCompletedAt: {
      type: Date,
    },
    // Set only by the self-service signup route; its presence is what marks an
    // account as having come from the approval queue rather than from an admin.
    signupRequestedAt: {
      type: Date,
    },
    reviewedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
    },
    reviewedAt: {
      type: Date,
    },
    rejectionReason: {
      type: String,
      trim: true,
      maxlength: [500, 'Rejection reason cannot be more than 500 characters'],
    },
    // Credential-state fields are never selected by default: they must not reach
    // the auth cache, API responses or socket payloads.
    failedLoginAttempts: { type: Number, default: 0, select: false },
    lockUntil: { type: Date, select: false },
    passwordResetTokenHash: { type: String, select: false },
    passwordResetExpires: { type: Date, select: false },
    mfaEnabled: { type: Boolean, default: false },
    mfaEnrolledAt: { type: Date },
    mfaTotpSecret: { type: String, select: false },
    mfaTotpPendingSecret: { type: String, select: false },
    mfaTotpLastStep: { type: Number, select: false },
    mfaRecoveryCodes: { type: [String], select: false },
  },
  { timestamps: true }
);

// Indexes for performance
userSchema.index({ email: 1 });
userSchema.index({ status: 1 });
userSchema.index({ roles: 1 });
userSchema.index({ role: 1, status: 1 });
// Drives the approval queue listing, newest request first.
userSchema.index({ status: 1, signupRequestedAt: -1 });
userSchema.index({ lastLogin: -1 });
userSchema.index({ passwordResetTokenHash: 1 }, { sparse: true });

// Normalize role to lowercase before saving. Prevents the "root" vs "ROOT"
// drift documented in SECURITY_AUDIT #11 — every authz check now reads a single
// canonical casing. Existing rows still need a one-off lowercase migration.
userSchema.pre('save', function (next) {
  if (this.isModified('role') && typeof this.role === 'string') {
    this.role = (this.role as string).toLowerCase();
  }
  next();
});

// Hash password before saving
userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();

  try {
    const salt = await bcrypt.genSalt(12);
    this.password = await bcrypt.hash(this.password, salt);
    next();
  } catch (error: any) {
    next(error);
  }
});

// Compare password method
userSchema.methods.comparePassword = async function (candidatePassword: string): Promise<boolean> {
  return bcrypt.compare(candidatePassword, this.password);
};

// Generate JWT token — 7 day expiry (was 365d — too long)
userSchema.methods.generateAuthToken = function (): string {
  const secretKey = process.env.JWT_SECRET;
  if (!secretKey) throw new Error('JWT_SECRET is not configured');

  return jwt.sign(
    {
      id: this._id.toString(),
      role: this.role,
    },
    secretKey,
    { expiresIn: '7d' } as jwt.SignOptions
  );
};

const User = mongoose.model<IUser>('User', userSchema);

export default User;