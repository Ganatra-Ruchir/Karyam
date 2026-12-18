/**
 * `GET /api/team-members?userId=...` used to skip the permission check outright
 * whenever `userId` was present, and the handler never checked that the id was
 * the caller's own — so any authenticated user could read anyone's record,
 * salary included. `?userId[$ne]=null` slipped through the same hole.
 *
 * These pin the guard: self-lookup passes, anything else defers to the
 * permission middleware.
 */
const mockRequirePermission = jest.fn();
jest.mock('../middleware/rbac.middleware', () => ({
  // Route registration calls this at import time, before any test has set a
  // return value — fall back to a no-op so the router still builds.
  requirePermission: (perm: string) => mockRequirePermission(perm) ?? ((): void => undefined),
}));
jest.mock('../middleware/auth.middleware', () => ({ protect: jest.fn() }));
jest.mock('../controllers/teamMemberController', () => ({
  getMyTeamMember: jest.fn(),
  getTeamMemberDirectory: jest.fn(),
  getColleagues: jest.fn(),
  updateMyTeamMember: jest.fn(),
  getAllTeamMembers: jest.fn(),
  getTeamMemberById: jest.fn(),
  createTeamMember: jest.fn(),
  updateTeamMember: jest.fn(),
  deleteTeamMember: jest.fn(),
  getTeamMemberTasks: jest.fn(),
  getTeamMemberTaskStats: jest.fn(),
  updateTeamMemberSkills: jest.fn(),
  updateSocialProfiles: jest.fn(),
  addDocument: jest.fn(),
  removeDocument: jest.fn(),
  getOrganizationAnalytics: jest.fn(),
  linkTeamMemberAccount: jest.fn(),
}));

import teamMemberRouter, { allowSelfListingOrPermission } from '../routes/teamMember.routes';

const SELF = '507f1f77bcf86cd799439011';
const OTHER = '507f1f77bcf86cd799439012';

const run = (query: any, user: any = { _id: SELF }) => {
  const next = jest.fn();
  const permissionCheck = jest.fn();
  mockRequirePermission.mockReturnValue(permissionCheck);
  allowSelfListingOrPermission({ query, user }, {}, next);
  return { next, permissionCheck };
};

describe('team member listing guard', () => {
  it('lets a caller read their own record without the permission', () => {
    const { next, permissionCheck } = run({ userId: SELF });
    expect(next).toHaveBeenCalled();
    expect(permissionCheck).not.toHaveBeenCalled();
  });

  it("requires the permission for someone else's record", () => {
    const { next, permissionCheck } = run({ userId: OTHER });
    expect(next).not.toHaveBeenCalled();
    expect(mockRequirePermission).toHaveBeenCalledWith('view_team_members');
    expect(permissionCheck).toHaveBeenCalled();
  });

  it('requires the permission for an unfiltered listing', () => {
    const { next, permissionCheck } = run({});
    expect(next).not.toHaveBeenCalled();
    expect(permissionCheck).toHaveBeenCalled();
  });

  it('does not treat an operator object as a self-lookup', () => {
    // `?userId[$ne]=null` arrives as an object, not a string.
    const { next, permissionCheck } = run({ userId: { $ne: null } });
    expect(next).not.toHaveBeenCalled();
    expect(permissionCheck).toHaveBeenCalled();
  });

  it('does not treat a repeated parameter as a self-lookup', () => {
    // `?userId=<self>&userId=<other>` arrives as an array.
    const { next, permissionCheck } = run({ userId: [SELF, OTHER] });
    expect(next).not.toHaveBeenCalled();
    expect(permissionCheck).toHaveBeenCalled();
  });

  it('falls back to the permission check when there is no authenticated user', () => {
    const { next, permissionCheck } = run({ userId: SELF }, null);
    expect(next).not.toHaveBeenCalled();
    expect(permissionCheck).toHaveBeenCalled();
  });
});

describe('the colleague directory', () => {
  // Deliberately unprivileged: the self-service flows that have to name a
  // colleague — leave handover above all — are used by people who hold no
  // `view_team_members` grant. Gating it there is what took Request Absence
  // down for every ordinary user.
  const layerFor = (path: string) =>
    (teamMemberRouter as any).stack.find(
      (l: any) => l.route?.path === path && l.route?.methods?.get,
    );

  it('is registered', () => {
    expect(layerFor('/directory')).toBeDefined();
  });

  it('carries no permission guard, unlike the full listing', () => {
    // One handler and nothing before it. The full listing has its guard in
    // front, which is the difference being pinned here.
    expect(layerFor('/directory').route.stack).toHaveLength(1);
    expect(layerFor('/').route.stack.length).toBeGreaterThan(1);
  });

  it('serves the colleague picker without a permission guard too', () => {
    expect(layerFor('/colleagues')).toBeDefined();
    expect(layerFor('/colleagues').route.stack).toHaveLength(1);
  });

  it('matches /colleagues before the /:id record route', () => {
    const paths = (teamMemberRouter as any).stack.map((l: any) => l.route?.path);
    expect(paths.indexOf('/colleagues')).toBeLessThan(paths.indexOf('/:id'));
  });
});
