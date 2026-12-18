"use client";

import { useEffect, useState } from "react";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LazyTab } from "@/components/ui/lazy-tab";
import { useHasPermission, useHasAnyPermission } from "@/components/PermissionGuard";
import { usePermissions } from "@/contexts/PermissionContext";
import OrgOverview from "@/components/organization/OrgOverview";
import OrgAnalytics from "@/components/organization/OrgAnalytics";
import OrgChart from "@/components/organization/OrgChart";
import DepartmentsManager from "@/components/organization/DepartmentsManager";
import ProjectCenters from "@/components/organization/ProjectCenters";
import LocationsManager from "@/components/organization/LocationsManager";
import GeoFencesPage from "@/app/dashboard/geofences/page";
import { SystemSettings } from "@/components/admin/SystemSettings";
import { ActivityLogs } from "@/components/admin/ActivityLogs";

const TAB_KEYS = [
  "structure",
  "overview",
  "analytics",
  "departments",
  "locations",
  "geofencing",
  "chart",
  "security",
  "logs",
] as const;

type TabKey = (typeof TAB_KEYS)[number];

export default function OrganizationPage() {
  const { loading: permissionsLoading } = usePermissions();
  const canViewTeamMembers = useHasPermission("view_team_members");
  const canViewDepartments = useHasPermission("view_departments");
  const canManageCenters = useHasPermission("manage_centers");
  const canViewCenters = useHasAnyPermission(["view_centers", "manage_centers"]);
  const canViewLocations = useHasPermission("view_locations");
  const canViewGeofences = useHasAnyPermission(["view_geofences", "manage_geofences"]);
  const canViewSettings = useHasAnyPermission(["view_settings", "view_admin_settings"]);
  // The listing endpoint accepts either name for the same read.
  const canViewActivityLogs = useHasAnyPermission(["view_activity_logs", "view_activities"]);

  // Structure opens first for anyone who can see it: it is what the section is
  // for, and it was the thing Organization Setup had no concept of at all.
  const defaultTab: TabKey = canViewCenters
    ? "structure"
    : canViewTeamMembers
    ? "overview"
    : canViewDepartments
    ? "departments"
    : canViewLocations
    ? "locations"
    : canViewGeofences
    ? "geofencing"
    : "overview";


  // `?tab=logs` and the like, so another page can link to a specific tab —
  // the Admin Dashboard's System Alerts tile points at the Activity Logs.
  const requestedTab = ((): TabKey | null => {
    if (typeof window === 'undefined') return null;
    const value = new URLSearchParams(window.location.search).get('tab');
    return value && (TAB_KEYS as readonly string[]).includes(value) ? (value as TabKey) : null;
  })();

  const [tab, setTab] = useState<TabKey>(requestedTab ?? defaultTab);
  // A tab asked for in the URL is already the right one; only a tab we picked
  // ourselves needs revisiting once permissions arrive.
  const [tabInitialised, setTabInitialised] = useState(requestedTab !== null);

  // Permissions resolve asynchronously, so the first computed default can be the
  // fallback rather than the real one. Adopt the default once, then leave the
  // user's choice alone.
  useEffect(() => {
    if (!tabInitialised && !permissionsLoading) {
      setTab(defaultTab);
      setTabInitialised(true);
    }
  }, [defaultTab, tabInitialised, permissionsLoading]);

  const restricted = (what: string) => (
    <Card>
      <CardHeader>
        <CardTitle>Access restricted</CardTitle>
        <CardDescription>You don&apos;t have permission to view {what}.</CardDescription>
      </CardHeader>
    </Card>
  );

  return (
    <div className="container mx-auto py-6 space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Organization Setup</h1>
        <p className="text-muted-foreground">
          Structure, people, offices and geofences in one place. Company defaults and
          the check-in window live under Settings → Organisation.
        </p>
      </div>

      <Tabs value={tab} onValueChange={v => setTab(v as TabKey)}>
        <div className="overflow-x-auto">
          <TabsList>
            {canViewCenters && <TabsTrigger value="structure">Structure</TabsTrigger>}
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="analytics">Analytics</TabsTrigger>
            <TabsTrigger value="departments">Departments</TabsTrigger>
            <TabsTrigger value="locations">Locations</TabsTrigger>
            <TabsTrigger value="geofencing">Geofencing</TabsTrigger>
            <TabsTrigger value="chart">Org Chart</TabsTrigger>
            <TabsTrigger value="security">Security &amp; Backup</TabsTrigger>
            <TabsTrigger value="logs">Activity Logs</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="structure" className="mt-6">
          <ProjectCenters canManage={canManageCenters} />
        </TabsContent>

        <TabsContent value="overview" className="mt-6">
          <LazyTab active={tab === "overview"}>
            {canViewTeamMembers ? <OrgOverview /> : restricted("the organization overview")}
          </LazyTab>
        </TabsContent>

        <TabsContent value="analytics" className="mt-6">
          <LazyTab active={tab === "analytics"}>
            {canViewTeamMembers ? <OrgAnalytics /> : restricted("organization analytics")}
          </LazyTab>
        </TabsContent>

        <TabsContent value="departments" className="mt-6">
          <LazyTab active={tab === "departments"}>
            {canViewDepartments ? <DepartmentsManager /> : restricted("departments")}
          </LazyTab>
        </TabsContent>

        <TabsContent value="locations" className="mt-6">
          <LazyTab active={tab === "locations"}>
            {canViewLocations ? <LocationsManager /> : restricted("office locations")}
          </LazyTab>
        </TabsContent>

        <TabsContent value="geofencing" className="mt-6">
          <LazyTab active={tab === "geofencing"}>
            {canViewGeofences ? <GeoFencesPage embedded /> : restricted("geofences")}
          </LazyTab>
        </TabsContent>

        <TabsContent value="chart" className="mt-6">
          <LazyTab active={tab === "chart"}>
            {canViewTeamMembers ? <OrgChart /> : restricted("the org chart")}
          </LazyTab>
        </TabsContent>

        <TabsContent value="security" className="mt-6">
          <LazyTab active={tab === "security"}>
            {canViewSettings ? (
              <SystemSettings isLoading={false} sections={["security", "notifications", "backup"]} />
            ) : (
              restricted("security and backup settings")
            )}
          </LazyTab>
        </TabsContent>

        <TabsContent value="logs" className="mt-6">
          <LazyTab active={tab === "logs"}>
            {canViewActivityLogs ? <ActivityLogs isLoading={false} /> : restricted("activity logs")}
          </LazyTab>
        </TabsContent>
      </Tabs>
    </div>
  );
}
