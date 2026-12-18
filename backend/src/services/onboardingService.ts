// backend/src/services/onboardingService.ts
/**
 * First-login onboarding: a new joiner must acknowledge every mandatory policy
 * before the rest of the application opens up.
 *
 * "Mandatory" is the policy's own `acknowledgmentType` — `mandatory_immediate`
 * and `mandatory_grace`. `optional` policies are readable but never block.
 * A policy only counts once it is `published`; drafts and archived versions are
 * not obligations.
 *
 * The gate itself lives in auth.middleware so no new route can forget it; this
 * module is the single place that decides what is still outstanding, so the
 * screen the user sees and the check that lets them past cannot disagree.
 */

import mongoose from 'mongoose';
import Policy from '../models/Policy';
import TeamMember from '../models/TeamMember';
import { hasAcknowledgedCurrentCycle, inEffectPolicyFilter, isMemberTargeted } from './policyAudienceService';

const MANDATORY_ACKNOWLEDGMENT_TYPES = ['mandatory_immediate', 'mandatory_grace'];

export interface OutstandingPolicy {
  _id: string;
  title: string;
  description: string;
  category?: string;
  version: string;
  effectiveDate?: Date;
  acknowledgmentType: string;
  /** The signer must verify an emailed code before acknowledging. */
  requiresOtp: boolean;
}

/**
 * The Team Member record linked to a user account, if any.
 *
 * Exported because the onboarding screen has to post acknowledgments keyed by
 * team member id, and the gate keeps `/api/team-members/me` shut — returning it with
 * the status is narrower than widening the exempt list.
 */
export const teamMemberIdForUser = async (userId: string): Promise<mongoose.Types.ObjectId | null> => {
  const teamMember = await TeamMember.findOne({ userId }).select('_id').lean();
  return teamMember ? (teamMember._id as mongoose.Types.ObjectId) : null;
};

/**
 * Mandatory policies in force and aimed at this user that they have not
 * validly acknowledged in the current acknowledgment cycle — the same rules the
 * acknowledgment endpoint applies, so the screen never asks for a signature
 * that would then be refused.
 *
 * A user with no Team Member record has nothing to acknowledge against — the
 * acknowledgment is keyed by team member — so they are treated as having nothing
 * outstanding rather than being locked out of an account they cannot unlock.
 */
export const outstandingOnboardingPolicies = async (
  userId: string,
): Promise<OutstandingPolicy[]> => {
  const teamMemberId = await teamMemberIdForUser(userId);
  if (!teamMemberId) return [];

  const mandatory = await Policy.find({
    ...inEffectPolicyFilter(),
    acknowledgmentType: { $in: MANDATORY_ACKNOWLEDGMENT_TYPES },
  })
    .select('title description category version effectiveDate acknowledgmentType requiresOtp targetAudience status expiryDate publishedAt acknowledgmentCycleStartedAt gracePeriodDays')
    .lean();

  const outstanding: OutstandingPolicy[] = [];
  for (const p of mandatory) {
    if (!(await isMemberTargeted(p, teamMemberId))) continue;
    if (await hasAcknowledgedCurrentCycle(p, teamMemberId)) continue;
    outstanding.push({
      _id: p._id.toString(),
      title: p.title,
      description: p.description,
      category: p.category,
      version: p.version,
      effectiveDate: p.effectiveDate,
      acknowledgmentType: p.acknowledgmentType,
      requiresOtp: !!p.requiresOtp,
    });
  }
  return outstanding;
};

/** True when nothing mandatory is left for this user to acknowledge. */
export const hasCompletedOnboarding = async (userId: string): Promise<boolean> =>
  (await outstandingOnboardingPolicies(userId)).length === 0;
