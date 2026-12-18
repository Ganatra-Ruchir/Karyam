"use client";

import { AdminStats } from "@/components/admin/AdminStats";
import AdminOverview from "@/components/Dashboard/AdminOverview";
import TeamLiveStatus from "@/components/Dashboard/TeamLiveStatus";
import PendingApprovals from "@/components/Dashboard/PendingApprovals";
import MyPerformanceOverview from "@/components/Dashboard/MyPerformanceOverview";
import MarkAttendance from "@/components/MarkAttendance";
import { PermissionGuard } from "@/components/PermissionGuard";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { ShieldCheck } from "lucide-react";

/**
 * The Admin Dashboard.
 *
 * What belongs here is the answer to "what is the state of the organisation
 * this morning, and what is waiting on me" — figures, today's attendance,
 * queues, and the way through to the pages where the work is done. What does
 * not belong here is the work itself.
 *
 * That is a change. This page used to carry User Management and Role Management
 * tabs, which were second copies of Access Control (`/dashboard/users`) built
 * from separate components. The copies had fallen behind the real thing: no
 * signup approvals, no role templates, no bulk assignment, no per-user session
 * list. An administrator who did their work from here got a quietly worse
 * product than one who used the menu, and every future change to access control
 * had two places to land. `/dashboard/roles` was already redirected into Access
 * Control for the same reason; these tabs were the last of that duplication.
 * The quick links below replace them.
 *
 * Personal work is deliberately thin here: the attendance clock stays, because
 * this page is where an administrator lands each morning and clocking in is a
 * daily, time-of-day-sensitive action. The personal scorecard has gone — it is
 * the same component, showing the same numbers, as the one on My Dashboard,
 * which is in the menu for everybody.
 */
export default function AdminPage() {
  // Gated on the permission /dashboard redirects with, not on a role label.
  // `RoleGuard minimumRole={ADMIN}` used to guard this page, which would bounce
  // an HR Manager — they hold access_admin_dashboard but their role is 'custom'.
  return (
    <PermissionGuard permission="access_admin_dashboard">
      <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="Admin Control Panel"
            description="The state of the organisation today, and what is waiting for a decision."
            icon={ShieldCheck}
          />

          <AdminStats />

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <MarkAttendance />
            <PendingApprovals />
          </div>

          {/* An administrator's own scorecard. Root and Admin no longer carry a
              separate My Dashboard entry, and this was the only place it
              appeared — without it here they would have no route to their own
              performance figures at all. */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <MyPerformanceOverview />
            <AdminOverview />
          </div>

          <TeamLiveStatus />
        </div>
      </PageShell>
    </PermissionGuard>
  );
}

