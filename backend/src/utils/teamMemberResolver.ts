/**
 * Resolving the TeamMember record that belongs to a signed-in user.
 *
 * Three sites used to carry their own copy of this logic (check-in, check-out
 * and `getMyTeamMember`), and every copy had the same defect: when no record
 * was linked by `userId` they went straight to `TeamMember.create({ email })`.
 * `email` is unique on the collection, so for the common case — HR created the
 * team member first and the account was provisioned later without the link
 * being written — the insert threw E11000 and the caller saw a 400/500. That is
 * what surfaced as "Failed to load leave data" and as check-in failing outright
 * for those users.
 *
 * Records are never matched to an account by email alone. Email is the one
 * identity field a user can change about themselves, so adopting an unlinked
 * record by address let anyone who set their email to a colleague's take that
 * record — and its pay, documents and payslips — with it. An unlinked record
 * for the caller's address is now reported, and HR links it explicitly
 * (PUT /team-members/:id/link-account). Only a genuinely unknown address gets
 * a fresh stub record.
 */

import mongoose from 'mongoose';
import TeamMember from '../models/TeamMember';
import { logger } from './logger';

interface ActingUser {
  _id: mongoose.Types.ObjectId | string;
  name?: string;
  email?: string;
}

/**
 * The acting user's id as something safe to query on, or null.
 *
 * `req.user` survives a Redis JSON round-trip, so `_id` reaches here as an
 * ObjectId on a cache miss and as a string on a hit. Both are fine; anything
 * else — undefined, null, an empty string, an object smuggled in from a query
 * parameter — is not an identity and must never reach a filter. See the note in
 * `resolveOrLinkTeamMember` for what happens when it does.
 */
export const normalizeActingUserId = (
  raw: unknown,
): mongoose.Types.ObjectId | null => {
  if (raw instanceof mongoose.Types.ObjectId) return raw;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return mongoose.Types.ObjectId.isValid(trimmed)
    ? new mongoose.Types.ObjectId(trimmed)
    : null;
};

/**
 * The team member record linked to this user, or null — without creating one.
 *
 * The read-only counterpart to `resolveOrLinkTeamMember`, and it carries the
 * same guard: an unidentified caller returns null rather than reaching a filter
 * that matches everybody. Read paths that key on `userId` should go through this
 * instead of querying directly, because the failure mode there is not an error —
 * it is somebody else's record, returned silently.
 */
export async function findLinkedTeamMemberId(
  user: ActingUser | null | undefined,
): Promise<mongoose.Types.ObjectId | null> {
  const userId = normalizeActingUserId(user?._id);
  if (!userId) return null;

  const linked = await TeamMember.findOne({ userId }).select('_id').lean();
  return linked ? (linked._id as mongoose.Types.ObjectId) : null;
}

/**
 * The caller's own TeamMember record, creating a stub when none exists.
 *
 * Resolution order:
 *   1. a record already linked to this user id;
 *   2. a record carrying the same email but not linked to this account —
 *      refused with a message to ask HR (never adopted);
 *   3. a fresh stub.
 */
export async function resolveOrLinkTeamMember(user: ActingUser) {
  // Establish WHO is asking before querying on it.
  //
  // Mongoose strips an undefined value out of a filter, so
  // `findOne({ userId: undefined })` is `findOne({})` — it matches the whole
  // collection and returns whichever record comes back first. Every caller in
  // that state resolves to the SAME team member, and since attendance is keyed
  // on the team member, the first of them to check in takes the day and all the
  // others are told it is already recorded. That is precisely the repeatedly
  // reported "only one account can check in", and it fails silently: nothing
  // errors, the wrong record is simply returned.
  //
  // `null` is no better — it is kept in the filter and matches every UNLINKED
  // record, which is the same collision by a different route.
  const userId = normalizeActingUserId(user?._id);
  if (!userId) {
    throw new TeamMemberLinkError(
      'Your session does not identify you well enough to record attendance. Sign out and back in.',
    );
  }

  const linked = await TeamMember.findOne({ userId }).select('_id').lean();
  if (linked) return linked._id as mongoose.Types.ObjectId;

  const email = (user.email || '').trim().toLowerCase();

  if (email) {
    const existing = await TeamMember.findOne({ email }).select('_id userId').lean();
    if (existing) {
      throw new TeamMemberLinkError(
        existing.userId
          ? 'A team member record already exists for this email address and is linked to another account. Ask HR to correct the link.'
          : 'Your team member record has not been linked to your account yet. Ask HR to link it.',
      );
    }
  }

  const nameParts = (user.name || 'User').split(' ');
  const firstName = nameParts[0] || 'User';
  const lastName = nameParts.slice(1).join(' ') || 'TeamMember';
  // TM-AUTO- prefix so the bootstrap counter regex (which matches TM-\d+)
  // cannot seed itself from a 13-digit timestamp.
  const created = await TeamMember.create({
    teamMemberId: `TM-AUTO-${Date.now()}`,
    firstName,
    lastName,
    email: email || undefined,
    phone: '0000000000',
    position: 'TeamMember',
    salary: 0,
    salaryType: 'monthly',
    hireDate: new Date(),
    status: 'active',
    userId,
  });

  return created._id as mongoose.Types.ObjectId;
}

/** Raised when an email address is already claimed by someone else's record. */
export class TeamMemberLinkError extends Error {
  readonly statusCode = 409;
  constructor(message: string) {
    super(message);
    this.name = 'TeamMemberLinkError';
  }
}
