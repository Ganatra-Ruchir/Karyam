/**
 * What each dashboard route requires, in one place.
 *
 * Hiding a link is not access control. Most pages under /dashboard had no check
 * of their own — they were kept out of sight by `menuConfig` and nothing else,
 * so anyone who typed the URL, followed a stale bookmark or used browser
 * history reached a page outside their function. Some of those pages then made
 * API calls that failed, which reads as a broken product; a few (salary, most
 * plainly) called endpoints that answered.
 *
 * The guard runs once in `app/dashboard/layout.tsx`, so a new page is covered
 * by adding a line here rather than by remembering to wrap it.
 *
 * ## Where these rules come from
 *
 * Two sources, and nothing else. Every rule below mirrors a decision that has
 * already been made somewhere:
 *
 *  1. **menuConfig** — when the menu decides who sees a link, the page enforces
 *     the same permission. Those decisions carry their own reasoning there,
 *     including the pages deliberately open to everybody (Messages, Planner,
 *     Meetings, Partners, Contacts, Onboarding, the Holiday Calendar, Teams,
 *     My Policies), which stay open here.
 *
 *  2. **The backend route** — when the server guards a resource, its page
 *     carries the same requirement, so a person is refused at the door rather
 *     than by a form that was never going to submit. Partner and contact
 *     writes, for instance, are `requireRoot` server-side.
 *
 * Where neither source has decided, the route is left open. A stricter rule
 * invented here would be a guess, and a guess that is wrong locks somebody out
 * of work they do today — a worse failure than the one being fixed. Those
 * routes are marked below so the gap is visible rather than silent.
 *
 * Root passes everything, as it does throughout this codebase.
 */

/** Everyone signed in may open it. */
type Open = 'open';
/** Root only — matching a server-side `requireRoot`. */
type RootOnly = 'root';

/** Any one of these admits to the Approval Center (GET /approvals/all). */
export const APPROVAL_CENTER_PERMISSIONS = [
  'approve_leave', 'approve_attendance', 'approve_overtime',
  'process_separation', 'view_separations', 'manage_probation', 'view_probation',
  'approve_reimbursement', 'approve_reimbursement_admin', 'approve_reimbursement_finance', 'process_reimbursement',
  'process_leave_encashment', 'approve_settlement', 'process_settlement', 'view_settlements',
  'approve_financial_release_manager', 'approve_financial_release_admin', 'approve_financial_release_finance',
  'send_financial_documents', 'approve_payroll', 'process_payroll',
  'approve_expense', 'process_expense',
];

/** Team Activity's queues: personal-info updates, reimbursements, certificates. */
export const TEAM_ACTIVITY_PERMISSIONS = [
  'approve_personal_info_update',
  'approve_reimbursement', 'approve_reimbursement_admin', 'approve_reimbursement_finance',
  'process_reimbursement', 'view_reimbursements',
  'approve_certificate', 'generate_certificate', 'view_certificates',
];

export interface RouteRule {
  /** Path to match. `:` stands for a dynamic segment. */
  path: string;
  /** Any one of these permissions admits. */
  access: Open | RootOnly | string[];
  /** Named in the refusal, e.g. "view salaries". */
  what: string;
}

/**
 * Longest match wins (literal segments over `:` at equal length), so a rule
 * may open or narrow a path inside a rule above it — `/dashboard/teams` is
 * gated while `/dashboard/teams/groups` is not. Order in this array is for
 * reading; it does not affect matching.
 */
export const ROUTE_RULES: RouteRule[] = [
  // ── Main ────────────────────────────────────────────────────────────────
  { path: '/dashboard/admin', access: ['access_admin_dashboard'], what: 'the admin dashboard' },

  // ── Human Resources ─────────────────────────────────────────────────────
  { path: '/dashboard/teams', access: ['view_team_members'], what: 'team management' },
  // Open by menuConfig's decision: the group you belong to, and the holiday
  // calendar, are everybody's. Teams is also mounted as a tab of Team
  // Management, but that page needs `view_team_members` — so this route stays
  // as the way in for everyone who does not hold it. Reads are scoped
  // server-side to the teams you manage or belong to either way.
  { path: '/dashboard/teams/groups', access: 'open', what: 'teams' },
  { path: '/dashboard/teams/holidays', access: 'open', what: 'the holiday calendar' },
  // These screens add and edit team members (POST/PUT /team-members), not
  // groups, so they need the team-member permissions the server checks.
  { path: '/dashboard/teams/create', access: ['create_team_member'], what: 'adding a team member' },
  { path: '/dashboard/teams/:/edit', access: ['update_team_member'], what: 'editing a team member' },
  {
    path: '/dashboard/teams/lifecycle',
    access: [
      'view_probation', 'manage_probation', 'view_promotions', 'create_promotion', 'approve_promotion',
      'view_transfers', 'create_transfer', 'approve_transfer', 'view_separations', 'process_separation',
      'view_exit_interviews', 'conduct_exit_interview',
    ],
    what: 'probation, promotions, transfers and separations',
  },
  {
    path: '/dashboard/teams/compliance',
    access: ['manage_data_retention', 'view_compliance', 'view_audit_trail', 'generate_compliance_reports'],
    what: 'HR compliance',
  },
  // The Approval Center lists every queue; the server admits any of these to
  // GET /approvals/all, and each tab acts with its own permission.
  { path: '/dashboard/teams/approvals', access: APPROVAL_CENTER_PERMISSIONS, what: 'the approval center' },
  { path: '/dashboard/teams/attendance', access: ['view_attendance'], what: 'attendance records' },
  { path: '/dashboard/teams/leaves', access: ['view_team_members', 'view_leaves'], what: 'absence management' },
  { path: '/dashboard/teams/leaves-management', access: ['view_leaves', 'approve_leave'], what: 'the absence queue' },
  { path: '/dashboard/teams/leave-policy', access: ['view_team_members', 'view_leave_policies'], what: 'absence policies' },
  { path: '/dashboard/teams/leave-policy/create', access: ['create_leave_policy'], what: 'creating an absence policy' },
  { path: '/dashboard/teams/leave-policy/:/edit', access: ['update_leave_policy'], what: 'editing an absence policy' },
  { path: '/dashboard/teams/training', access: 'open', what: 'training and development' },
  // Approvers reach it too: the server scopes the list to the reports they decide for.
  { path: '/dashboard/teams/overtime', access: ['view_overtime', 'approve_overtime', 'approve_attendance'], what: 'overtime' },
  // Approval queues and rules for time and leave. Each list is scoped server-side.
  { path: '/dashboard/teams/attendance-review', access: ['approve_attendance'], what: 'attendance review' },
  { path: '/dashboard/teams/wfh', access: ['approve_attendance'], what: 'work-from-home requests' },
  { path: '/dashboard/teams/comp-off', access: ['approve_comp_off', 'approve_leave'], what: 'comp-off approvals' },
  { path: '/dashboard/teams/leave-rules', access: ['update_leave_policy'], what: 'leave rules' },
  { path: '/dashboard/teams/shifts', access: ['view_shifts'], what: 'shifts' },
  // The one page where the absence of a guard was exposing data rather than
  // just showing a broken screen: GET /api/salaries answered any signed-in
  // caller. The route now requires this too.
  { path: '/dashboard/teams/salary', access: ['view_salaries'], what: 'salaries' },
  { path: '/dashboard/teams/payroll', access: ['process_payroll', 'approve_payroll'], what: 'payroll' },
  { path: '/dashboard/teams/settlements', access: ['view_settlements', 'approve_settlement', 'process_settlement'], what: 'full and final settlements' },
  { path: '/dashboard/teams/expenses', access: ['view_expenses', 'create_expense', 'approve_expense', 'process_expense', 'view_project_finance'], what: 'expenses' },
  {
    path: '/dashboard/teams/financial-releases',
    access: [
      'view_financial_document_releases',
      'request_financial_document_release',
      'approve_financial_release_manager',
      'approve_financial_release_admin',
      'approve_financial_release_finance',
      'send_financial_documents',
    ],
    what: 'document releases',
  },
  // Wider than menuConfig's link test on purpose: the page has tabs of its own
  // for settings and activity logs, and somebody holding only one of those
  // permissions has a reason to be here.
  {
    path: '/dashboard/organization',
    access: [
      'view_departments', 'view_locations', 'view_geofences', 'manage_geofences',
      'update_settings', 'view_centers', 'manage_centers', 'view_team_members',
      'view_settings', 'view_admin_settings', 'view_activity_logs',
    ],
    what: 'organization setup',
  },
  { path: '/dashboard/geofences', access: ['view_geofences'], what: 'geofences' },
  { path: '/dashboard/geofences/create', access: ['manage_geofences'], what: 'creating a geofence' },
  { path: '/dashboard/geofences/:/edit', access: ['manage_geofences'], what: 'editing a geofence' },
  { path: '/dashboard/policies/management', access: ['create_policy', 'update_policy', 'publish_policy'], what: 'policy management' },
  // Appointment letters are generated and issued here; service agreements have
  // their own screen at /dashboard/service-agreements.
  {
    path: '/dashboard/appointment-letters',
    access: ['view_appointment_letters', 'create_appointment_letter'],
    what: 'appointment letters',
  },
  { path: '/dashboard/appointment-letters/create', access: ['create_appointment_letter'], what: 'creating an appointment letter' },
  { path: '/dashboard/appointment-letters/:/edit', access: ['create_appointment_letter'], what: 'editing an appointment letter' },
  // The list stays open: a team member sees their own agreement there.
  { path: '/dashboard/service-agreements/create', access: ['manage_service_agreements'], what: 'creating a service agreement' },
  { path: '/dashboard/service-agreements/:/edit', access: ['manage_service_agreements'], what: 'editing a service agreement' },
  { path: '/dashboard/contracts', access: ['view_salaries'], what: 'contracts' },

  // ── Self-service time requests: everyone's own ──────────────────────────
  { path: '/dashboard/self-service/regularization', access: 'open', what: 'attendance regularization' },
  { path: '/dashboard/self-service/wfh', access: 'open', what: 'work from home' },
  { path: '/dashboard/self-service/overtime', access: 'open', what: 'your overtime' },
  { path: '/dashboard/self-service/comp-off', access: 'open', what: 'comp-off' },
  { path: '/dashboard/self-service/leave-donation', access: 'open', what: 'leave donation' },

  // ── Projects ────────────────────────────────────────────────────────────
  { path: '/dashboard/projects', access: ['view_projects'], what: 'projects' },
  // Personal, despite sitting under /dashboard/projects.
  { path: '/dashboard/projects/my-tasks', access: 'open', what: 'your tasks' },
  // A project's own page: the server lets its manager and members read it
  // without view_projects, so a link to a project you work on has to open.
  { path: '/dashboard/projects/:', access: 'open', what: 'this project' },
  { path: '/dashboard/projects/tasks', access: ['view_projects'], what: 'project tasks' },
  // Backed by /reports/*, which the server guards with view_reports.
  { path: '/dashboard/projects/reports', access: ['view_reports'], what: 'project reports' },
  { path: '/dashboard/projects/create', access: ['create_project'], what: 'creating a project' },
  { path: '/dashboard/projects/:/edit', access: ['update_project'], what: 'editing a project' },

  // ── Tasks ───────────────────────────────────────────────────────────────
  // Creating a task means assigning it to somebody else; the server refuses
  // it without assign_tasks. Editing stays open: the server decides per task
  // (assigner, assignee with update_task, or update_any_task).
  { path: '/dashboard/tasks/create', access: ['assign_tasks'], what: 'creating a task' },

  // ── Performance ─────────────────────────────────────────────────────────
  // menuConfig shows Performance to view_team_members; the create screens under
  // it are reached from there and inherit that.
  // Open: everyone reads and acknowledges their own reviews, goals and plans
  // here; the API scopes the rest by permission and reporting line.
  { path: '/dashboard/performance', access: 'open', what: 'performance' },
  { path: '/dashboard/performance/reviews/create', access: ['create_performance'], what: 'creating a review' },
  { path: '/dashboard/performance/champion', access: ['view_champion', 'manage_champion'], what: 'champion of the month' },
  { path: '/dashboard/performance/goals/create', access: ['create_goals'], what: 'creating a goal' },
  { path: '/dashboard/performance/pips/create', access: ['create_performance'], what: 'creating an improvement plan' },

  // ── Analytics ───────────────────────────────────────────────────────────
  { path: '/dashboard/reports', access: ['view_reports'], what: 'the analytics dashboard' },
  { path: '/dashboard/analytics/comprehensive', access: ['view_analytics'], what: 'organisation analytics' },

  // ── Monitoring ──────────────────────────────────────────────────────────
  { path: '/dashboard/user-activities', access: ['view_user_activities'], what: 'user activities' },
  { path: '/dashboard/hq-sentra', access: ['access_hq_sentra'], what: 'HQ-Sentra' },
  // Its three queues are personal-info updates, reimbursements and
  // certificates; each list is scoped server-side by these permissions.
  { path: '/dashboard/team-activity', access: TEAM_ACTIVITY_PERMISSIONS, what: 'team activity' },
  // The whole biometric router is behind this permission server-side.
  { path: '/dashboard/biometric', access: ['manage_biometric_devices'], what: 'biometric devices' },

  // ── System ──────────────────────────────────────────────────────────────
  // `approve_signups` is here although menuConfig does not show the link for it:
  // the page opens on whichever tab the caller can use, and an approver with
  // nothing else can still work the queue.
  { path: '/dashboard/users', access: ['view_users', 'manage_roles', 'approve_signups'], what: 'access control' },
  { path: '/dashboard/users/create', access: ['create_user'], what: 'creating a user' },
  { path: '/dashboard/users/:/edit', access: ['update_user'], what: 'editing a user' },
  // GET /rbac/roles/:id is manage_roles server-side.
  { path: '/dashboard/roles/:', access: ['manage_roles'], what: 'role details' },

  // ── Reference data: read by everyone, written by root ────────────────────
  { path: '/dashboard/partners/create', access: 'root', what: 'creating a partner' },
  { path: '/dashboard/partners/:/edit', access: 'root', what: 'editing a partner' },
  // Anyone may propose a contact, and a proposer may edit their own until it is
  // approved; the server decides per record (update_contact edits any).
  { path: '/dashboard/contacts/create', access: 'open', what: 'proposing a contact' },
  { path: '/dashboard/contacts/:/edit', access: 'open', what: 'editing a contact' },
];

/**
 * Routes left open on purpose, listed so the silence is deliberate:
 *
 * - Personal or self-service: /dashboard/me, /my-activity, /profile, /settings,
 *   /self-service, /team-member, /tasks, /policies (and its acknowledgement
 *   screen), /projects/my-tasks, a project's own page, /allocations (own
 *   workload; the full views are gated on view_allocations inside the page
 *   and on the server).
 * - Open by menuConfig's stated reasoning: /messages, /planner, /meetings,
 *   /partners, /contacts, /onboarding, /feedback, /teams/groups,
 *   /teams/holidays.
 * - Redirects that gate at their destination: /roles, /admin (the legacy one).
 * - Decided per record on the server: /tasks/[id]/edit; /performance and its
 *   feedback screens (everyone has their own reviews, goals, plans and
 *   scorecard; the API widens by permission and reporting line); and
 *   /teams/training (everyone sees the catalogue, enrols themselves and
 *   downloads their own certificates; admin actions check their permissions).
 */

const segmentsOf = (path: string): string[] => path.split('/').filter(Boolean);

const matches = (rule: string[], actual: string[]): boolean =>
  rule.length <= actual.length
  && rule.every((seg, i) => seg === ':' || seg === actual[i]);

/**
 * The rule governing a path: the most specific one that matches, if any.
 * Longer wins; at equal length, more literal segments win, so
 * `/projects/create` beats `/projects/:` whatever the array order.
 */
export const ruleFor = (pathname: string): RouteRule | undefined => {
  const actual = segmentsOf(pathname);
  let best: RouteRule | undefined;
  let bestScore = -1;

  for (const rule of ROUTE_RULES) {
    const ruleSegments = segmentsOf(rule.path);
    if (!matches(ruleSegments, actual)) continue;
    const literals = ruleSegments.filter(seg => seg !== ':').length;
    const score = ruleSegments.length * 100 + literals;
    if (score > bestScore) {
      best = rule;
      bestScore = score;
    }
  }

  return best;
};
