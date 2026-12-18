/**
 * Who sees a proposed contact, and who sees the directory.
 *
 * The workflow the report asks for: anyone may propose, only an approver
 * admits. The visibility rule is the part worth pinning — a proposal must be
 * private to its proposer and the reviewers, and the directory that existed
 * before this workflow must not disappear behind an approval queue.
 */
import {
  APPROVED_FILTER,
  CONTACT_STATUS,
  CONTACT_STATUSES,
  isContactStatus,
  visibleContactsFilter,
} from '../constants/contactApproval';

/** A stand-in for Mongo: does this document satisfy the filter? */
const matches = (filter: any, doc: Record<string, any>): boolean => {
  if (filter.$or) return filter.$or.some((clause: any) => matches(clause, doc));
  return Object.entries(filter).every(([key, condition]: [string, any]) => {
    if (condition && typeof condition === 'object' && '$exists' in condition) {
      return (key in doc) === condition.$exists;
    }
    return doc[key] === condition;
  });
};

const approved = { status: CONTACT_STATUS.APPROVED, createdBy: 'someone' };
const pendingMine = { status: CONTACT_STATUS.PENDING, createdBy: 'me' };
const pendingTheirs = { status: CONTACT_STATUS.PENDING, createdBy: 'someone' };
const rejectedMine = { status: CONTACT_STATUS.REJECTED, createdBy: 'me' };
const legacy = { createdBy: 'someone' }; // written before the workflow existed

describe('the statuses', () => {
  it('are pending, approved and rejected', () => {
    expect(CONTACT_STATUSES).toEqual(['pending', 'approved', 'rejected']);
  });

  it('rejects anything else', () => {
    expect(isContactStatus('approved')).toBe(true);
    expect(isContactStatus('deleted')).toBe(false);
    expect(isContactStatus(undefined)).toBe(false);
  });
});

describe('what an ordinary user sees', () => {
  const filter = visibleContactsFilter('me', false);

  it('sees the approved directory', () => {
    expect(matches(filter, approved)).toBe(true);
  });

  it('sees their own proposal while it waits', () => {
    expect(matches(filter, pendingMine)).toBe(true);
  });

  it('sees their own rejected proposal, so they can see why', () => {
    expect(matches(filter, rejectedMine)).toBe(true);
  });

  it('does NOT see somebody else\'s unapproved proposal', () => {
    expect(matches(filter, pendingTheirs)).toBe(false);
  });

  it('still sees contacts that predate the workflow', () => {
    // These carry no `status` at all. Reading absent as pending would hide the
    // entire existing directory behind a queue nobody asked for.
    expect(matches(filter, legacy)).toBe(true);
  });
});

describe('what a reviewer sees', () => {
  const filter = visibleContactsFilter('me', true);

  it.each([approved, pendingMine, pendingTheirs, rejectedMine, legacy])(
    'sees everything, so the queue and the directory are one listing',
    (doc) => {
      expect(matches(filter, doc)).toBe(true);
    },
  );
});

describe('APPROVED_FILTER', () => {
  it('accepts an approved record', () => {
    expect(matches(APPROVED_FILTER, approved)).toBe(true);
  });

  it('accepts a record written before the workflow', () => {
    expect(matches(APPROVED_FILTER, legacy)).toBe(true);
  });

  it('excludes one still waiting', () => {
    expect(matches(APPROVED_FILTER, pendingTheirs)).toBe(false);
  });

  it('excludes a rejected one', () => {
    expect(matches(APPROVED_FILTER, rejectedMine)).toBe(false);
  });
});
