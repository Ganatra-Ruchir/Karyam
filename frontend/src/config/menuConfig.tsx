// frontend/src/config/menuConfig.tsx
import { useCallback, useEffect, useState } from 'react';
import { useHasPermission, useHasAnyPermission } from '@/components/PermissionGuard';
import { useAuth } from '@/contexts/AuthContext';
import { tasksAPI } from '@/lib/api/tasksAPI';
import { useSocketEvent } from '@/lib/socket';
import { APPROVAL_CENTER_PERMISSIONS, TEAM_ACTIVITY_PERMISSIONS } from '@/config/routePermissions';
import { MANAGER_DASHBOARD_PATH, MANAGER_DASHBOARD_PERMISSIONS, PERSONAL_DASHBOARD_PATH } from '@/config/dashboardRouting';

export interface MenuItem {
  path: string;
  name: string;
  icon: string;
  access?: boolean;
  /** Count shown against the item, e.g. reviews waiting on this person. */
  badge?: number;
  /** `action` demands attention; `waiting` is work sitting with someone else. */
  badgeTone?: 'action' | 'waiting';
  /** Read out after the count in the collapsed tooltip. */
  badgeLabel?: string;
  subItems?: SubMenuItem[];
}

export interface SubMenuItem {
  path: string;
  name: string;
  roles?: string[];
}

export interface MenuSection {
  title: string;
  items: MenuItem[];
}

/**
 * How many submissions are waiting on this person to review.
 *
 * Lives here rather than in the Feedback page because the point of it is to be
 * visible when you are *not* on that page: a review pending on you should follow
 * you around the app until you act on it, which is what the requirement asks
 * for. The Feedback page fetches the queue itself — it needs the tasks, not a
 * count.
 *
 * Refreshed on the socket events that change the queue, with a slow poll behind
 * them so a dropped connection cannot leave a stale badge sitting there.
 */
const useReviewCount = (
  enabled: boolean,
  fetcher: () => Promise<unknown[]>,
): number => {
  const [count, setCount] = useState(0);

  const refresh = useCallback(async () => {
    if (!enabled) {
      setCount(0);
      return;
    }
    try {
      const tasks = await fetcher();
      setCount(Array.isArray(tasks) ? tasks.length : 0);
    } catch {
      // Leave the last known count rather than flashing to zero: a failed poll
      // is not evidence that the queue emptied.
    }
    // `fetcher` is a module-level function, stable by construction.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  useEffect(() => {
    refresh();
    const interval = setInterval(refresh, 120_000);
    return () => clearInterval(interval);
  }, [refresh]);

  // Work entering review, and a decision closing it, both change the count.
  useSocketEvent<{ status?: string }>('task:status:updated', () => { refresh(); }, [refresh]);
  useSocketEvent<unknown>('task:feedback:added', () => { refresh(); }, [refresh]);

  return count;
};

/** Only what this person must decide on — see awaitingMyReview. */
const fetchMyReviewQueue = () => tasksAPI.awaitingMyReview({ mine: true });

/** This person's own work sitting in review, waiting on somebody else. */
const fetchMyWorkAwaitingDecision = () => tasksAPI.myWorkAwaitingDecision();

export const useMenuSections = (): MenuSection[] => {
  const canViewTeamMembers = useHasPermission('view_team_members');
  const canViewProjects = useHasPermission('view_projects');
  const canViewAllocations = useHasPermission('view_allocations');
  const canViewReports = useHasPermission('view_reports');
  const canManageRoles = useHasPermission('manage_roles');
  const canViewUsers = useHasPermission('view_users');
  const canApproveSignups = useHasPermission('approve_signups');
  const canViewUserActivities = useHasPermission('view_user_activities');
  const canManagePolicies = useHasAnyPermission(['create_policy', 'update_policy', 'publish_policy']);
  const canAccessHQSentra = useHasPermission('access_hq_sentra');
  // Any approver reaches the Approval Center — the same list the route and
  // GET /approvals/all accept; each tab then acts on its own permission.
  const canUseApprovalCenter = useHasAnyPermission(APPROVAL_CENTER_PERMISSIONS);
  const canViewTeamActivity = useHasAnyPermission(TEAM_ACTIVITY_PERMISSIONS);
  const canViewAttendance = useHasPermission('view_attendance');
  const isManagerDashboard = useHasAnyPermission([...MANAGER_DASHBOARD_PERMISSIONS]);
  const canViewServiceAgreements = useHasPermission('view_service_agreements');
  const canViewSalaries = useHasPermission('view_salaries');
  const canManageAttendance = useHasPermission('approve_attendance');
  const canApproveCompOff = useHasAnyPermission(['approve_comp_off', 'approve_leave']);
  const canManageLeaveRules = useHasPermission('update_leave_policy');
  const canViewAppointmentLetters = useHasAnyPermission(['view_appointment_letters', 'create_appointment_letter']);
  const canViewCompliance = useHasAnyPermission([
    'manage_data_retention', 'view_compliance', 'view_audit_trail', 'generate_compliance_reports',
  ]);
  // Probation, promotions, transfers and separations share one hub.
  const canViewLifecycle = useHasAnyPermission([
    'view_probation', 'manage_probation', 'view_promotions', 'create_promotion', 'approve_promotion',
    'view_transfers', 'create_transfer', 'approve_transfer', 'view_separations', 'process_separation',
    'view_exit_interviews', 'conduct_exit_interview',
  ]);
  const canViewChampion = useHasAnyPermission(['view_champion', 'manage_champion']);
  const canViewOrgSetup = useHasAnyPermission([
    'view_departments', 'view_locations', 'view_geofences', 'manage_geofences', 'update_settings',
    // The structure tab is the section's main purpose, so holding only its
    // permission has to be enough to reach the page.
    'view_centers', 'manage_centers'
  ]);
  const canRunPayroll = useHasAnyPermission(['process_payroll', 'approve_payroll']);
  const canViewSettlements = useHasAnyPermission(['view_settlements', 'approve_settlement', 'process_settlement']);
  const canUseExpenses = useHasAnyPermission(['view_expenses', 'create_expense', 'approve_expense', 'process_expense', 'view_project_finance']);
  const canViewFinancialReleases = useHasAnyPermission([
    'view_financial_document_releases',
    'request_financial_document_release',
    'approve_financial_release_manager',
    'approve_financial_release_admin',
    'approve_financial_release_finance',
  ]);
  const { user: authUser } = useAuth();
  // Same permission the /dashboard router and the page's own PermissionGuard use,
  // so the link never shows to someone the page would bounce.
  const canAccessAdminDashboard = useHasPermission('access_admin_dashboard');
  const isRoot = authUser?.role === 'root';
  const pendingReviewCount = useReviewCount(!!authUser, fetchMyReviewQueue);
  // The other half of the pending-review alert: work this person has submitted
  // and is waiting on a decision for. It rides Tasks rather than Feedback,
  // because Feedback's count is what they must act on and mixing the two into
  // one number would say neither.
  const awaitingDecisionCount = useReviewCount(!!authUser, fetchMyWorkAwaitingDecision);

  // Section indices — kept as named constants so reordering is unambiguous.
  const MAIN = 0;
  const COMMUNICATION = 1;
  const SALES = 2;
  const HR = 3;
  const PROJECTS = 4;
  const PERFORMANCE = 5;
  const ANALYTICS = 6;
  const MONITORING = 7;
  const SYSTEM = 8;
  const EXTRAS = 9;

  const sections: MenuSection[] = [
    {
      title: "Main",
      items: [
        // Root and Admin get the Admin Dashboard and nothing beside it: two
        // dashboards were two entry points to overlapping information rather
        // than a choice worth offering. Their own scorecard moves onto the Admin
        // Dashboard along with this, so nothing is lost by dropping the entry.
        // "My Dashboard" points at the page this person actually lands on, so
        // the link lights up and is not a redirect away from it.
        ...(canAccessAdminDashboard || isRoot
          ? [{ path: "/dashboard/admin", name: "Admin Dashboard", icon: "shield" }]
          : [{
              path: isManagerDashboard ? MANAGER_DASHBOARD_PATH : PERSONAL_DASHBOARD_PATH,
              name: "My Dashboard",
              icon: "chart-pie",
            }]),
        { path: "/dashboard/my-activity", name: "My Activity", icon: "clipboard-list" }
      ]
    },
    { title: "Communication", items: [] },
    { title: "Sales & Relations", items: [] },
    { title: "Human Resources", items: [] },
    { title: "Project Management", items: [] },
    { title: "Performance", items: [] },
    { title: "Analytics", items: [] },
    { title: "Monitoring", items: [] },
    {
      title: "System",
      items: [
        { path: "/dashboard/settings", name: "Settings", icon: "cog" }
      ]
    },
    // Set up once and rarely returned to. Kept out of Human Resources, which is
    // day-to-day work, and ordered last within itself.
    { title: "Extras", items: [] }
  ];

  // Communication
  // Messaging is peer-to-peer: every team member reads and writes, and the
  // server authorises per conversation rather than by role. The link is
  // unconditional — gating it on `view_messages` is what hid the page from
  // everyone who had not been granted that.
  sections[COMMUNICATION].items.push({ path: '/dashboard/messages', name: 'Messages', icon: 'mail' });

  // Planner and Meetings are unconditional: both pages are useful to every user
  // (their own schedule, the meetings they are invited to) and both scope reads
  // server-side. Gating the links on the admin permissions would hide an
  // teamMember's own calendar from them.
  sections[MAIN].items.push({ path: '/dashboard/planner', name: 'Calendar & Planner', icon: 'calendar' });
  sections[MAIN].items.push({ path: '/dashboard/meetings', name: 'Meetings', icon: 'calendar' });

  // Sales & Relations
  // Partners and Contacts are shared reference data: every team member reads
  // them, only Root changes them. Both links are therefore unconditional.
  sections[SALES].items.push({ path: "/dashboard/partners", name: "Partners", icon: "users" });
  sections[SALES].items.push({ path: "/dashboard/contacts", name: "Contacts", icon: "users" });

  // Human Resources
  // Team Management and Teams were two entries onto one subject — the directory
  // of people, and the groups those people sit in — so Teams is now a tab of
  // Team Management rather than a page of its own.
  //
  // Exactly one of these appears per person. Team Management needs
  // `view_team_members`; the Teams page never did, because the team you are in
  // is yours to look at. So anyone without that permission still gets Teams on
  // its own route, and nobody is shown two doors into the same module.
  if (canViewTeamMembers) {
    sections[HR].items.push({ path: "/dashboard/teams", name: "Team Management", icon: "users" });
  } else {
    sections[HR].items.push({ path: "/dashboard/teams/groups", name: "Teams", icon: "user-group" });
  }
  // Named as the page names itself: it holds every approval queue, not only
  // attendance.
  if (canUseApprovalCenter) sections[HR].items.push({ path: '/dashboard/teams/approvals', name: 'Approvals', icon: 'user-check' });
  if (canViewAttendance) sections[HR].items.push({ path: "/dashboard/teams/attendance", name: "Attendance", icon: "calendar" });
  // Everyone enrols themselves and keeps their certificates here.
  sections[HR].items.push({ path: "/dashboard/teams/training", name: "Training & Development", icon: "clipboard-list" });
  if (canViewTeamMembers) sections[HR].items.push({ path: "/dashboard/teams/leaves", name: "Absence Management", icon: "calendar" });
  if (canViewTeamMembers) sections[HR].items.push({ path: "/dashboard/teams/leave-policy", name: "Absence Policies", icon: "clipboard-list" });
  // Same rule as Partners and Contacts: everyone reads the holiday calendar.
  sections[HR].items.push({ path: "/dashboard/teams/holidays", name: "Holiday Calendar", icon: "calendar" });
  // Everyone's own time requests; each page shows only the caller's records.
  sections[HR].items.push({
    path: "/dashboard/self-service",
    name: "My Time Requests",
    icon: "clipboard-list",
    subItems: [
      { path: "/dashboard/self-service/regularization", name: "Attendance Regularization" },
      { path: "/dashboard/self-service/wfh", name: "Work From Home" },
      { path: "/dashboard/self-service/overtime", name: "My Overtime" },
      { path: "/dashboard/self-service/comp-off", name: "Comp-Off" },
      { path: "/dashboard/self-service/leave-donation", name: "Leave Donation" },
    ],
  });
  // Queues for the people who decide them. A manager also decides their own
  // reports without these permissions; their queues are reached from My Activity.
  const timeApprovals: SubMenuItem[] = [
    ...(canManageAttendance ? [
      { path: "/dashboard/teams/attendance-review", name: "Attendance Review" },
      { path: "/dashboard/teams/wfh", name: "Work From Home Requests" },
    ] : []),
    ...(canApproveCompOff ? [{ path: "/dashboard/teams/comp-off", name: "Comp-Off Approvals" }] : []),
    ...(canManageLeaveRules ? [{ path: "/dashboard/teams/leave-rules", name: "Leave Rules" }] : []),
  ];
  if (timeApprovals.length > 0) {
    sections[HR].items.push({ path: "/dashboard/teams/time-approvals", name: "Time & Leave Admin", icon: "user-check", subItems: timeApprovals });
  }
  if (canManagePolicies) sections[HR].items.push({ path: "/dashboard/policies/management", name: "Policy Management", icon: "file-text" });
  sections[HR].items.push({ path: "/dashboard/policies", name: "My Policies", icon: "file-check" });
  if (canViewAppointmentLetters) sections[HR].items.push({ path: "/dashboard/appointment-letters", name: "Appointment Letters", icon: "file-text" });
  if (canViewLifecycle) sections[HR].items.push({ path: "/dashboard/teams/lifecycle", name: "Lifecycle", icon: "user-check" });
  if (canViewCompliance) sections[HR].items.push({ path: "/dashboard/teams/compliance", name: "HR Compliance", icon: "shield" });
  if (canViewFinancialReleases) sections[HR].items.push({ path: "/dashboard/teams/financial-releases", name: "Document Releases", icon: "file-check" });
  if (canViewServiceAgreements || isRoot) sections[HR].items.push({ path: "/dashboard/service-agreements", name: "Service Agreements", icon: "file-text" });
  if (canViewSalaries) sections[HR].items.push({ path: "/dashboard/contracts", name: "Contracts", icon: "file-text" });
  if (canRunPayroll) sections[HR].items.push({ path: "/dashboard/teams/payroll", name: "Payroll", icon: "file-text" });
  if (canViewSettlements) sections[HR].items.push({ path: "/dashboard/teams/settlements", name: "Full & Final Settlements", icon: "file-check" });
  if (canUseExpenses) sections[HR].items.push({ path: "/dashboard/teams/expenses", name: "Expenses", icon: "file-text" });

  // Project Management
  if (canViewProjects) sections[PROJECTS].items.push({ path: "/dashboard/projects", name: "Projects", icon: "project" });
  // The page itself is open (anyone can see their own workload, and the
  // overload alert links there); the link shows to those who manage allocations.
  if (canViewAllocations) sections[PROJECTS].items.push({ path: "/dashboard/allocations", name: "Resource Allocation", icon: "users" });
  sections[PROJECTS].items.push({
    path: "/dashboard/tasks",
    name: "Tasks",
    icon: "clipboard-list",
    ...(awaitingDecisionCount > 0
      ? {
          badge: awaitingDecisionCount,
          badgeTone: 'waiting' as const,
          badgeLabel: 'awaiting a decision',
        }
      : {}),
  });

  // Performance
  // The review count rides on Feedback because that is where the queue is. It
  // stays visible on every page until the reviews are actioned.
  sections[PERFORMANCE].items.push({
    path: "/dashboard/feedback",
    name: "Feedback",
    icon: "message-square",
    ...(pendingReviewCount > 0
      ? { badge: pendingReviewCount, badgeTone: 'action' as const, badgeLabel: 'waiting' }
      : {}),
  });
  // Everyone has a Performance page: their own reviews, goals, plans and
  // scorecard. The server widens what it returns by permission.
  sections[PERFORMANCE].items.push({
    path: "/dashboard/performance",
    name: "Performance",
    icon: "chart-bar",
    subItems: [
      { path: "/dashboard/performance#scorecard", name: "Scorecard" },
    ]
  });
  if (canViewChampion || isRoot) {
    sections[PERFORMANCE].items.push({ path: "/dashboard/performance/champion", name: "Champion of Month", icon: "award" });
  }

  // Analytics
  if (canViewReports) {
    sections[ANALYTICS].items.push({ path: "/dashboard/reports", name: "Analytics Dashboard", icon: "chart-bar" });
  }
  // Organisation Analytics has no sidebar entry of its own. It is reached from
  // the Analytics Dashboard, which carries a link to it behind the same
  // `view_analytics` check — two routes to one report read as two reports.

  // Monitoring (admin observability)
  if (canViewUserActivities) sections[MONITORING].items.push({ path: "/dashboard/user-activities", name: "User Activities", icon: "activity" });
  if (canAccessHQSentra) sections[MONITORING].items.push({ path: "/dashboard/hq-sentra", name: "HQ-Sentra", icon: "monitor" });
  // Personal-info update, reimbursement and certificate requests from the team.
  if (canViewTeamActivity) sections[MONITORING].items.push({ path: "/dashboard/team-activity", name: "Team Activity", icon: "activity" });

  // Extras — configured once, then rarely revisited. Organization Setup first,
  // Onboarding last, which is the order asked for.
  if (canViewOrgSetup || canViewTeamMembers) sections[EXTRAS].items.push({ path: "/dashboard/organization", name: "Organization Setup", icon: "warehouse" });
  // Everyone can reach Onboarding — a joiner needs their own checklist, and the
  // page shows only what the caller is entitled to see.
  sections[EXTRAS].items.push({ path: "/dashboard/onboarding", name: "Onboarding", icon: "clipboard-list" });

  // System — merged Access Control entry covers Users + Roles & Permissions in one tabbed page.
  if (canViewUsers || canManageRoles || canApproveSignups || isRoot) {
    sections[SYSTEM].items.push({ path: "/dashboard/users", name: "Access Control", icon: "user-group" });
  }

  return sections.filter(section => section.items.length > 0);
};
