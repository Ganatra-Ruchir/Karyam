import mongoose, { Document, Schema } from 'mongoose';
import { ONBOARDING_OWNERS, OnboardingOwner } from './OnboardingTemplate';

/**
 * One joiner's onboarding, as a snapshot.
 *
 * The item text is copied from the template rather than referenced, so a later
 * edit to the template cannot rewrite what this person was asked to do. The
 * `template` id is kept for traceability, but nothing reads through it for
 * display.
 *
 * `skipped` ("not applicable") exists because not every OPTIONAL item applies
 * to every joiner — an IT laptop for someone who brings their own. A REQUIRED
 * item is never skipped: it is done, or waived by someone with
 * `manage_onboarding` who records why — never by the joiner on their own
 * checklist, which would let them complete it by declaring everything moot.
 */

export const ONBOARDING_ITEM_STATUSES = ['pending', 'done', 'skipped', 'waived'] as const;

/** Statuses that settle an item. A required item settles only as done or waived. */
export const isItemSettled = (item: { required?: boolean; status?: string }): boolean =>
  item.required
    ? item.status === 'done' || item.status === 'waived'
    : item.status === 'done' || item.status === 'skipped' || item.status === 'waived';
export type OnboardingItemStatus = (typeof ONBOARDING_ITEM_STATUSES)[number];

export interface IOnboardingProgress extends Document {
  teamMember: mongoose.Types.ObjectId;
  items: {
    template?: mongoose.Types.ObjectId;
    title: string;
    description?: string;
    owner: OnboardingOwner;
    required: boolean;
    order: number;
    status: OnboardingItemStatus;
    note?: string;
    completedBy?: mongoose.Types.ObjectId;
    completedAt?: Date;
    waivedBy?: mongoose.Types.ObjectId;
    waivedAt?: Date;
    waiverReason?: string;
  }[];
  startedAt: Date;
  /** Set once every required item is done or waived. */
  completedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const onboardingProgressSchema = new Schema<IOnboardingProgress>({
  teamMember: {
    type: Schema.Types.ObjectId,
    ref: 'TeamMember',
    required: true,
    unique: true,
    index: true,
  },
  items: [{
    template: { type: Schema.Types.ObjectId, ref: 'OnboardingTemplate' },
    title: { type: String, required: true, trim: true },
    description: { type: String, trim: true },
    owner: { type: String, enum: ONBOARDING_OWNERS, default: 'hr' },
    required: { type: Boolean, default: true },
    order: { type: Number, default: 0 },
    status: { type: String, enum: ONBOARDING_ITEM_STATUSES, default: 'pending', index: true },
    note: { type: String, trim: true, maxlength: 1000 },
    completedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    completedAt: { type: Date },
    waivedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    waivedAt: { type: Date },
    waiverReason: { type: String, trim: true, maxlength: 1000 },
  }],
  startedAt: { type: Date, default: Date.now },
  completedAt: { type: Date },
}, { timestamps: true });

export default mongoose.model<IOnboardingProgress>('OnboardingProgress', onboardingProgressSchema);
