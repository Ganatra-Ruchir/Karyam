"use client";

import React, { useCallback, useEffect, useState } from "react";
import type { DateRange } from "react-day-picker";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Download, BarChart3, PieChart, TrendingUp, Users, Loader2 } from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart as RechartsPieChart, Pie, Cell } from "recharts";
import { reportsAPI } from "@/lib/api/reportsAPI";
import { formatRupees } from "@/lib/api/projectsAPI";
import { describeRequestError } from "@/lib/api/requestError";
import { usePermissions } from "@/contexts/PermissionContext";
import DateRangePicker, { toDayParam } from "@/components/analytics/DateRangePicker";
import { toast } from "@/components/ui/use-toast";

interface ProjectReportData {
  statusBreakdown: Array<{
    status: string;
    count: number;
    /** Absent unless the caller holds view_project_finance. */
    totalBudget?: number;
    spentBudget?: number;
  }>;
  progress: {
    avgProgress: number;
    totalProjects: number;
    completedProjects: number;
  };
  financeVisible?: boolean;
}

interface TaskReportData {
  statusBreakdown: Array<{
    status: string;
    count: number;
    totalEstimated: number;
    totalActual: number;
  }>;
  priorityBreakdown: Array<{
    priority: string;
    count: number;
  }>;
  overdueTasks: number;
}

interface TeamProductivityData {
  userId: string;
  name: string;
  totalTasks: number;
  completedTasks: number;
  completionRate: number;
  efficiency: number;
}

const COLORS = ['#0088FE', '#00C49F', '#FFBB28', '#FF8042', '#8884D8'];

const ProjectReports: React.FC = () => {
  const { hasPermission } = usePermissions();
  const canExport = hasPermission("export_reports");
  const [projectReports, setProjectReports] = useState<ProjectReportData | null>(null);
  const [taskReports, setTaskReports] = useState<TaskReportData | null>(null);
  const [teamProductivity, setTeamProductivity] = useState<TeamProductivityData[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [dateRange, setDateRange] = useState<DateRange | undefined>(undefined);

  // Whole calendar days; the server reads them in the organisation's time zone
  // with both ends inclusive. A single picked day is a one-day range.
  const from = toDayParam(dateRange?.from);
  const to = toDayParam(dateRange?.to ?? dateRange?.from);

  const fetchReports = useCallback(async () => {
    setLoading(true);
    try {
      const [projectData, taskData, productivityData] = await Promise.all([
        reportsAPI.getProjectReports(from, to),
        reportsAPI.getTaskReports(from, to),
        reportsAPI.getTeamProductivity(from, to),
      ]);

      setProjectReports(projectData.data);
      setTaskReports(taskData.data);
      setTeamProductivity(Array.isArray(productivityData.data) ? productivityData.data : []);
    } catch (error) {
      toast({
        title: "Could not load reports",
        description: describeRequestError(error, "Please try again."),
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => {
    fetchReports();
  }, [fetchReports]);

  const handleExport = async () => {
    setExporting(true);
    try {
      await reportsAPI.exportProjectReport(from, to);
    } catch (error) {
      toast({
        title: "Export failed",
        description: describeRequestError(error, "The report could not be downloaded."),
        variant: "destructive",
      });
    } finally {
      setExporting(false);
    }
  };

  const financeVisible = !!projectReports?.financeVisible;

  return (
    <div className="space-y-6">
      {/* Title lives in the page's PageHeader; this row is the controls only. */}
      <div className="flex flex-col sm:flex-row justify-end items-stretch sm:items-center gap-2">
        <DateRangePicker value={dateRange} onChange={setDateRange} />
        {canExport && (
          <Button onClick={handleExport} disabled={exporting}>
            {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
            Export CSV
          </Button>
        )}
      </div>

      {loading && !projectReports ? (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
          {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-24 w-full rounded-xl" />)}
        </div>
      ) : (
        <>
          {/* Project Overview */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
            <Card>
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-muted-foreground">Total Projects</p>
                    <p className="text-2xl font-bold">{projectReports?.progress.totalProjects || 0}</p>
                  </div>
                  <BarChart3 className="h-8 w-8 text-primary" />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-muted-foreground">Completed</p>
                    <p className="text-2xl font-bold">{projectReports?.progress.completedProjects || 0}</p>
                  </div>
                  <TrendingUp className="h-8 w-8 text-success" />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-muted-foreground">Avg Progress</p>
                    <p className="text-2xl font-bold">{Math.round(projectReports?.progress.avgProgress || 0)}%</p>
                  </div>
                  <PieChart className="h-8 w-8 text-warning" />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-muted-foreground">Overdue Tasks</p>
                    <p className="text-2xl font-bold">{taskReports?.overdueTasks || 0}</p>
                  </div>
                  <Users className="h-8 w-8 text-error" />
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Charts Row */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle>Project Status Distribution</CardTitle>
              </CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={300}>
                  <BarChart data={projectReports?.statusBreakdown || []}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="status" />
                    <YAxis allowDecimals={false} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#8884d8" />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Task Priority Breakdown</CardTitle>
              </CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={300}>
                  <RechartsPieChart>
                    <Pie
                      data={taskReports?.priorityBreakdown || []}
                      cx="50%"
                      cy="50%"
                      labelLine={false}
                      label={({ priority, count }) => `${priority}: ${count}`}
                      outerRadius={80}
                      fill="#8884d8"
                      dataKey="count"
                    >
                      {(taskReports?.priorityBreakdown || []).map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                  </RechartsPieChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Task Status Overview</CardTitle>
            </CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={taskReports?.statusBreakdown || []}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="status" />
                  <YAxis allowDecimals={false} />
                  <Tooltip />
                  <Bar dataKey="count" fill="#82ca9d" />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Team Productivity</CardTitle>
            </CardHeader>
            <CardContent>
              {teamProductivity.length === 0 ? (
                <p className="text-sm text-muted-foreground">No assigned tasks in this period.</p>
              ) : (
                <div className="space-y-4">
                  {teamProductivity.map((member) => (
                    <div key={member.userId} className="flex items-center justify-between p-4 border border-border rounded-lg">
                      <div>
                        <h4 className="font-medium">{member.name || "Team member"}</h4>
                        <p className="text-sm text-muted-foreground">
                          {member.completedTasks}/{member.totalTasks} tasks completed
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-medium">{Math.round(member.completionRate)}% completion</p>
                        <p className="text-sm text-muted-foreground">{Math.round(member.efficiency)}% efficiency</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Budgets are sent only to holders of view_project_finance. */}
          {financeVisible && projectReports?.statusBreakdown && (
            <Card>
              <CardHeader>
                <CardTitle>Budget Overview</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {projectReports.statusBreakdown.map((status) => (
                    <div key={status.status} className="flex items-center justify-between p-4 border border-border rounded-lg">
                      <div>
                        <h4 className="font-medium capitalize">{status.status} Projects</h4>
                        <p className="text-sm text-muted-foreground">{status.count} projects</p>
                      </div>
                      <div className="text-right">
                        <p className="font-medium">{formatRupees(status.totalBudget)} allocated</p>
                        <p className="text-sm text-muted-foreground">{formatRupees(status.spentBudget)} spent</p>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
};

export default ProjectReports;
