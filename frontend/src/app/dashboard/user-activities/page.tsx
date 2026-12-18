"use client";
import { authFetch, throwIfFailed } from '@/lib/api/authFetch';

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Activity, Search, Filter, Download, User, CheckCircle, XCircle, AlertCircle, TrendingUp, RefreshCw, List, Clock, Eye } from "lucide-react";
import { toast } from "@/components/ui/use-toast";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { getAuthToken } from "@/lib/secureStorage";
import { Spinner } from "@/components/ui/spinner";
import { ErrorState } from "@/components/ui/error-state";
import { formatDateTime, todayInputValue } from "@/lib/format";
import { downloadCsv, toCsv } from "@/lib/csvExport";

interface ActivityLog {
  _id: string;
  timestamp: string;
  user: { _id: string; name: string; email: string; role: string };
  action: string;
  resource: string;
  status: 'success' | 'error' | 'warning';
  details: string;
  ipAddress: string;
}

export default function UserActivitiesPage() {
  const { isAuthenticated } = useAuth();
  const router = useRouter();
  const [activities, setActivities] = useState<ActivityLog[]>([]);
  const [stats, setStats] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [statsError, setStatsError] = useState<unknown>(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [searchTerm, setSearchTerm] = useState("");
  const [viewMode, setViewMode] = useState<"list" | "timeline">("list");
  const [selectedActivity, setSelectedActivity] = useState<ActivityLog | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [filters, setFilters] = useState({
    action: "",
    status: "",
    resource: "",
    startDate: "",
    endDate: "",
    user: ""
  });

  useEffect(() => {
    if (!isAuthenticated) {
      router.push("/login");
      return;
    }
    fetchActivities();
    fetchStats();
  }, [isAuthenticated, page, filters]);

  useEffect(() => {
    if (autoRefresh) {
      const interval = setInterval(() => {
        fetchActivities();
        fetchStats();
      }, 30000);
      return () => clearInterval(interval);
    }
  }, [autoRefresh, filters, page]);

  const fetchActivities = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const params = new URLSearchParams({ page: String(page), limit: "50" });
      Object.entries(filters).forEach(([key, value]) => {
        if (value) params.append(key, value);
      });

      const res = await authFetch(`${process.env.NEXT_PUBLIC_API_URL}/api/user-activities?${params}`, {
        headers: { Authorization: `Bearer ${getAuthToken()}` }
      });
      
      await throwIfFailed(res, "Failed to fetch activities");
      const data = await res.json();
      setActivities(data.data);
      setTotal(data.pagination.total);
    } catch (error) {
      setLoadError(error);
    } finally {
      setLoading(false);
    }
  };

  const fetchStats = async () => {
    try {
      const res = await authFetch(`${process.env.NEXT_PUBLIC_API_URL}/api/user-activities/stats`, {
        headers: { Authorization: `Bearer ${getAuthToken()}` }
      });
      await throwIfFailed(res, "Failed to load activity statistics");
      const data = await res.json();
      setStats(data.data);
      setStatsError(null);
    } catch (error) {
      setStatsError(error);
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'success': return <CheckCircle className="h-4 w-4 text-green-500" />;
      case 'error': return <XCircle className="h-4 w-4 text-red-500" />;
      case 'warning': return <AlertCircle className="h-4 w-4 text-yellow-500" />;
      default: return null;
    }
  };

  const getActionColor = (action: string) => {
    const colors: any = {
      login: "bg-blue-100 text-blue-800",
      logout: "bg-muted text-muted-foreground",
      create: "bg-green-100 text-green-800",
      update: "bg-yellow-100 text-yellow-800",
      delete: "bg-red-100 text-red-800",
      view: "bg-purple-100 text-purple-800",
      export: "bg-indigo-100 text-indigo-800",
      import: "bg-pink-100 text-pink-800"
    };
    return colors[action] || "bg-muted text-muted-foreground";
  };

  const exportActivities = () => {
    if (activities.length === 0) {
      toast({ title: "Nothing to export", description: "No activities are loaded." });
      return;
    }
    const csv = toCsv(activities, [
      ["Timestamp", a => formatDateTime(a.timestamp)],
      ["User", a => a.user?.name || "Unknown"],
      ["Email", a => a.user?.email || ""],
      ["Action", a => a.action],
      ["Resource", a => a.resource],
      ["Status", a => a.status],
      ["Details", a => a.details],
      ["IP Address", a => a.ipAddress],
    ]);
    downloadCsv(csv, `user-activities-${todayInputValue()}.csv`);
  };

  const filteredActivities = activities.filter(a => 
    !searchTerm || 
    a.user?.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
    a.user?.email?.toLowerCase().includes(searchTerm.toLowerCase()) ||
    a.details?.toLowerCase().includes(searchTerm.toLowerCase()) ||
    a.resource?.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const quickFilter = (action: string) => {
    setFilters({ ...filters, action });
    setPage(1);
  };

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title="User Activities"
          description="Monitor all user activities across the system"
          icon={Activity}
          actions={
            <>
              <Button onClick={() => { fetchActivities(); fetchStats(); }} variant="outline" size="sm">
                <RefreshCw className="h-4 w-4 mr-2" />
                Refresh
              </Button>
              <Button onClick={() => setAutoRefresh(!autoRefresh)} variant={autoRefresh ? "default" : "outline"} size="sm">
                <Clock className="h-4 w-4 mr-2" />
                {autoRefresh ? "Auto" : "Manual"}
              </Button>
              <Button onClick={exportActivities} variant="outline" size="sm">
                <Download className="h-4 w-4 mr-2" />
                Export
              </Button>
            </>
          }
        />

        {/* Stats Cards */}
        {statsError && !stats && (
          <ErrorState compact error={statsError} fallback="Failed to load activity statistics" onRetry={fetchStats} />
        )}
        {stats && (
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <Card className="cursor-pointer hover:shadow-md transition-shadow" onClick={() => quickFilter("")}>
              <CardContent className="pt-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">Total Activities</p>
                    <p className="text-2xl font-bold">{stats.totalActivities}</p>
                  </div>
                  <Activity className="h-8 w-8 text-muted-foreground" />
                </div>
              </CardContent>
            </Card>

            <Card className="cursor-pointer hover:shadow-md transition-shadow" onClick={() => setFilters({ ...filters, status: "success" })}>
              <CardContent className="pt-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">Success Rate</p>
                    <p className="text-2xl font-bold">
                      {stats.statusStats.find((s: any) => s._id === 'success')?.count 
                        ? Math.round((stats.statusStats.find((s: any) => s._id === 'success').count / stats.totalActivities) * 100)
                        : 0}%
                    </p>
                  </div>
                  <TrendingUp className="h-8 w-8 text-green-500" />
                </div>
              </CardContent>
            </Card>

            <Card className="cursor-pointer hover:shadow-md transition-shadow">
              <CardContent className="pt-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">Active Users</p>
                    <p className="text-2xl font-bold">{stats.recentUsers.length}</p>
                  </div>
                  <User className="h-8 w-8 text-muted-foreground" />
                </div>
              </CardContent>
            </Card>

            <Card className="cursor-pointer hover:shadow-md transition-shadow" onClick={() => quickFilter(stats.actionStats[0]?._id)}>
              <CardContent className="pt-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">Top Action</p>
                    <p className="text-lg font-bold capitalize">{stats.actionStats[0]?._id || "N/A"}</p>
                    <p className="text-xs text-muted-foreground">{stats.actionStats[0]?.count || 0} times</p>
                  </div>
                  <Filter className="h-8 w-8 text-muted-foreground" />
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {/* Search & Quick Filters */}
        <Card>
          <CardContent className="pt-6">
            <div className="flex flex-col md:flex-row gap-4">
              <div className="flex-1 relative">
                <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search by user, email, details, or resource..."
                  aria-label="Search activities"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="pl-10"
                />
              </div>
              <div className="flex gap-2 flex-wrap">
                {["login", "create", "update", "delete"].map(action => (
                  <Button
                    key={action}
                    variant={filters.action === action ? "default" : "outline"}
                    size="sm"
                    onClick={() => quickFilter(action)}
                    className="capitalize"
                  >
                    {action}
                  </Button>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Advanced Filters */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Filter className="h-4 w-4" />
              Advanced Filters
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4">
              <Select value={filters.action || "all"} onValueChange={(v) => setFilters({ ...filters, action: v === "all" ? "" : v })}>
                <SelectTrigger aria-label="Filter by action">
                  <SelectValue placeholder="Action" />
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

              <Select value={filters.status || "all"} onValueChange={(v) => setFilters({ ...filters, status: v === "all" ? "" : v })}>
                <SelectTrigger aria-label="Filter by status">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Status</SelectItem>
                  <SelectItem value="success">Success</SelectItem>
                  <SelectItem value="error">Error</SelectItem>
                  <SelectItem value="warning">Warning</SelectItem>
                </SelectContent>
              </Select>

              <Input
                placeholder="Resource..."
                aria-label="Filter by resource"
                value={filters.resource}
                onChange={(e) => setFilters({ ...filters, resource: e.target.value })}
              />

              <Input
                type="date"
                placeholder="Start Date"
                aria-label="From date"
                value={filters.startDate}
                onChange={(e) => setFilters({ ...filters, startDate: e.target.value })}
              />

              <Input
                type="date"
                placeholder="End Date"
                aria-label="To date"
                value={filters.endDate}
                onChange={(e) => setFilters({ ...filters, endDate: e.target.value })}
              />
            </div>
            <div className="flex gap-2 mt-4">
              <Button onClick={() => { setPage(1); fetchActivities(); }} size="sm">Apply Filters</Button>
              <Button variant="outline" size="sm" onClick={() => { setFilters({ action: "", status: "", resource: "", startDate: "", endDate: "", user: "" }); setSearchTerm(""); setPage(1); }}>
                Clear All
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Activities List */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>Activity Log</CardTitle>
                <CardDescription>Showing {filteredActivities.length} of {total} activities</CardDescription>
              </div>
              <Tabs value={viewMode} onValueChange={(v: any) => setViewMode(v)}>
                <TabsList>
                  <TabsTrigger value="list" aria-label="List view" title="List view"><List className="h-4 w-4" aria-hidden="true" /></TabsTrigger>
                  <TabsTrigger value="timeline" aria-label="Timeline view" title="Timeline view"><Clock className="h-4 w-4" aria-hidden="true" /></TabsTrigger>
                </TabsList>
              </Tabs>
            </div>
          </CardHeader>
          <CardContent>
            {loading ? (
              <Spinner center label="Loading activities" />
            ) : loadError ? (
              <ErrorState error={loadError} fallback="Failed to fetch activities" onRetry={fetchActivities} />
            ) : filteredActivities.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">No activities found</div>
            ) : viewMode === "list" ? (
              <div className="space-y-3">
                {filteredActivities.map((activity) => (
                  <div 
                    key={activity._id} 
                    className="flex items-start justify-between p-4 border rounded-lg hover:bg-accent transition-colors cursor-pointer"
                    onClick={() => setSelectedActivity(activity)}
                  >
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-2 flex-wrap">
                        {getStatusIcon(activity.status)}
                        <Badge className={getActionColor(activity.action)}>{activity.action}</Badge>
                        <span className="text-sm font-medium">{activity.user?.name || "Unknown User"}</span>
                        <span className="text-xs text-muted-foreground">{activity.user?.email}</span>
                      </div>
                      <p className="text-sm">{activity.details}</p>
                      <div className="flex gap-4 mt-2 text-xs text-muted-foreground flex-wrap">
                        <span>Resource: {activity.resource}</span>
                        <span>IP: {activity.ipAddress}</span>
                        <span>{formatDateTime(activity.timestamp)}</span>
                      </div>
                    </div>
                    <Eye className="h-4 w-4 text-muted-foreground" />
                  </div>
                ))}
              </div>
            ) : (
              <div className="relative border-l-2 border-muted ml-4 space-y-6">
                {filteredActivities.map((activity) => (
                  <div key={activity._id} className="relative pl-8 pb-6">
                    <div className="absolute -left-2 top-0 w-4 h-4 rounded-full bg-background border-2 border-primary" />
                    <div className="text-xs text-muted-foreground mb-1">
                      {formatDateTime(activity.timestamp)}
                    </div>
                    <div 
                      className="p-4 border rounded-lg hover:bg-accent transition-colors cursor-pointer"
                      onClick={() => setSelectedActivity(activity)}
                    >
                      <div className="flex items-center gap-2 mb-2 flex-wrap">
                        {getStatusIcon(activity.status)}
                        <Badge className={getActionColor(activity.action)}>{activity.action}</Badge>
                        <span className="text-sm font-medium">{activity.user?.name || "Unknown"}</span>
                      </div>
                      <p className="text-sm">{activity.details}</p>
                      <div className="flex gap-4 mt-2 text-xs text-muted-foreground">
                        <span>{activity.resource}</span>
                        <span>{activity.ipAddress}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Pagination */}
            {total > 50 && (
              <div className="flex items-center justify-between mt-4 pt-4 border-t">
                <p className="text-sm text-muted-foreground">
                  Page {page} of {Math.ceil(total / 50)}
                </p>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>
                    Previous
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setPage(p => p + 1)} disabled={page >= Math.ceil(total / 50)}>
                    Next
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Activity Detail Modal */}
        <Dialog open={!!selectedActivity} onOpenChange={() => setSelectedActivity(null)}>
          <DialogContent className="max-w-2xl">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                {selectedActivity && getStatusIcon(selectedActivity.status)}
                Activity Details
              </DialogTitle>
            </DialogHeader>
            {selectedActivity && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <p className="text-sm font-medium text-muted-foreground">User</p>
                    <p className="text-sm font-semibold">{selectedActivity.user?.name || "Unknown"}</p>
                    <p className="text-xs text-muted-foreground">{selectedActivity.user?.email}</p>
                  </div>
                  <div>
                    <p className="text-sm font-medium text-muted-foreground">Role</p>
                    <Badge variant="outline">{selectedActivity.user?.role || "N/A"}</Badge>
                  </div>
                  <div>
                    <p className="text-sm font-medium text-muted-foreground">Action</p>
                    <Badge className={getActionColor(selectedActivity.action)}>{selectedActivity.action}</Badge>
                  </div>
                  <div>
                    <p className="text-sm font-medium text-muted-foreground">Status</p>
                    <div className="flex items-center gap-2">
                      {getStatusIcon(selectedActivity.status)}
                      <span className="text-sm capitalize">{selectedActivity.status}</span>
                    </div>
                  </div>
                  <div>
                    <p className="text-sm font-medium text-muted-foreground">Resource</p>
                    <p className="text-sm">{selectedActivity.resource}</p>
                  </div>
                  <div>
                    <p className="text-sm font-medium text-muted-foreground">IP Address</p>
                    <p className="text-sm font-mono">{selectedActivity.ipAddress}</p>
                  </div>
                  <div className="col-span-2">
                    <p className="text-sm font-medium text-muted-foreground">Timestamp</p>
                    <p className="text-sm">{formatDateTime(selectedActivity.timestamp)}</p>
                  </div>
                </div>
                <div>
                  <p className="text-sm font-medium text-muted-foreground mb-2">Details</p>
                  <div className="p-3 bg-muted rounded-md">
                    <p className="text-sm">{selectedActivity.details}</p>
                  </div>
                </div>
              </div>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </PageShell>
  );
}
