"use client";

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronLeft, ChevronRight, IndianRupee, Plus } from 'lucide-react';
import { PageShell } from '@/components/shared/PageShell';
import { PageHeader } from '@/components/shared/PageHeader';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ErrorState } from '@/components/ui/error-state';
import { Spinner } from '@/components/ui/spinner';
import { usePermissions } from '@/contexts/PermissionContext';
import { useRealtimeRefetch } from '@/hooks/useRealtimeRefetch';
import { usePaginatedList } from '@/lib/api/pagination';
import api from '@/lib/api/client';
import { formatDate } from '@/lib/format';
import { inr, monthLabel, PayrollRun } from '@/lib/api/payrollAPI';
import { NewRunDialog } from '@/components/payroll/NewRunDialog';
import { PayrollSettingsPanel } from '@/components/payroll/PayrollSettingsPanel';
import { RunStatusBadge } from '@/components/payroll/shared';

const ALL = 'all';

export default function PayrollPage() {
  const router = useRouter();
  const { hasPermission } = usePermissions();
  const canProcess = hasPermission('process_payroll');
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState<string>(String(thisYear));
  const [status, setStatus] = useState<string>(ALL);
  const [creating, setCreating] = useState(false);

  const runs = usePaginatedList<PayrollRun, { year: string; status: string }>(
    ({ page, limit, year: y, status: s }, signal) =>
      api.get('/payroll/runs', {
        params: { page, limit, ...(y !== ALL ? { year: y } : {}), ...(s !== ALL ? { status: s } : {}) },
        signal,
      }),
    { params: { year, status }, pageSize: 24 },
  );
  useRealtimeRefetch('payroll:runUpdated', runs.refetch);

  const years = [thisYear + 1, thisYear, thisYear - 1, thisYear - 2, thisYear - 3];

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title="Payroll"
          description="Monthly payroll runs: compute from salary structures and attendance, review, approve, pay and lock."
          icon={IndianRupee}
          actions={canProcess ? (
            <Button onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4 mr-2" /> New run
            </Button>
          ) : undefined}
        />

        <Tabs defaultValue="runs">
          <TabsList>
            <TabsTrigger value="runs">Runs</TabsTrigger>
            <TabsTrigger value="settings">Settings</TabsTrigger>
          </TabsList>

          <TabsContent value="runs" className="space-y-4">
            <div className="flex flex-wrap items-end gap-4">
              <div className="space-y-1.5 w-36">
                <Label htmlFor="payroll-year">Year</Label>
                <Select value={year} onValueChange={setYear}>
                  <SelectTrigger id="payroll-year"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>All years</SelectItem>
                    {years.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5 w-48">
                <Label htmlFor="payroll-status">Status</Label>
                <Select value={status} onValueChange={setStatus}>
                  <SelectTrigger id="payroll-status"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Any status</SelectItem>
                    <SelectItem value="draft">Draft</SelectItem>
                    <SelectItem value="computed">Awaiting approval</SelectItem>
                    <SelectItem value="approved">Approved</SelectItem>
                    <SelectItem value="paid">Paid</SelectItem>
                    <SelectItem value="locked">Locked</SelectItem>
                    <SelectItem value="cancelled">Cancelled</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <Card>
              <CardContent className="p-0">
                {runs.error ? (
                  <ErrorState error={runs.error} fallback="Could not load payroll runs" onRetry={runs.refetch} />
                ) : runs.loading && runs.items.length === 0 ? (
                  <div className="flex justify-center py-10"><Spinner label="Loading payroll runs" /></div>
                ) : runs.items.length === 0 ? (
                  <p className="py-10 text-center text-sm text-muted-foreground">
                    No payroll runs{year !== ALL ? ` in ${year}` : ''}.{canProcess ? ' Start one with New run.' : ''}
                  </p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Month</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Team members</TableHead>
                        <TableHead className="text-right">Gross</TableHead>
                        <TableHead className="text-right">Net pay</TableHead>
                        <TableHead className="hidden md:table-cell">Updated</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {runs.items.map((run) => (
                        <TableRow
                          key={run._id}
                          className="cursor-pointer"
                          onClick={() => router.push(`/dashboard/teams/payroll/${run._id}`)}
                        >
                          <TableCell>
                            <Link href={`/dashboard/teams/payroll/${run._id}`} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>
                              {monthLabel(run.month, run.year)}
                            </Link>
                            {run.type === 'adjustment' && <Badge variant="outline" size="sm" className="ml-2">Adjustment</Badge>}
                            {run.warnings?.length > 0 && (
                              <Badge variant="warning" size="sm" className="ml-2">{run.warnings.length} warning{run.warnings.length === 1 ? '' : 's'}</Badge>
                            )}
                          </TableCell>
                          <TableCell><RunStatusBadge status={run.status} /></TableCell>
                          <TableCell className="text-right tabular-nums">{run.memberCount ?? 0}</TableCell>
                          <TableCell className="text-right tabular-nums">{inr(run.totals?.grossPaise)}</TableCell>
                          <TableCell className="text-right tabular-nums font-medium">{inr(run.totals?.netPaise)}</TableCell>
                          <TableCell className="hidden md:table-cell text-muted-foreground">
                            {formatDate(run.paidAt ?? run.approvedAt ?? run.computedAt ?? run.createdAt)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>

            {runs.pages > 1 && (
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">Page {runs.page} of {runs.pages} · {runs.total} runs</span>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" disabled={!runs.hasPrev || runs.loading} onClick={runs.prevPage}>
                    <ChevronLeft className="h-4 w-4" /> Previous
                  </Button>
                  <Button variant="outline" size="sm" disabled={!runs.hasNext || runs.loading} onClick={runs.nextPage}>
                    Next <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}
          </TabsContent>

          <TabsContent value="settings">
            <PayrollSettingsPanel />
          </TabsContent>
        </Tabs>
      </div>

      <NewRunDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={(run) => router.push(`/dashboard/teams/payroll/${run._id}`)}
      />
    </PageShell>
  );
}
