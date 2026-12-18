/**
 * The approval workflow a contact goes through before it joins the directory.
 *
 * Anyone may propose a contact — the people who meet vendors and partners are
 * rarely the people who administer the system, and requiring an administrator to
 * type it in is how a directory goes stale. But a proposal is not yet a record:
 * it is admitted by a decision, never by arriving.
 *
 * So a contact is visible to its proposer and to whoever decides, and to nobody
 * else, until it is approved. Rejection keeps the record and the reason, so the
 * proposer can see why and correct it rather than guessing.
 */

export const CONTACT_STATUS = {
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
} as const;

export type ContactStatus = (typeof CONTACT_STATUS)[keyof typeof CONTACT_STATUS];

export const CONTACT_STATUSES = Object.values(CONTACT_STATUS);

export const isContactStatus = (value: unknown): value is ContactStatus =>
  typeof value === 'string' && (CONTACT_STATUSES as string[]).includes(value);

/**
 * Matches an approved contact, including records written before this workflow
 * existed.
 *
 * Those carry no `status` at all. Treating a missing value as pending would
 * hide the entire existing directory behind an approval queue nobody asked for,
 * so absent reads as approved — they were already in use.
 */
export const APPROVED_FILTER = {
  $or: [
    { status: CONTACT_STATUS.APPROVED },
    { status: { $exists: false } },
    { status: null },
  ],
};

/**
 * What this caller may see: the approved directory, plus their own proposals
 * whatever state those are in.
 *
 * An approver gets everything, so the queue and the directory are one listing
 * they can filter rather than two places to look.
 */
export const visibleContactsFilter = (
  userId: unknown,
  canReview: boolean,
): Record<string, unknown> =>
  canReview ? {} : { $or: [APPROVED_FILTER, { createdBy: userId }] };
