"use client";

import React, { useCallback, useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  Cell, PieChart, Pie, Legend, AreaChart, Area
} from "recharts";
import {
  Briefcase, CheckCircle2, Clock, AlertTriangle, Users,
  TrendingUp, Award, Target, Activity, RefreshCw, Loader2
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { toast } from "@/components/ui/use-toast";
import { cn } from "@/lib/utils";
import { useSocketEvent } from "@/lib/socket";
import { usePermissions } from "@/contexts/PermissionContext";
import { analyticsAPI, type AnalyticsSnapshot, type DashboardOverview } from "@/lib/api/analyticsAPI";
import { describeRequestError } from "@/lib/api/requestError";
import { formatDate, formatDateTime, formatTime } from "@/lib/format";

// Constants for styling
const COLORS = ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899"];

// Chart chrome from the theme tokens, so tooltips and grid lines stay readable in dark mode.
const TOOLTIP_STYLE: React.CSSProperties = {
  borderRadius: "12px",
  border: "1px solid hsl(var(--border-hsl))",
  backgroundColor: "hsl(var(--popover))",
  color: "hsl(var(--popover-foreground))",
  boxShadow: "0 10px 15px -3px rgb(0 0 0 / 0.1)",
};
const GRID_STROKE = "hsl(var(--border-hsl))";
const dayTick = (value: string) => formatDate(value, "dayMonth");

/**
 * Percentage change of a figure against the oldest daily snapshot in the
 * series (up to a week back). Null — and no badge — when there is no earlier
 * day to compare with or the baseline is zero, rather than a made-up number.
 */
const changeSinceStart = (
  trends: AnalyticsSnapshot[],
  current: number | undefined,
  pick: (s: AnalyticsSnapshot) => number | undefined,
): number | null => {
  if (trends.length < 2 || current === undefined) return null;
  const baseline = pick(trends[0]);
  if (!baseline) return null;
  return Math.round(((current - baseline) / baseline) * 100);
};

export default function ComprehensiveAnalytics() {
  const { hasPermission } = usePermissions();
  const canSnapshot = hasPermission("generate_reports");
  const [data, setData] = useState<DashboardOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [snapping, setSnapping] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date>(new Date());
  const [showFullReport, setShowFullReport] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);

  const fetchData = useCallback(async (silent = false) => {
    if (!silent) setRefreshing(true);
    try {
      setData(await analyticsAPI.getDashboard());
      setLastUpdated(new Date());
      setLoadError(null);
    } catch (error) {
      setLoadError(error);
      if (!silent) {
        toast({
          title: "Could not load analytics",
          description: describeRequestError(error, "Please try again."),
          variant: "destructive",
        });
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  // Both events say only that figures moved; the numbers come from the API.
  useSocketEvent("analyticsDataChanged", () => { fetchData(true); }, [fetchData], true);
  useSocketEvent("analyticsUpdate", () => { fetchData(true); }, [fetchData], true);

  const triggerSnapshot = async () => {
    setSnapping(true);
    try {
      await analyticsAPI.triggerSnapshot();
      toast({ title: "Snapshot recorded" });
      await fetchData(true);
    } catch (error) {
      toast({
        title: "Could not record a snapshot",
        description: describeRequestError(error, "Please try again in a few minutes."),
        variant: "destructive",
      });
    } finally {
      setSnapping(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-32 w-full rounded-xl" />)}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Skeleton className="h-[400px] w-full rounded-xl" />
          <Skeleton className="h-[400px] w-full rounded-xl" />
        </div>
      </div>
    );
  }

  // Nothing loaded at all: say so, rather than drawing a dashboard of zeros.
  if (!data && loadError) {
    return <ErrorState error={loadError} fallback="Could not load analytics" onRetry={() => fetchData()} />;
  }

  const current: Partial<DashboardOverview["current"]> = data?.current ?? {};
  const trends: AnalyticsSnapshot[] = data?.trends ?? [];
  const workforceTotal = current.teamMembers?.total || 0;
  const workforceActive = current.teamMembers?.active || 0;
  const activeShare = workforceTotal > 0 ? Math.round((workforceActive / workforceTotal) * 100) : 0;

  return (
    <div className="space-y-8 pb-10">
      {/* Header Section */}
      {/* Title lives in the page's PageHeader; this row is the controls only. */}
      <div className="flex flex-col md:flex-row justify-end items-start md:items-center gap-4 border-b pb-6">
        <div className="flex items-center gap-3">
          <div className="text-right hidden sm:block">
            <p className="text-xs text-muted-foreground uppercase font-bold tracking-wider">Last Updated</p>
            <p className="text-sm font-medium">{formatTime(lastUpdated)}</p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => fetchData()}
            disabled={refreshing}
            aria-label="Refresh data"
            title="Refresh data"
          >
            <RefreshCw className={cn("w-5 h-5 text-primary", refreshing && "animate-spin")} />
          </Button>
          <Button
            variant={showFullReport ? "default" : "secondary"}
            onClick={() => setShowFullReport(!showFullReport)}
          >
            <Clock className="w-4 h-4 mr-2" />
            {showFullReport ? "Summary" : "Detailed Report"}
          </Button>
          {canSnapshot && (
            <Button onClick={triggerSnapshot} disabled={snapping}>
              {snapping ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Target className="w-4 h-4 mr-2" />}
              Snapshot
            </Button>
          )}
        </div>
      </div>

      {/* KPI Overviews. Change badges compare with the oldest day in the weekly series. */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <MetricCard
          title="Active Projects"
          value={current.projects?.active || 0}
          subtitle={`${current.projects?.completed || 0} Completed`}
          icon={<Briefcase className="w-6 h-6" />}
          trend={changeSinceStart(trends, current.projects?.active, s => s.metrics?.projects?.active)}
          color="blue"
        />
        <MetricCard
          title="Pending Tasks"
          value={current.tasks?.pending || 0}
          subtitle={`${current.tasks?.overdue || 0} Overdue`}
          icon={<CheckCircle2 className="w-6 h-6" />}
          trend={changeSinceStart(trends, current.tasks?.pending, s => s.metrics?.tasks?.pending)}
          higherIsWorse
          color="amber"
          isAlert={(current.tasks?.overdue ?? 0) > 0}
        />
        <MetricCard
          title="HR Attendance"
          value={`${Math.round(current.hr?.attendanceRate || 0)}%`}
          subtitle={`${current.hr?.onLeave || 0} Team Members on leave`}
          icon={<Users className="w-6 h-6" />}
          trend={changeSinceStart(trends, current.hr?.attendanceRate, s => s.metrics?.hr?.attendanceRate)}
          color="emerald"
        />
        <MetricCard
          title="Avg Performance"
          value={(current.performance?.avgRating || 0).toFixed(1)}
          subtitle={`${current.performance?.goalsAchieved || 0} Goals achieved`}
          icon={<Award className="w-6 h-6" />}
          trend={changeSinceStart(trends, current.performance?.avgRating, s => s.metrics?.performance?.avgRating)}
          color="indigo"
        />
      </div>

      {/* Detailed Analytics Tabs */}
      <Tabs defaultValue="overview" className="space-y-6">
        <TabsList className="bg-muted/50 p-1 rounded-xl">
          <TabsTrigger value="overview" className="rounded-lg px-6">Overview</TabsTrigger>
          <TabsTrigger value="projects" className="rounded-lg px-6">Projects</TabsTrigger>
          <TabsTrigger value="tasks" className="rounded-lg px-6">Tasks</TabsTrigger>
          <TabsTrigger value="hr" className="rounded-lg px-6">HR & Workforce</TabsTrigger>
          <TabsTrigger value="performance" className="rounded-lg px-6">Performance</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <Card className="lg:col-span-2 shadow-sm hover:shadow-md transition-shadow">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <TrendingUp className="w-5 h-5 text-blue-500" />
                  Weekly Progress Trends
                </CardTitle>
                <CardDescription>Visualizing project and task completion velocity</CardDescription>
              </CardHeader>
              <CardContent className="h-[350px]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={trends}>
                    <defs>
                      <linearGradient id="colorProject" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.3}/>
                        <stop offset="95%" stopColor="#3b82f6" stopOpacity={0}/>
                      </linearGradient>
                      <linearGradient id="colorTask" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10b981" stopOpacity={0.3}/>
                        <stop offset="95%" stopColor="#10b981" stopOpacity={0}/>
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={GRID_STROKE} />
                    <XAxis
                      dataKey="timestamp"
                      tickFormatter={dayTick}
                      stroke="#94a3b8"
                      fontSize={12}
                    />
                    <YAxis stroke="#94a3b8" fontSize={12} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} labelFormatter={dayTick} />
                    <Area 
                      type="monotone" 
                      dataKey="metrics.projects.active" 
                      stroke="#3b82f6" 
                      fillOpacity={1} 
                      fill="url(#colorProject)" 
                      name="Active Projects"
                    />
                    <Area 
                      type="monotone" 
                      dataKey="metrics.tasks.completed" 
                      stroke="#10b981" 
                      fillOpacity={1} 
                      fill="url(#colorTask)" 
                      name="Tasks Completed"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card className="shadow-sm hover:shadow-md transition-shadow">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Users className="w-5 h-5 text-indigo-500" />
                  Workforce Dist.
                </CardTitle>
                <CardDescription>Departmental headcount</CardDescription>
              </CardHeader>
              <CardContent className="h-[350px] flex items-center justify-center">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={Object.entries(current.teamMembers?.byDepartment || {}).map(([name, value]) => ({ name, value }))}
                      innerRadius={80}
                      outerRadius={100}
                      paddingAngle={5}
                      dataKey="value"
                    >
                      {Object.keys(current.teamMembers?.byDepartment || {}).map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Legend verticalAlign="bottom" height={36}/>
                  </PieChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="projects">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Card className="shadow-sm">
              <CardHeader><CardTitle>Project Status Ratio</CardTitle></CardHeader>
              <CardContent className="h-[300px]">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={[
                        { name: 'Active', value: current.projects?.active || 0 },
                        { name: 'Completed', value: current.projects?.completed || 0 },
                        { name: 'On Hold', value: current.projects?.onHold || 0 },
                        { name: 'Critical', value: current.projects?.highPriority || 0 }
                      ]}
                      innerRadius={60}
                      outerRadius={80}
                      paddingAngle={5}
                      dataKey="value"
                    >
                      {COLORS.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
            <Card className="shadow-sm">
              <CardHeader><CardTitle>Avg Progress by Stage</CardTitle></CardHeader>
              <CardContent className="h-[300px] flex items-center justify-center">
                <div className="text-center">
                  <motion.div 
                    initial={{ scale: 0.5, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ type: "spring", damping: 10 }}
                    className="text-8xl font-black text-primary drop-shadow-sm"
                  >
                    {Math.round(current.projects?.avgProgress || 0)}%
                  </motion.div>
                  <p className="text-muted-foreground mt-4 font-semibold text-lg">Organizational Velocity</p>
                  <div className="w-64 h-2 bg-muted rounded-full mt-4 overflow-hidden mx-auto">
                    <motion.div 
                      initial={{ width: 0 }}
                      animate={{ width: `${current.projects?.avgProgress || 0}%` }}
                      className="h-full bg-primary"
                    />
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="tasks" className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {/* Status Distribution */}
            <Card className="lg:col-span-1 shadow-sm hover:shadow-md transition-shadow">
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <Activity className="w-5 h-5 text-blue-500" />
                  Status Distribution
                </CardTitle>
                <CardDescription>Current task lifecycle stages</CardDescription>
              </CardHeader>
              <CardContent className="h-[300px]">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={Object.entries(current.tasks?.byStatus || {}).map(([name, value]) => ({ name, value }))}
                      innerRadius={60}
                      outerRadius={80}
                      paddingAngle={5}
                      dataKey="value"
                    >
                      {Object.keys(current.tasks?.byStatus || {}).map((_, index) => (
                        <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            {/* Priority Density */}
            <Card className="lg:col-span-2 shadow-sm hover:shadow-md transition-shadow">
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <AlertTriangle className="w-5 h-5 text-amber-500" />
                  Priority Density
                </CardTitle>
                <CardDescription>Workload concentration by importance</CardDescription>
              </CardHeader>
              <CardContent className="h-[300px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={Object.entries(current.tasks?.byPriority || {}).map(([name, value]) => ({ name, value }))}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={GRID_STROKE} />
                    <XAxis dataKey="name" fontSize={12} stroke="#94a3b8" />
                    <YAxis fontSize={12} stroke="#94a3b8" />
                    <Tooltip cursor={{ fill: "hsl(var(--muted))" }} contentStyle={TOOLTIP_STYLE} />
                    <Bar dataKey="value" fill="#3b82f6" radius={[4, 4, 0, 0]} name="Task Count">
                      {Object.keys(current.tasks?.byPriority || {}).map((_, index) => (
                        <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            {/* Delay Analysis */}
            <Card className="lg:col-span-1 shadow-sm hover:shadow-md transition-shadow bg-muted/40">
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <Clock className="w-5 h-5 text-warning" />
                  Delay Analysis
                </CardTitle>
                <CardDescription>Average time past deadline</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col items-center justify-center py-6">
                <div className="text-4xl font-bold text-warning mb-1">
                  {current.tasks?.avgDelayHours ? current.tasks.avgDelayHours.toFixed(1) : '0.0'}<small className="text-sm ml-1 text-muted-foreground">hrs</small>
                </div>
                <p className="text-sm text-muted-foreground text-center">Average Delay per Task</p>
                <div className="mt-6 w-full space-y-3">
                  <div className="flex justify-between text-xs">
                    <span>Tasks with Delay</span>
                    <span className="font-semibold text-warning">{current.tasks?.delayedTaskCount || 0}</span>
                  </div>
                  <Progress value={(current.tasks?.total || 0) > 0 ? ((current.tasks?.delayedTaskCount || 0) / (current.tasks?.total || 1)) * 100 : 0} className="h-1.5 bg-muted" />
                </div>
              </CardContent>
            </Card>

            {/* Completion Velocity */}
            <Card className="lg:col-span-2 shadow-sm hover:shadow-md transition-shadow">
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <TrendingUp className="w-5 h-5 text-emerald-500" />
                  Completion Velocity
                </CardTitle>
                <CardDescription>Rate of task resolution over time</CardDescription>
              </CardHeader>
              <CardContent className="h-[300px]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={trends}>
                    <defs>
                      <linearGradient id="colorCompleted" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10b981" stopOpacity={0.2}/>
                        <stop offset="95%" stopColor="#10b981" stopOpacity={0}/>
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={GRID_STROKE} />
                    <XAxis
                      dataKey="timestamp"
                      tickFormatter={dayTick}
                      stroke="#94a3b8"
                      fontSize={12}
                    />
                    <YAxis stroke="#94a3b8" fontSize={12} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} labelFormatter={dayTick} />
                    <Area 
                      type="monotone" 
                      dataKey="metrics.tasks.completed" 
                      stroke="#10b981" 
                      strokeWidth={3}
                      fillOpacity={1} 
                      fill="url(#colorCompleted)" 
                      name="Tasks Completed" 
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="hr" className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <Card className="md:col-span-2">
              <CardHeader><CardTitle>Attendance & Absence Trends</CardTitle></CardHeader>
              <CardContent className="h-[350px]">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trends}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={GRID_STROKE} />
                    <XAxis dataKey="timestamp" tickFormatter={dayTick} />
                    <YAxis />
                    <Tooltip contentStyle={TOOLTIP_STYLE} labelFormatter={dayTick} />
                    <Legend />
                    <Line type="monotone" dataKey="metrics.hr.attendanceRate" stroke="#10b981" strokeWidth={3} name="Attendance %" />
                    <Line type="monotone" dataKey="metrics.hr.onLeave" stroke="#ef4444" strokeWidth={3} name="On Absence" />
                  </LineChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>HR Health</CardTitle></CardHeader>
              <CardContent className="space-y-6">
                <div className="flex justify-between items-center border-b pb-4">
                  <span className="text-muted-foreground font-medium">SOS Requests</span>
                  <Badge variant={(current.hr?.sosRequests ?? 0) > 0 ? "destructive" : "secondary"}>
                    {current.hr?.sosRequests || 0} Active
                  </Badge>
                </div>
                <div className="flex justify-between items-center border-b pb-4">
                  <span className="text-muted-foreground font-medium">Pending Absences</span>
                  <span className="font-bold text-xl">{current.hr?.leaveRequestsPending || 0}</span>
                </div>
                <div className="pt-4">
                  <p className="text-sm text-muted-foreground mb-2">
                    Active Workforce ({workforceActive} of {workforceTotal})
                  </p>
                  <div className="flex items-center gap-4">
                    <Progress value={activeShare} className="flex-1 h-3" />
                    <span className="font-bold text-sm">{activeShare}%</span>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="performance" className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Card>
              <CardHeader><CardTitle>Goal Achievement Rate</CardTitle></CardHeader>
              <CardContent className="h-[300px]">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={[
                        { name: 'Achieved', value: current.performance?.goalsAchieved || 0 },
                        { name: 'In Progress', value: current.performance?.activeGoals || 0 }
                      ]}
                      innerRadius={70}
                      outerRadius={90}
                      dataKey="value"
                    >
                      <Cell fill="#10b981" />
                      <Cell fill="#3b82f6" />
                    </Pie>
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>Avg Rating Trend</CardTitle></CardHeader>
              <CardContent className="h-[300px]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={trends}>
                    <XAxis dataKey="timestamp" tickFormatter={dayTick} />
                    <YAxis domain={[0, 5]} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} labelFormatter={dayTick} />
                    <Area type="monotone" dataKey="metrics.performance.avgRating" stroke="#8b5cf6" fill="#8b5cf6" fillOpacity={0.1} name="Avg Rating" />
                  </AreaChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>

      {/* Expandable Report Content */}
      <AnimatePresence>
        {showFullReport && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            <Card className="mt-8 border-2 border-border shadow-2xl">
              <CardHeader className="bg-muted/50">
                <div className="flex justify-between items-center">
                  <div>
                    <CardTitle className="text-2xl font-bold">Executive Analytics Summary</CardTitle>
                    <CardDescription>Comprehensive metrics consolidated for organizational review</CardDescription>
                  </div>
                  <Badge variant="outline" className="bg-card border-info text-info px-3 py-1">
                    System Snapshot: {formatDateTime(lastUpdated)}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="p-8">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-12">
                  <ReportSection title="Project Health & Progress" icon={<Briefcase className="w-5 h-5 text-blue-500" />}>
                    <ReportItem label="Total Registered Projects" value={current.projects?.total || 0} />
                    <ReportItem label="Active Execution" value={current.projects?.active || 0} />
                    <ReportItem label="Average Organizational Progress" value={`${Math.round(current.projects?.avgProgress || 0)}%`} />
                    <ReportItem label="Critical/High Priority" value={current.projects?.highPriority || 0} color="red" />
                  </ReportSection>

                  <ReportSection title="Task & Operational Efficiency" icon={<CheckCircle2 className="w-5 h-5 text-emerald-500" />}>
                    <ReportItem label="Total Ongoing Tasks" value={current.tasks?.total || 0} />
                    <ReportItem label="In Progress / Pending" value={current.tasks?.pending || 0} />
                    <ReportItem label="High/Critical Priority Tasks" value={current.tasks?.byPriority?.high || 0} color={(current.tasks?.byPriority?.high ?? 0) > 0 ? "red" : "default"} />
                    <ReportItem label="Overdue Milestones" value={current.tasks?.overdue || 0} color={(current.tasks?.overdue ?? 0) > 0 ? "red" : "default"} />
                    <ReportItem label="Global Completion Rate" value={`${Math.round(((current.tasks?.completed || 0) / (current.tasks?.total || 1)) * 100)}%`} />
                  </ReportSection>

                  <ReportSection title="Workforce & HR Metrics" icon={<Users className="w-5 h-5 text-indigo-500" />}>
                    <ReportItem label="Active Workforce" value={workforceActive} />
                    <ReportItem label="Attendance Compliance" value={`${Math.round(current.hr?.attendanceRate || 0)}%`} />
                    <ReportItem label="Team Members on Absence" value={current.hr?.onLeave || 0} />
                    <ReportItem label="SOS Emergency Requests" value={current.hr?.sosRequests || 0} color={(current.hr?.sosRequests ?? 0) > 0 ? "red" : "default"} />
                  </ReportSection>

                  <ReportSection title="Organizational Performance" icon={<Award className="w-5 h-5 text-amber-500" />}>
                    <ReportItem label="Global Performance Rating" value={(current.performance?.avgRating || 0).toFixed(2)} />
                    <ReportItem label="Total Corporate Goals" value={(current.performance?.activeGoals || 0) + (current.performance?.goalsAchieved || 0)} />
                    <ReportItem label="Goals Successfully Achieved" value={current.performance?.goalsAchieved || 0} color="emerald" />
                    <ReportItem label="Performance Reviews Done" value={current.performance?.reviewsCompleted || 0} />
                  </ReportSection>
                </div>

                <div className="mt-12 pt-8 border-t text-center text-muted-foreground text-sm italic">
                  * All data above is calculated in real-time from the Karyam operational core.
                </div>
              </CardContent>
            </Card>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function ReportSection({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 pb-2 border-b">
        {icon}
        <h4 className="font-bold text-foreground uppercase tracking-widest text-xs">{title}</h4>
      </div>
      <div className="space-y-3">
        {children}
      </div>
    </div>
  );
}

type ReportTone = "red" | "emerald" | "default";

function ReportItem({ label, value, color }: { label: string; value: React.ReactNode; color?: ReportTone }) {
  const colorMap: Record<ReportTone, string> = {
    red: "text-error font-black",
    emerald: "text-success font-black",
    default: "text-foreground font-bold"
  };

  return (
    <div className="flex justify-between items-center text-sm">
      <span className="text-muted-foreground font-medium">{label}</span>
      <span className={cn(colorMap[color || "default"])}>{value}</span>
    </div>
  );
}

type MetricColor = "blue" | "amber" | "emerald" | "indigo";

interface MetricCardProps {
  title: string;
  value: React.ReactNode;
  subtitle: string;
  icon: React.ReactNode;
  trend: number | null;
  higherIsWorse?: boolean;
  color: MetricColor;
  isAlert?: boolean;
}

function MetricCard({ title, value, subtitle, icon, trend, higherIsWorse, color, isAlert }: MetricCardProps) {
  const hasTrend = typeof trend === "number";
  const good = hasTrend && (higherIsWorse ? trend <= 0 : trend >= 0);
  const colors: Record<MetricColor, string> = {
    blue: "from-blue-500 to-blue-600 shadow-blue-500/10 text-blue-600",
    amber: "from-amber-500 to-amber-600 shadow-amber-500/10 text-amber-600",
    emerald: "from-emerald-500 to-emerald-600 shadow-emerald-500/10 text-emerald-600",
    indigo: "from-indigo-500 to-indigo-600 shadow-indigo-500/10 text-indigo-600",
  };

  return (
    <motion.div
      whileHover={{ y: -5 }}
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className={cn(
        "bg-card border rounded-2xl p-6 shadow-sm flex flex-col justify-between h-full relative overflow-hidden",
        isAlert && "border-error bg-error-subtle"
      )}
    >
      <div className="flex justify-between items-start mb-4">
        <div className={cn("p-3 rounded-xl bg-muted/50", colors[color])}>
          {icon}
        </div>
        {hasTrend && (
          <div
            className={cn(
              "flex items-center gap-1 text-xs font-bold px-2 py-1 rounded-full",
              good ? "bg-success-subtle text-success" : "bg-error-subtle text-error"
            )}
            title="Change since the oldest day in the last week of daily snapshots"
          >
            {trend > 0 ? "+" : ""}{trend}%
          </div>
        )}
      </div>
      
      <div>
        <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-tight">{title}</h3>
        <div className="text-3xl font-bold mt-1 tracking-tight">{value}</div>
        <p className="text-sm text-muted-foreground mt-2 font-medium flex items-center gap-1">
          {isAlert && <AlertTriangle className="w-3 h-3 text-error" aria-hidden="true" />}
          {subtitle}
        </p>
      </div>

      <div className={cn(
        "absolute -right-6 -bottom-6 w-24 h-24 rounded-full bg-gradient-to-br opacity-5",
        colors[color]
      )} />
    </motion.div>
  );
}
