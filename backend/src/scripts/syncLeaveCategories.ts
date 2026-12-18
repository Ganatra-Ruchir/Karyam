/**
 * Bring every leave policy up to the full category catalogue.
 *
 * The New Absence Request dropdown is built from the ACTIVE POLICY's own
 * `leaveTypes`, not from the catalogue — the catalogue is only the menu the
 * policy form offers. So a category can exist in code, be selectable when
 * editing a policy, and still never appear in a request until somebody puts it
 * on the policy. That is why a tenant whose policy carried only Casual saw only
 * Casual, however many types the system knew about.
 *
 * This adds the missing ones once, for policies that already exist.
 *
 * Idempotent: a category the policy already carries is left exactly as it is,
 * including any settings an administrator has since changed. Run it as many
 * times as you like.
 *
 *   npm run migrate:leave-categories
 *
 * Nothing about this is required going forward — the Absence Policies screen can
 * add the same categories by hand, and a new policy offers all of them.
 */

import mongoose from 'mongoose';
import dotenv from 'dotenv';
import LeavePolicy from '../models/LeavePolicy';
import { LEAVE_CATEGORY_DEFAULTS } from '../constants/leaveCategories';

dotenv.config();

const syncLeaveCategories = async () => {
  const mongoUri = process.env.MONGO_URI;
  if (!mongoUri) {
    throw new Error('MONGO_URI not found in environment variables');
  }

  await mongoose.connect(mongoUri);
  console.log('Connected to MongoDB');

  const policies = await LeavePolicy.find();
  if (policies.length === 0) {
    console.log('No leave policies exist yet. A policy created from now on offers every category.');
    return;
  }

  let policiesChanged = 0;
  let categoriesAdded = 0;

  for (const policy of policies) {
    const label = policy.department || (policy.isDefault ? 'default policy' : String(policy._id));
    const present = new Set((policy.leaveTypes ?? []).map((lt: any) => lt.type));
    const missing = LEAVE_CATEGORY_DEFAULTS.filter(c => !present.has(c.key));

    if (missing.length === 0) {
      console.log(`  = ${label}: already complete`);
      continue;
    }

    for (const category of missing) {
      policy.leaveTypes.push({
        type: category.key,
        displayName: category.label,
        totalDays: category.defaultDays,
        unlimited: category.unlimited ?? false,
        requiresApproval: category.requiresApproval ?? true,
        documentRequired: category.documentRequired ?? false,
        priorityLevel: category.priorityLevel ?? 'normal',
      } as any);
    }

    await policy.save();
    policiesChanged += 1;
    categoriesAdded += missing.length;
    console.log(`  + ${label}: added ${missing.map(c => c.label).join(', ')}`);
  }

  console.log(
    `\nDone. ${categoriesAdded} categor${categoriesAdded === 1 ? 'y' : 'ies'} added across ` +
    `${policiesChanged} polic${policiesChanged === 1 ? 'y' : 'ies'}.`,
  );
};

syncLeaveCategories()
  .catch(error => {
    console.error('Failed to sync leave categories:', error?.message || error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
