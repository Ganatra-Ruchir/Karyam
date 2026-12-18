"use client";

import { useEffect, useMemo, useState } from "react";
import { Building2, FileWarning, TrendingDown, Users, type LucideIcon } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DashboardCard } from "@/components/ui/dashboard-card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { toast } from "@/components/ui/use-toast";
import { formatNumberIN } from "@/lib/format";
import { getErrorMessage } from "@/lib/errorHandler";
import { orgAPI, ExpiringDocument, HeadcountSummary } from "@/lib/api/orgAPI";
import { cn } from "@/lib/utils";

/** Only the largest departments get a bar row; the rest would turn the panel into a wall of slivers. */
const TOP_DEPARTMENT_ROWS = 8;
/** Look-ahead window used for the expiring-document query and its card label. */
const EXPIRING_WINDOW_DAYS = 60;

function StatCard({
  icon: Icon,
  label,
  value,
  subtext,
  tone = "default"
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  subtext?: string;
  tone?: "default" | "warning";
}) {
  const warning = tone === "warning";
  return (
    <DashboardCard className={cn("p-5", warning && "border-warning bg-warning-subtle")}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="text-sm text-muted-foreground">{label}</p>
          <p className={cn("text-2xl font-semibold tracking-tight", warning ? "text-warning" : "text-foreground")}>
            {value}
          </p>
          {subtext ? <p className="text-xs text-muted-foreground">{subtext}</p> : null}
        </div>
        <Icon
          className={cn("h-5 w-5 shrink-0", warning ? "text-warning" : "text-muted-foreground")}
          aria-hidden="true"
        />
      </div>
    </DashboardCard>
  );
}

export default function OrgOverview() {
  const [loading, setLoading] = useState(true);
  const [headcount, setHeadcount] = useState<HeadcountSummary | null>(null);
  const [documents, setDocuments] = useState<ExpiringDocument[]>([]);

  useEffect(() => {
    let active = true;

    const load = async () => {
      setLoading(true);
      await Promise.all([
        orgAPI
          .getHeadcount()
          .then((data) => {
            if (active) setHeadcount(data);
          })
          .catch((e: unknown) => {
            toast({
              title: "Failed to load headcount",
              description: getErrorMessage(e, "Could not fetch headcount summary"),
              variant: "destructive"
            });
          }),
        orgAPI
          .getExpiringDocuments(EXPIRING_WINDOW_DAYS)
          .then((data) => {
            if (active) setDocuments(Array.isArray(data) ? data : []);
          })
          .catch((e: unknown) => {
            toast({
              title: "Failed to load documents",
              description: getErrorMessage(e, "Could not fetch expiring documents"),
              variant: "destructive"
            });
          })
      ]);
      if (active) setLoading(false);
    };

    load();
    return () => {
      active = false;
    };
  }, []);

  const topDepartments = useMemo(() => {
    const list = headcount?.byDepartment ?? [];
    return [...list].sort((a, b) => b.count - a.count).slice(0, TOP_DEPARTMENT_ROWS);
  }, [headcount]);

  const maxDepartmentCount = useMemo(
    () => topDepartments.reduce((max, row) => Math.max(max, row.count), 0),
    [topDepartments]
  );

  const sortedDocuments = useMemo(
    () => [...documents].sort((a, b) => Number(new Date(a.expiryDate)) - Number(new Date(b.expiryDate))),
    [documents]
  );

  const expiredCount = useMemo(() => documents.filter((doc) => doc.expired).length, [documents]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </div>
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          icon={Users}
          label="Active headcount"
          value={headcount ? formatNumberIN(headcount.activeHeadcount) : "—"}
        />
        <StatCard
          icon={Building2}
          label="Departments"
          value={headcount ? formatNumberIN(headcount.departmentCount) : "—"}
        />
        <StatCard
          icon={TrendingDown}
          label="Attrition rate"
          value={headcount ? `${headcount.attritionRate.toFixed(1)}%` : "—"}
          subtext={headcount ? `${formatNumberIN(headcount.separatedCount)} separated` : undefined}
        />
        <StatCard
          icon={FileWarning}
          label={`Documents expiring (${EXPIRING_WINDOW_DAYS} days)`}
          value={formatNumberIN(documents.length)}
          subtext={
            expiredCount > 0
              ? `${formatNumberIN(expiredCount)} already expired`
              : `Within the next ${EXPIRING_WINDOW_DAYS} days`
          }
          tone={expiredCount > 0 ? "warning" : "default"}
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Headcount by department</CardTitle>
          <CardDescription>Largest {TOP_DEPARTMENT_ROWS} departments by active team members.</CardDescription>
        </CardHeader>
        <CardContent>
          {topDepartments.length === 0 ? (
            <EmptyState
              icon={Building2}
              title="No department headcount"
              description="Once team members are assigned to departments, the breakdown appears here."
            />
          ) : (
            <div className="space-y-3">
              {topDepartments.map((row) => {
                const width = maxDepartmentCount > 0 ? (row.count / maxDepartmentCount) * 100 : 0;
                return (
                  <div key={row.department} className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3">
                    <span className="truncate text-sm text-foreground">{row.department}</span>
                    <span className="h-2.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
                      <span className="block h-full rounded-full bg-primary" style={{ width: `${width}%` }} />
                    </span>
                    <span className="w-12 text-right text-sm font-medium tabular-nums text-foreground">
                      {formatNumberIN(row.count)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Expiring documents</CardTitle>
          <CardDescription>Soonest expiry first, across the next {EXPIRING_WINDOW_DAYS} days.</CardDescription>
        </CardHeader>
        <CardContent>
          {sortedDocuments.length === 0 ? (
            <EmptyState
              icon={FileWarning}
              title="Nothing expiring"
              description={`No tracked document expires within the next ${EXPIRING_WINDOW_DAYS} days.`}
            />
          ) : (
            <ul className="divide-y divide-border">
              {sortedDocuments.map((doc) => (
                <li key={doc._id} className="flex items-center justify-between gap-4 py-3">
                  <div className="min-w-0 space-y-1">
                    <p className="truncate text-sm font-medium text-foreground">{doc.documentName}</p>
                    {doc.employee ? (
                      <p className="truncate text-xs text-muted-foreground">
                        {doc.employee.firstName} {doc.employee.lastName} · {doc.employee.employeeId}
                        {doc.employee.department ? ` · ${doc.employee.department}` : ""}
                      </p>
                    ) : (
                      <p className="truncate text-xs italic text-muted-foreground">Unknown team member</p>
                    )}
                  </div>
                  <Badge variant={doc.expired ? "destructive" : "secondary"} className="shrink-0">
                    {doc.expired ? "Expired" : `${doc.daysLeft}d left`}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
