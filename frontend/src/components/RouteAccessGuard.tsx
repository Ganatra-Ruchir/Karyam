"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Spinner } from "@/components/ui/spinner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ShieldAlert } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { usePermissions } from "@/contexts/PermissionContext";
import { ruleFor } from "@/config/routePermissions";

/**
 * Enforces `config/routePermissions` for every page under /dashboard.
 *
 * One guard in the dashboard layout rather than a wrapper on each page: the
 * pages that needed one were exactly the pages nobody remembered to wrap, and
 * fifty-five copies of the same check would drift the way the two access
 * control screens did.
 *
 * A refusal is shown inside the normal chrome, with the sidebar still there.
 * The alternative — a bare page, or a redirect to /dashboard — leaves somebody
 * who followed a colleague's link unable to tell whether they lack access or
 * the product is broken.
 */
export function RouteAccessGuard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { user, loading: authLoading } = useAuth();
  const { hasAnyPermission, loading: permissionsLoading } = usePermissions();

  const rule = ruleFor(pathname ?? "");

  // The guard sits in the persistent dashboard layout, so it lives across
  // navigations. Only the first permission load holds the page: a later
  // refresh (e.g. a role change pushed over the socket) re-checks with the old
  // set still in place instead of unmounting whatever the person is doing.
  const [resolved, setResolved] = useState(false);
  const stillLoading = authLoading || permissionsLoading;
  useEffect(() => {
    if (!stillLoading) setResolved(true);
  }, [stillLoading]);

  // Nothing to enforce: the route is open, or no rule covers it.
  if (!rule || rule.access === "open") return <>{children}</>;

  // Permissions arrive after the first render. Deciding now would refuse
  // everybody for a frame, so wait — the page itself is no slower for it.
  if (stillLoading && !resolved) {
    return <Spinner center size="lg" label="Checking access" className="min-h-[50vh]" />;
  }

  const isRoot = user?.role === "root";
  const allowed = rule.access === "root"
    ? isRoot
    : isRoot || hasAnyPermission(rule.access);

  if (allowed) return <>{children}</>;

  return (
    <div className="flex justify-center p-6">
      <Card className="max-w-lg">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
            Access restricted
          </CardTitle>
          <CardDescription>
            {rule.access === "root"
              ? `Only the root account can ${rule.what}.`
              : `Your role does not include access to ${rule.what}.`}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            If you need it, ask an administrator to add it to your role.
          </p>
          <Button asChild variant="outline">
            <Link href="/dashboard">Back to your dashboard</Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
