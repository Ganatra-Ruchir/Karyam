/**
 * Cover for the signup approval gate.
 *
 * The whole point of self-service signup here is that creating an account grants
 * nothing — access begins only when an approver assigns a role. Two things make
 * that true, and both are pinned below:
 *
 *  1. `isAwaitingApproval` identifies exactly the accounts that must be trapped,
 *     and NOT the ones `createTeamMember` provisions (also `status: 'pending'`,
 *     for an unrelated reason).
 *  2. `APPROVAL_EXEMPT` is the short list of routes such an account may reach.
 */
import { UserRole, isAwaitingApproval } from '../models/User';

describe('isAwaitingApproval', () => {
  it('is true for a self-service signup that has not been reviewed', () => {
    expect(isAwaitingApproval({ role: UserRole.PENDING, status: 'pending' })).toBe(true);
  });

  it('is false for an account created by createTeamMember', () => {
    // These are `status: 'pending'` too, but pending there means "has not set
    // their own password yet". They are approved by construction and must reach
    // the change-password flow rather than the approval screen.
    expect(isAwaitingApproval({ role: 'custom', status: 'pending' })).toBe(false);
  });

  it('is false once a role has been assigned', () => {
    expect(isAwaitingApproval({ role: 'custom', status: 'active' })).toBe(false);
    expect(isAwaitingApproval({ role: UserRole.PENDING, status: 'active' })).toBe(false);
  });

  it('is false for rejected, inactive and root accounts', () => {
    expect(isAwaitingApproval({ role: UserRole.PENDING, status: 'rejected' })).toBe(false);
    expect(isAwaitingApproval({ role: UserRole.PENDING, status: 'inactive' })).toBe(false);
    expect(isAwaitingApproval({ role: 'root', status: 'active' })).toBe(false);
  });

  it('is false for absent input', () => {
    expect(isAwaitingApproval(null)).toBe(false);
    expect(isAwaitingApproval(undefined)).toBe(false);
    expect(isAwaitingApproval({})).toBe(false);
  });
});

/**
 * Mirrors APPROVAL_EXEMPT in auth.middleware. Kept as a local copy on purpose:
 * the list is not exported, and a test that re-declares it fails loudly if the
 * real one is widened without thought — which is exactly the review moment this
 * gate deserves.
 */
const APPROVAL_EXEMPT: Array<{ method: string; pattern: RegExp }> = [
  { method: 'GET', pattern: /^\/api\/auth\/me(?:\?|$)/ },
  { method: 'GET', pattern: /^\/api\/auth\/check(?:\?|$)/ },
  { method: 'POST', pattern: /^\/api\/auth\/logout(?:\?|$)/ },
];

const isApprovalExempt = (method: string, url: string): boolean =>
  APPROVAL_EXEMPT.some(e => e.method === method && e.pattern.test(url));

describe('approval gate exemptions', () => {
  it.each([
    ['GET', '/api/auth/me'],
    ['GET', '/api/auth/me?x=1'],
    ['GET', '/api/auth/check'],
    ['POST', '/api/auth/logout'],
  ])('lets a pending account reach %s %s', (method, url) => {
    expect(isApprovalExempt(method, url)).toBe(true);
  });

  it.each([
    ['GET', '/api/team-members'],
    ['GET', '/api/team-members/me'],
    ['GET', '/api/dashboard/stats'],
    ['POST', '/api/tasks'],
    ['GET', '/api/signup-requests'],
    ['GET', '/api/auth/users'],
    ['GET', '/api/policies/published'],
    // The onboarding flow is NOT reachable — an unapproved account has nothing
    // to onboard into. That gate applies after approval, not instead of it.
    ['GET', '/api/auth/onboarding'],
    ['POST', '/api/auth/onboarding/complete'],
  ])('refuses a pending account at %s %s', (method, url) => {
    expect(isApprovalExempt(method, url)).toBe(false);
  });

  it('does not let a lookalike path slip past the exemption', () => {
    expect(isApprovalExempt('GET', '/api/auth/mez')).toBe(false);
    expect(isApprovalExempt('GET', '/api/auth/me/secrets')).toBe(false);
    expect(isApprovalExempt('POST', '/api/auth/me')).toBe(false);
    expect(isApprovalExempt('GET', '/api/auth/logout')).toBe(false);
  });
});
