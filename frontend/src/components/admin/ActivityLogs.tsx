"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { SearchIcon, FilterIcon, DownloadIcon } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { ErrorState } from "@/components/ui/error-state";
import { getErrorMessage } from "@/lib/errorHandler";
import { formatDateTime, todayInputValue } from "@/lib/format";
import { downloadCsv, toCsv } from "@/lib/csvExport";
import { Pagination, PaginationContent, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious } from "@/components/ui/pagination";
import { useToast } from "@/components/ui/use-toast";
import {
  getActivityLogs,
  getActivityStats,
  type ActivityLogFilters,
  type ActivityLogRow,
  type ActivityStats,
} from "@/lib/activityLogger";

interface ActivityLogsProps {
  isLoading: boolean;
}

const LOGS_PER_PAGE = 20;
const EXPORT_PAGE_SIZE = 100;
const EXPORT_MAX_PAGES = 10;

const formatWhen = (value: string) => formatDateTime(value);

const userLabel = (log: ActivityLogRow) => (log.user ? log.user.name || log.user.email : "Deleted user");

const statusBadge = (status: string) => {
  switch (status) {
    case "success":
      return <Badge variant="secondary">Success</Badge>;
    case "error":
      return <Badge variant="destructive">Error</Badge>;
    case "warning":
      return <Badge variant="outline">Warning</Badge>;
    default:
      return <Badge variant="outline">{status}</Badge>;
  }
};

export function ActivityLogs({ isLoading }: ActivityLogsProps) {
  const { toast } = useToast();
  const [logs, setLogs] = useState<ActivityLogRow[]>([]);
  const [stats, setStats] = useState<ActivityStats | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [actionFilter, setActionFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [resourceFilter, setResourceFilter] = useState("all");
  const [dateRange, setDateRange] = useState({ start: "", end: "" });
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [fetching, setFetching] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);

  // Filtering happens on the server, so a search waits for typing to pause.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 400);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Any filter change starts again from the first page.
  useEffect(() => {
    setCurrentPage(1);
  }, [search, actionFilter, statusFilter, resourceFilter, dateRange]);

  const filters = useCallback((): ActivityLogFilters => ({
    action: actionFilter !== "all" ? actionFilter : undefined,
    status: statusFilter !== "all" ? statusFilter : undefined,
    resource: resourceFilter !== "all" ? resourceFilter : undefined,
    search: search || undefined,
    startDate: dateRange.start || undefined,
    endDate: dateRange.end || undefined,
  }), [actionFilter, statusFilter, resourceFilter, search, dateRange]);

  const fetchData = useCallback(async () => {
    setFetching(true);
    try {
      const [logsData, statsData] = await Promise.all([
        getActivityLogs({ ...filters(), page: currentPage, limit: LOGS_PER_PAGE }),
        getActivityStats(),
      ]);
      setLogs(logsData.logs);
      setTotalPages(Math.max(1, logsData.totalPages));
      setStats(statsData);
      setLoadError(null);
    } catch (error) {
      // An audit trail that invents entries is worse than one that admits it
      // could not load — show nothing rather than a guess.
      setLogs([]);
      setTotalPages(1);
      setStats(null);
      setLoadError(error);
    } finally {
      setFetching(false);
    }
  }, [filters, currentPage]);

  useEffect(() => {
    if (!isLoading) fetchData();
  }, [isLoading, fetchData]);

  useEffect(() => {
    if (!autoRefresh || isLoading) return;
    const interval = setInterval(fetchData, 30000);
    return () => clearInterval(interval);
  }, [autoRefresh, isLoading, fetchData]);

  const exportLogs = async () => {
    setExporting(true);
    try {
      const rows: ActivityLogRow[] = [];
      for (let page = 1; page <= EXPORT_MAX_PAGES; page += 1) {
        const result = await getActivityLogs({ ...filters(), page, limit: EXPORT_PAGE_SIZE });
        rows.push(...result.logs);
        if (page >= result.totalPages) break;
      }
      const csv = toCsv(rows, [
        // The exact instant, to the second, as recorded.
        ["Timestamp", log => log.timestamp],
        ["User", log => log.user?.name ?? ""],
        ["Email", log => log.user?.email ?? ""],
        ["Action", log => log.action],
        ["Resource", log => log.resource],
        ["Status", log => log.status],
        ["Recorded by", log => (log.origin === "client" ? "Browser" : "Server")],
        ["Details", log => log.details],
        ["IP Address", log => log.ipAddress],
      ]);
      downloadCsv(csv, `activity-logs-${todayInputValue()}.csv`);
      if (rows.length >= EXPORT_PAGE_SIZE * EXPORT_MAX_PAGES) {
        toast({ title: "Export limited", description: `The first ${rows.length} matching entries were exported. Narrow the filters for the rest.` });
      }
    } catch (error) {
      toast({ title: "Export failed", description: getErrorMessage(error, "The activity logs could not be exported."), variant: "destructive" });
    } finally {
      setExporting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <Skeleton className="h-10 w-64" />
          <Skeleton className="h-10 w-32" />
        </div>
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
          <div className="relative w-full sm:w-64">
            <SearchIcon className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search details or user..."
              className="pl-8"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              aria-label="Search activity logs"
            />
          </div>

          <Select value={actionFilter} onValueChange={setActionFilter}>
            <SelectTrigger className="w-full sm:w-[140px]" aria-label="Filter by action">
              <div className="flex items-center">
                <FilterIcon className="mr-2 h-4 w-4 text-muted-foreground" />
                <span className="capitalize">{actionFilter === "all" ? "All Actions" : actionFilter}</span>
              </div>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Actions</SelectItem>
              <SelectItem value="login">Login</SelectItem>
              <SelectItem value="logout">Logout</SelectItem>
              <SelectItem value="create">Create</SelectItem>
              <SelectItem value="update">Update</SelectItem>
              <SelectItem value="delete">Delete</SelectItem>
              <SelectItem value="view">View</SelectItem>
              <SelectItem value="export">Export</SelectItem>
              <SelectItem value="import">Import</SelectItem>
            </SelectContent>
          </Select>

          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-full sm:w-[140px]" aria-label="Filter by status">
              <span className="capitalize">{statusFilter === "all" ? "All Statuses" : statusFilter}</span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Statuses</SelectItem>
              <SelectItem value="success">Success</SelectItem>
              <SelectItem value="error">Error</SelectItem>
              <SelectItem value="warning">Warning</SelectItem>
            </SelectContent>
          </Select>

          <Select value={resourceFilter} onValueChange={setResourceFilter}>
            <SelectTrigger className="w-full sm:w-[140px]" aria-label="Filter by resource">
              <span className="capitalize">{resourceFilter === "all" ? "All Resources" : resourceFilter}</span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Resources</SelectItem>
              <SelectItem value="auth">Auth</SelectItem>
              <SelectItem value="users">Users</SelectItem>
              <SelectItem value="rbac">Roles</SelectItem>
              <SelectItem value="admin">Admin</SelectItem>
              <SelectItem value="team-members">Team members</SelectItem>
              <SelectItem value="attendance">Attendance</SelectItem>
              <SelectItem value="leaves">Leave</SelectItem>
              <SelectItem value="projects">Projects</SelectItem>
              <SelectItem value="tasks">Tasks</SelectItem>
            </SelectContent>
          </Select>

          <div className="flex items-end gap-2">
            <div className="space-y-1">
              <Label htmlFor="logs-from" className="text-xs text-muted-foreground">From</Label>
              <Input
                id="logs-from"
                type="date"
                className="w-[150px]"
                value={dateRange.start}
                max={dateRange.end || undefined}
                onChange={(e) => setDateRange(r => ({ ...r, start: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="logs-to" className="text-xs text-muted-foreground">To</Label>
              <Input
                id="logs-to"
                type="date"
                className="w-[150px]"
                value={dateRange.end}
                min={dateRange.start || undefined}
                onChange={(e) => setDateRange(r => ({ ...r, end: e.target.value }))}
              />
            </div>
          </div>
        </div>

        <div className="flex gap-2">
          <Button
            variant={autoRefresh ? "default" : "outline"}
            onClick={() => setAutoRefresh(!autoRefresh)}
            size="sm"
            aria-pressed={autoRefresh}
          >
            {autoRefresh ? "Live" : "Paused"}
          </Button>
          <Button variant="outline" onClick={exportLogs} disabled={logs.length === 0} loading={exporting} className="w-full sm:w-auto">
            {!exporting && <DownloadIcon className="mr-2 h-4 w-4" />}
            Export
          </Button>
        </div>
      </div>

      {loadError !== null && (
        <ErrorState compact error={loadError} fallback="Activity logs could not be loaded" onRetry={fetchData} />
      )}

      {stats && (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <div className="rounded-lg border border-border bg-card p-3">
            <div className="text-2xl font-bold text-foreground">{stats.totalLogs}</div>
            <div className="text-sm text-muted-foreground">Total Logs</div>
          </div>
          <div className="rounded-lg border border-border bg-card p-3">
            <div className="text-2xl font-bold text-foreground">{stats.successRate}%</div>
            <div className="text-sm text-muted-foreground">Success Rate</div>
          </div>
          <div className="rounded-lg border border-border bg-card p-3">
            <div className="text-2xl font-bold text-destructive">{stats.errorCount}</div>
            <div className="text-sm text-muted-foreground">Server Errors Today</div>
          </div>
          <div className="rounded-lg border border-border bg-card p-3">
            <div className="text-2xl font-bold text-foreground">{stats.activeUsers}</div>
            <div className="text-sm text-muted-foreground">Active Users</div>
          </div>
        </div>
      )}

      <div className="rounded-md border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Timestamp</TableHead>
              <TableHead>User</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>Resource</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Details</TableHead>
              <TableHead>IP Address</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {fetching && logs.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="py-6 text-center text-muted-foreground">
                  <Spinner size="sm" label="Loading activity logs" />
                </TableCell>
              </TableRow>
            ) : logs.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="py-6 text-center text-muted-foreground">
                  No logs found matching your filters
                </TableCell>
              </TableRow>
            ) : (
              logs.map((log) => (
                <TableRow key={log._id} className="group hover:bg-muted/50">
                  <TableCell className="whitespace-nowrap font-mono text-xs">{formatWhen(log.timestamp)}</TableCell>
                  <TableCell>
                    <div className="font-medium">{userLabel(log)}</div>
                    {log.user?.email && log.user.name && (
                      <div className="text-xs text-muted-foreground">{log.user.email}</div>
                    )}
                  </TableCell>
                  <TableCell><Badge variant="outline" className="capitalize">{log.action}</Badge></TableCell>
                  <TableCell className="capitalize">{log.resource}</TableCell>
                  <TableCell>{statusBadge(log.status)}</TableCell>
                  <TableCell className="max-w-xs truncate" title={log.details}>
                    {log.details}
                    {log.origin === "client" && <span className="ml-1 text-xs text-muted-foreground">(browser)</span>}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{log.ipAddress}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {totalPages > 1 && (
        <Pagination>
          <PaginationContent>
            <PaginationItem>
              <PaginationPrevious
                onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
                className={currentPage === 1 ? "pointer-events-none opacity-50" : "cursor-pointer"}
              />
            </PaginationItem>

            {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
              let pageNumber;
              if (totalPages <= 5 || currentPage <= 3) {
                pageNumber = i + 1;
              } else if (currentPage >= totalPages - 2) {
                pageNumber = totalPages - 4 + i;
              } else {
                pageNumber = currentPage - 2 + i;
              }

              return (
                <PaginationItem key={pageNumber}>
                  <PaginationLink
                    onClick={() => setCurrentPage(pageNumber)}
                    isActive={currentPage === pageNumber}
                    className="cursor-pointer"
                  >
                    {pageNumber}
                  </PaginationLink>
                </PaginationItem>
              );
            })}

            <PaginationItem>
              <PaginationNext
                onClick={() => setCurrentPage((prev) => Math.min(prev + 1, totalPages))}
                className={currentPage === totalPages ? "pointer-events-none opacity-50" : "cursor-pointer"}
              />
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      )}
    </div>
  );
}
