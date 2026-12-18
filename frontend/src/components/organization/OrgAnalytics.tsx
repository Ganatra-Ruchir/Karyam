"use client";

import { useEffect, useMemo, useState } from "react";
import { BarChart3, CheckCircle2, Network, Users } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { toast } from "@/components/ui/use-toast";
import { formatNumberIN } from "@/lib/format";
import { getErrorMessage } from "@/lib/errorHandler";
import { orgAPI, OrgAnalytics as OrgAnalyticsData } from "@/lib/api/orgAPI";
import { cn } from "@/lib/utils";

/** Department attrition at or above this percentage is flagged as elevated. */
const ELEVATED_ATTRITION_RATE = 15;
/** Direct-report count above which the backend counts a manager as overloaded. */
const SPAN_OVERLOAD_LIMIT = 7;
/** Tenure buckets are always rendered in this order, regardless of count. */
const TENURE_BUCKET_ORDER = ["<1y", "1-2y", "2-5y", "5-10y", "10y+"] as const;

export default function OrgAnalytics() {
  const [loading, setLoading] = useState(true);
  const [analytics, setAnalytics] = useState<OrgAnalyticsData | null>(null);

  useEffect(() => {
    let active = true;

    const load = async () => {
      setLoading(true);
      try {
        const data = await orgAPI.getAnalytics();
        if (active) setAnalytics(data);
      } catch (e: unknown) {
        toast({
          title: "Failed to load analytics",
          description: getErrorMessage(e, "Could not fetch organization analytics"),
          variant: "destructive"
        });
      } finally {
        if (active) setLoading(false);
      }
    };

    load();
    return () => {
      active = false;
    };
  }, []);

  const roleSplit = useMemo(() => {
    const managers = analytics?.managerCount ?? 0;
    const contributors = analytics?.individualContributorCount ?? 0;
    const total = managers + contributors;
    return {
      managers,
      contributors,
      total,
      managerShare: total > 0 ? (managers / total) * 100 : 0,
      contributorShare: total > 0 ? (contributors / total) * 100 : 0
    };
  }, [analytics]);

  const tenureRows = useMemo(() => {
    const counts = new Map((analytics?.tenure.distribution ?? []).map((row) => [row.bucket, row.count]));
    return TENURE_BUCKET_ORDER.map((bucket) => ({ bucket, count: counts.get(bucket) ?? 0 }));
  }, [analytics]);

  const maxTenureCount = useMemo(
    () => tenureRows.reduce((max, row) => Math.max(max, row.count), 0),
    [tenureRows]
  );

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-72 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (!analytics) {
    return (
      <EmptyState
        icon={BarChart3}
        title="Analytics unavailable"
        description="Organization analytics could not be loaded. Refresh the page to try again."
      />
    );
  }

  const { spanOfControl, tenure, attritionByDepartment, headlessDepartments, headlessDepartmentNames } = analytics;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Managers and individual contributors</CardTitle>
          <CardDescription>How the active organization splits between people who manage and people who do not.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1">
              <p className="text-sm text-muted-foreground">Managers</p>
              <p className="text-2xl font-semibold tracking-tight text-foreground">
                {formatNumberIN(roleSplit.managers)}
              </p>
            </div>
            <div className="space-y-1">
              <p className="text-sm text-muted-foreground">Individual contributors</p>
              <p className="text-2xl font-semibold tracking-tight text-foreground">
                {formatNumberIN(roleSplit.contributors)}
              </p>
            </div>
          </div>

          {roleSplit.total === 0 ? (
            <p className="text-sm text-muted-foreground">No active team members to split.</p>
          ) : (
            <div className="space-y-2">
              <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <span className="block h-full bg-primary" style={{ width: `${roleSplit.managerShare}%` }} />
                <span className="block h-full bg-accent" style={{ width: `${roleSplit.contributorShare}%` }} />
              </div>
              <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-primary" aria-hidden="true" />
                  Managers {roleSplit.managerShare.toFixed(1)}%
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-accent" aria-hidden="true" />
                  Individual contributors {roleSplit.contributorShare.toFixed(1)}%
                </span>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Span of control</CardTitle>
          <CardDescription>Direct-report load carried across the reporting structure.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="space-y-1">
              <p className="text-sm text-muted-foreground">Average reports</p>
              <p className="text-2xl font-semibold tracking-tight text-foreground">
                {spanOfControl.average.toFixed(1)}
              </p>
            </div>
            <div className="space-y-1">
              <p className="text-sm text-muted-foreground">Largest span</p>
              <p className="text-2xl font-semibold tracking-tight text-foreground">
                {formatNumberIN(spanOfControl.max)}
              </p>
            </div>
            <div className="space-y-1">
              <p className="text-sm text-muted-foreground">Managers over {SPAN_OVERLOAD_LIMIT} reports</p>
              <p
                className={cn(
                  "text-2xl font-semibold tracking-tight",
                  spanOfControl.overloadedManagers > 0 ? "text-warning" : "text-foreground"
                )}
              >
                {formatNumberIN(spanOfControl.overloadedManagers)}
              </p>
            </div>
          </div>

          {spanOfControl.topManagers.length === 0 ? (
            <EmptyState
              icon={Network}
              title="No managers yet"
              description="Once team members report to someone, the widest spans appear here."
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Position</TableHead>
                    <TableHead>Department</TableHead>
                    <TableHead className="text-right">Direct reports</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {spanOfControl.topManagers.map((manager) => (
                    <TableRow key={manager._id}>
                      <TableCell className="font-medium">
                        {manager.firstName} {manager.lastName}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{manager.position || "—"}</TableCell>
                      <TableCell className="text-muted-foreground">{manager.department || "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{manager.directReports}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Tenure</CardTitle>
          <CardDescription>How long the active team has been with the organization.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-1">
            <p className="text-sm text-muted-foreground">Average tenure</p>
            <p className="text-2xl font-semibold tracking-tight text-foreground">
              {tenure.averageYears.toFixed(1)} years
            </p>
          </div>

          <div className="space-y-3">
            {tenureRows.map((row) => {
              const width = maxTenureCount > 0 ? (row.count / maxTenureCount) * 100 : 0;
              return (
                <div key={row.bucket} className="grid grid-cols-[minmax(0,5rem)_1fr_auto] items-center gap-3">
                  <span className="text-sm text-foreground">{row.bucket}</span>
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
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Attrition by department</CardTitle>
          <CardDescription>
            Rates at or above {ELEVATED_ATTRITION_RATE}% are highlighted for review.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {attritionByDepartment.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No attrition recorded"
              description="Departments appear here once separations are recorded against them."
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Department</TableHead>
                    <TableHead className="text-right">Separated</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead className="text-right">Rate</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {attritionByDepartment.map((row) => (
                    <TableRow key={row.department}>
                      <TableCell className="font-medium">{row.department}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatNumberIN(row.separated)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatNumberIN(row.total)}</TableCell>
                      <TableCell
                        className={cn(
                          "text-right tabular-nums",
                          row.rate >= ELEVATED_ATTRITION_RATE && "font-semibold text-destructive"
                        )}
                      >
                        {row.rate.toFixed(1)}%
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Departments without a head</CardTitle>
          <CardDescription>Departments that currently have no assigned head.</CardDescription>
        </CardHeader>
        <CardContent>
          {headlessDepartments === 0 ? (
            <p className="inline-flex items-center gap-2 text-sm text-foreground">
              <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />
              Every department has an assigned head.
            </p>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                {formatNumberIN(headlessDepartments)} {headlessDepartments === 1 ? "department needs" : "departments need"} a head.
              </p>
              <div className="flex flex-wrap gap-2">
                {headlessDepartmentNames.map((name) => (
                  <Badge key={name} variant="warning">
                    {name}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
