/**
 * Which dashboard a person lands on.
 *
 * Three dashboards exist: the admin one (`access_admin_dashboard`), the
 * manager view at /dashboard/me (anyone holding one of the permissions below),
 * and the personal one at /dashboard/team-member. /dashboard/me used to bounce
 * everyone else on to /dashboard/team-member, so the menu link never lit up and
 * every sign-in took two redirects. Resolving the destination once, here, lets
 * the /dashboard router and the menu point straight at it.
 */
export const MANAGER_DASHBOARD_PERMISSIONS = [
  'view_team_members',
  'view_reports',
  'manage_roles',
  'manage_planner',
  'view_all_tasks',
] as const;

export const ADMIN_DASHBOARD_PATH = '/dashboard/admin';
export const MANAGER_DASHBOARD_PATH = '/dashboard/me';
export const PERSONAL_DASHBOARD_PATH = '/dashboard/team-member';

/** The non-admin dashboard for this person. */
export const personalDashboardPath = (
  isRoot: boolean,
  hasAnyPermission: (permissions: string[]) => boolean,
): string =>
  isRoot || hasAnyPermission([...MANAGER_DASHBOARD_PERMISSIONS])
    ? MANAGER_DASHBOARD_PATH
    : PERSONAL_DASHBOARD_PATH;
