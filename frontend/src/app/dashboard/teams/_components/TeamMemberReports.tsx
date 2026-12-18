"use client";

import React, { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { toast } from "@/components/ui/use-toast";
import { BarChart3 } from "lucide-react";
import teamMemberReportAPI from "@/lib/api/teamMemberReportAPI";
import { TEAM_MEMBER_FIELDS } from "@/lib/api/teamMembersAPI";
import EmptyState from "@/components/shared/EmptyState";
import { formatINR, todayInputValue } from "@/lib/format";
import { getErrorMessage } from "@/lib/errorHandler";

export default function TeamMemberReports() {
  const [reportData, setReportData] = useState<any[]>([]);
  const [departmentSummary, setDepartmentSummary] = useState<any[]>([]);
  // The backend withholds `salary` / `avgSalary` from viewers who lack
  // `view_salaries`, so the column is driven by what actually came back rather
  // than rendered as a zero.
  const showSalary = reportData.some((r: any) => r?.teamMember?.salary !== undefined);
  const showAvgSalary = departmentSummary.some((d: any) => d?.avgSalary !== undefined);
  const [attendanceSummary, setAttendanceSummary] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState({
    // First of this month and today, as org-zone calendar dates.
    startDate: `${todayInputValue().slice(0, 8)}01`,
    endDate: todayInputValue(),
    department: "",
  });

  useEffect(() => {
    fetchReports();
  }, [filters]);

  const fetchReports = async () => {
    try {
      setLoading(true);
      const [report, deptSummary, attSummary] = await Promise.all([
        teamMemberReportAPI.getTeamMemberReport(filters),
        teamMemberReportAPI.getDepartmentSummary(),
        teamMemberReportAPI.getAttendanceSummary(
          (new Date().getMonth() + 1).toString(),
          new Date().getFullYear().toString()
        ),
      ]);
      setReportData(report);
      setDepartmentSummary(deptSummary);
      setAttendanceSummary(attSummary);
    } catch (error) {
      toast({ title: "Error", description: getErrorMessage(error, "Failed to fetch reports."), variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Filters */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Team Reports & Analytics</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <Label htmlFor="startDate">Start Date</Label>
              <Input
                id="startDate"
                type="date"
                value={filters.startDate}
                onChange={(e) => setFilters({ ...filters, startDate: e.target.value })}
              />
            </div>
            <div>
              <Label htmlFor="endDate">End Date</Label>
              <Input
                id="endDate"
                type="date"
                value={filters.endDate}
                onChange={(e) => setFilters({ ...filters, endDate: e.target.value })}
              />
            </div>
            <div>
              <Label htmlFor="department">Field</Label>
              <Select
                value={filters.department || "all"}
                onValueChange={(value) =>
                  setFilters({ ...filters, department: value === "all" ? "" : value })
                }
              >
                <SelectTrigger id="department">
                  <SelectValue placeholder="All fields" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All fields</SelectItem>
                  {TEAM_MEMBER_FIELDS.map(f => (
                    <SelectItem key={f} value={f}>{f}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Department Summary</CardTitle>
          </CardHeader>
          <CardContent>
            {departmentSummary.length > 0 ? (
              <div className="space-y-2">
                {departmentSummary.map((dept: any) => (
                  <div
                    key={dept._id}
                    className="flex items-center justify-between p-3 rounded-lg border border-border"
                  >
                    <div>
                      <p className="font-medium text-sm text-foreground">{dept._id}</p>
                      <p className="text-xs text-muted-foreground">{dept.count} team members</p>
                    </div>
                    {showAvgSalary && (
                      <p className="font-semibold text-sm text-foreground">
                        {formatINR(Math.round(dept.avgSalary ?? 0))}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-center text-muted-foreground py-8 text-sm">No data available</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Attendance Summary</CardTitle>
          </CardHeader>
          <CardContent>
            {attendanceSummary.length > 0 ? (
              <div className="space-y-2">
                {attendanceSummary.map((att: any) => (
                  <div
                    key={att._id}
                    className="flex items-center justify-between p-3 rounded-lg border border-border"
                  >
                    <div>
                      <p className="font-medium text-sm text-foreground capitalize">{att._id}</p>
                      <p className="text-xs text-muted-foreground">{att.count} days</p>
                    </div>
                    <p className="font-semibold text-sm text-foreground">
                      {Math.round(att.totalHours)}h
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-center text-muted-foreground py-8 text-sm">No data available</p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Report Table */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Team Performance Report</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="space-y-3">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-12 rounded bg-muted animate-pulse" />
              ))}
            </div>
          ) : reportData.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full" role="grid">
                <thead>
                  <tr className="border-b border-border">
                    <th className="text-left p-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                      Team Member
                    </th>
                    <th className="text-left p-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                      Department
                    </th>
                    <th className="text-left p-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                      Attendance
                    </th>
                    <th className="text-left p-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                      Hours
                    </th>
                    <th className="text-left p-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                      Absences
                    </th>
                    {showSalary && (
                      <th className="text-left p-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                        Salary
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {reportData.map((emp: any) => (
                    <tr
                      key={emp.teamMember._id}
                      className="border-b border-border transition-colors hover:bg-muted/50"
                    >
                      <td className="p-3">
                        <div>
                          <p className="font-medium text-sm text-foreground">{emp.teamMember.name}</p>
                          <p className="text-xs text-muted-foreground font-mono">
                            {emp.teamMember.teamMemberId}
                          </p>
                        </div>
                      </td>
                      <td className="p-3 text-sm text-muted-foreground">
                        {emp.teamMember.department}
                      </td>
                      <td className="p-3">
                        <div className="text-sm">
                          <p className="text-foreground">
                            {emp.attendance.presentDays}/{emp.attendance.totalDays} days
                          </p>
                          {emp.attendance.lateDays > 0 && (
                            <p className="text-xs text-warning">{emp.attendance.lateDays} late</p>
                          )}
                        </div>
                      </td>
                      <td className="p-3 text-sm text-foreground">
                        {Math.round(emp.attendance.totalHours)}h
                      </td>
                      <td className="p-3 text-sm text-foreground">
                        {emp.leaves.totalLeaves} days
                      </td>
                      {showSalary && (
                        <td className="p-3 text-sm font-medium text-foreground">
                          {formatINR(emp.teamMember.salary ?? 0)}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              icon={BarChart3}
              title="No report data"
              description="Adjust the date range or department filter to see results."
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
