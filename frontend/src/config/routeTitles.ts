import type { MenuSection } from '@/config/menuConfig';

/**
 * Titles for routes the sidebar does not list, or lists under a different
 * name. Menu item names cover the rest. Keyed by path with dynamic segments
 * written as `:`.
 */
const ROUTE_TITLES: Record<string, string> = {
  '/dashboard': 'Dashboard',
  '/dashboard/admin': 'Admin Dashboard',
  '/dashboard/me': 'My Dashboard',
  '/dashboard/team-member': 'My Dashboard',
  '/dashboard/profile': 'Profile',
  '/dashboard/settings': 'Settings',
  '/dashboard/geofences': 'Geofences',
  '/dashboard/biometric': 'Biometric Devices',
  '/dashboard/teams': 'Team Management',
  '/dashboard/teams/attendance': 'Attendance',
  '/dashboard/teams/approvals': 'Approvals',
  '/dashboard/teams/payroll': 'Payroll',
  '/dashboard/teams/settlements': 'Full & Final Settlements',
  '/dashboard/teams/expenses': 'Expenses',
  '/dashboard/teams/salary': 'Salaries',
  '/dashboard/teams/overtime': 'Overtime',
  '/dashboard/teams/shifts': 'Shifts',
  '/dashboard/teams/groups': 'Teams',
  '/dashboard/teams/leaves-management': 'Absence Queue',
  '/dashboard/team-activity': 'Team Activity',
  '/dashboard/self-service/apply-leave': 'Apply for Leave',
  '/dashboard/policies/acknowledge/:': 'Acknowledge Policy',
  '/dashboard/projects/my-tasks': 'My Tasks',
  '/dashboard/projects/reports': 'Project Reports',
  '/dashboard/projects/tasks': 'Project Tasks',
  '/dashboard/analytics/comprehensive': 'Organisation Analytics',
  '/dashboard/roles': 'Roles',
  '/dashboard/roles/:': 'Role Details',
  '/dashboard/performance/feedback/create': 'New Feedback',
  '/dashboard/performance/feedback/:': 'Feedback',
  '/dashboard/performance/goals/create': 'New Goal',
  '/dashboard/performance/pips/create': 'New Improvement Plan',
  '/dashboard/performance/reviews/create': 'New Performance Review',
  '/dashboard/users': 'Access Control',
};

const ACTION_SUFFIX: Record<string, string> = {
  create: 'New',
  new: 'New',
  edit: 'Edit',
};

const segmentsOf = (path: string) => path.split('#')[0].split('?')[0].split('/').filter(Boolean);

const humanize = (segment: string) => {
  const words = segment.replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** Ids are Mongo ObjectIds or other opaque tokens; words are lowercase with dashes. */
const looksLikeId = (segment: string) => /^[a-f0-9]{24}$/i.test(segment) || /\d/.test(segment);

const matches = (pattern: string[], actual: string[]) =>
  pattern.length === actual.length && pattern.every((seg, i) => seg === ':' || seg === actual[i]);

/**
 * The page title for a dashboard path: the most specific known route, plus a
 * suffix for what is left over ("Projects · New", "Team Management · Edit",
 * "Partners · Details").
 */
export function resolvePageTitle(pathname: string, sections: MenuSection[]): string {
  const known: Array<[string[], string]> = [];
  for (const section of sections) {
    for (const item of section.items) {
      known.push([segmentsOf(item.path), item.name]);
      for (const sub of item.subItems ?? []) {
        // Hash-only sub items (`/performance#scorecard`) share their parent's path.
        if (!sub.path.includes('#')) known.push([segmentsOf(sub.path), sub.name]);
      }
    }
  }
  for (const [path, title] of Object.entries(ROUTE_TITLES)) known.push([segmentsOf(path), title]);

  const actual = segmentsOf(pathname);

  for (let length = actual.length; length > 0; length--) {
    const prefix = actual.slice(0, length);
    const hit = known.find(([pattern]) => matches(pattern, prefix));
    if (!hit) continue;

    const base = hit[1];
    const rest = actual.slice(length);
    if (rest.length === 0) return base;

    const last = rest[rest.length - 1];
    if (ACTION_SUFFIX[last]) return `${base} · ${ACTION_SUFFIX[last]}`;
    if (rest.length === 1 && looksLikeId(last)) return `${base} · Details`;
    return `${base} · ${humanize(rest.filter(seg => !looksLikeId(seg)).pop() ?? 'Details')}`;
  }

  return 'Dashboard';
}

/**
 * The menu path that should show as active for a pathname: the longest menu
 * path that is a whole-segment prefix of it, so /dashboard/teams/create lights
 * up Team Management while /dashboard/teams/training lights up its own entry.
 */
export function resolveActiveMenuPath(pathname: string, menuPaths: string[]): string | null {
  const actual = segmentsOf(pathname);
  let best: string | null = null;
  let bestLength = -1;
  for (const path of menuPaths) {
    const pattern = segmentsOf(path);
    if (pattern.length > actual.length || pattern.length <= bestLength) continue;
    if (pattern.every((seg, i) => seg === actual[i])) {
      best = path;
      bestLength = pattern.length;
    }
  }
  return best;
}
