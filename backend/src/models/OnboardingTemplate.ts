import mongoose, { Document, Schema } from 'mongoose';

/**
 * The organisation's onboarding checklist, as a template.
 *
 * One list, ordered, applied to every joiner. Each joiner then gets their own
 * copy (OnboardingProgress) so editing the template later cannot rewrite what
 * someone was actually asked to do — a checklist that changes retroactively is
 * not a record of anything.
 *
 * Deliberately separate from the policy-acknowledgment gate in
 * onboardingService: that gate decides whether the app opens at all, and is the
 * joiner's own obligation. This is the wider list of things that have to happen
 * around a joiner, much of it other people's work.
 */

/** Who is expected to action an item. */
export const ONBOARDING_OWNERS = ['team_member', 'hr', 'manager', 'it'] as const;
export type OnboardingOwner = (typeof ONBOARDING_OWNERS)[number];

export interface IOnboardingTemplate extends Document {
  title: string;
  description?: string;
  owner: OnboardingOwner;
  /** Position in the list. Ties break on creation order. */
  order: number;
  /** A required item blocks the checklist from reading as complete. */
  required: boolean;
  /** Retired items stop reaching new joiners without disturbing existing ones. */
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const onboardingTemplateSchema = new Schema<IOnboardingTemplate>({
  title: { type: String, required: [true, 'Title is required'], trim: true, maxlength: 200 },
  description: { type: String, trim: true, maxlength: 2000 },
  owner: { type: String, enum: ONBOARDING_OWNERS, default: 'hr', index: true },
  order: { type: Number, default: 0, index: true },
  required: { type: Boolean, default: true },
  isActive: { type: Boolean, default: true, index: true },
}, { timestamps: true });

onboardingTemplateSchema.index({ isActive: 1, order: 1 });

export default mongoose.model<IOnboardingTemplate>('OnboardingTemplate', onboardingTemplateSchema);
