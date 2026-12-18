/**
 * Who may raise an absence request for themselves.
 *
 * The rule attaches to the `access_admin_dashboard` permission rather than to a
 * role label, because `admin` and `super_admin` carry no built-in power in this
 * codebase — a label check would catch the wrong accounts, or none.
 */
import { holdsAllPermissions, isRoot } from '../utils/authorization';
import { ADMIN_CAPABILITY, adminMayRequestAbsence } from '../constants/absenceEligibility';

/** The predicate the controller applies, kept in one place so it is testable. */
const mayRequestAbsence = (user: any): boolean => {
  if (adminMayRequestAbsence()) return true;
  if (isRoot(user)) return true;
  return !holdsAllPermissions(user, [ADMIN_CAPABILITY]);
};

const employee = { role: 'teamMember', permissions: ['create_leave', 'view_leaves'] };
const admin = { role: 'admin', permissions: ['create_leave', ADMIN_CAPABILITY, 'approve_leave'] };
const manager = { role: 'manager', permissions: ['create_leave', 'approve_leave', 'view_team_members'] };
const root = { role: 'root', permissions: [] as string[] };

describe('who may raise an absence request', () => {
  afterEach(() => { delete process.env.ADMIN_MAY_REQUEST_ABSENCE; });

  it('lets an ordinary team member raise one', () => {
    expect(mayRequestAbsence(employee)).toBe(true);
  });

  it('refuses an administrator', () => {
    expect(mayRequestAbsence(admin)).toBe(false);
  });

  it('still lets a manager raise one — approving absence is not administering it', () => {
    // The rule is deliberately not "anyone who can approve": managers approve
    // their team's absence and take their own.
    expect(mayRequestAbsence(manager)).toBe(true);
  });

  it('refuses an administrator who also holds another role', () => {
    // The report's open question, answered: an account either administers the
    // system or is a subject of it, and cannot choose per request.
    const dualRole = {
      role: 'admin',
      permissions: [ADMIN_CAPABILITY],
      customPermissions: ['create_leave', 'view_team_members', 'assign_tasks'],
    };
    expect(mayRequestAbsence(dualRole)).toBe(false);
  });

  it('exempts root, which bypasses every check in this codebase by design', () => {
    expect(mayRequestAbsence(root)).toBe(true);
  });

  it('can be switched off for an organisation whose admins are ordinary staff', () => {
    process.env.ADMIN_MAY_REQUEST_ABSENCE = 'true';
    expect(mayRequestAbsence(admin)).toBe(true);
  });

  it('is not switched off by a value that merely looks truthy', () => {
    process.env.ADMIN_MAY_REQUEST_ABSENCE = 'yes';
    expect(mayRequestAbsence(admin)).toBe(false);
    process.env.ADMIN_MAY_REQUEST_ABSENCE = '1';
    expect(mayRequestAbsence(admin)).toBe(false);
  });
});
