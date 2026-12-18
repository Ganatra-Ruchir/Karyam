"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/error-state";
import { User, Users } from "lucide-react";
import { attendanceAPI } from "@/lib/api/attendanceAPI";
import { describeRequestError } from "@/lib/api/requestError";
import { formatTime } from "@/lib/format";

/** One row of GET /attendance/today-stats: `teamMember` is populated with names. */
interface TodayRecord {
  _id: string;
  status: string;
  checkIn?: string;
  teamMember?: { firstName?: string; lastName?: string; teamMemberId?: string } | null;
}

const memberName = (record: TodayRecord): string => {
  const name = `${record.teamMember?.firstName ?? ""} ${record.teamMember?.lastName ?? ""}`.trim();
  // A populated ref is null when the team member record has since been removed.
  return name || "Removed team member";
};

/**
 * Who is in today, for the Admin dashboard.
 *
 * Approvals and project health used to sit here too. Approvals moved to the
 * Pending Approvals card, which covers every queue rather than absences alone —
 * two cards answering the same question was how the absence count came to be
 * the only one anybody saw. Project health was dropped.
 *
 * It fetches its own data so the member dashboard never issues these org-wide
 * queries at all — they would 403 for anyone without the permissions anyway.
 */
export default function AdminOverview() {
  const [records, setRecords] = useState<TodayRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const stats = await attendanceAPI.getTodayStats();
      setRecords(Array.isArray(stats?.attendanceRecords) ? stats.attendanceRecords : []);
    } catch (err) {
      setRecords([]);
      setError(describeRequestError(err, "Today's attendance could not be loaded."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const groups = [
    { label: "Present", color: "text-success", bg: "bg-success-subtle", items: records.filter(r => r.status === "present") },
    { label: "Late", color: "text-warning", bg: "bg-warning-subtle", items: records.filter(r => r.status === "late") },
    { label: "Absent", color: "text-error", bg: "bg-error-subtle", items: records.filter(r => r.status === "absent") },
    { label: "Left early", color: "text-warning", bg: "bg-warning-subtle", items: records.filter(r => r.status === "early_departure") },
  ];

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Users className="h-4 w-4 text-primary" aria-hidden="true" />
            Team Attendance Today
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="space-y-2">
              {[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-8 w-full" />)}
            </div>
          ) : error ? (
            <ErrorState compact message={error} onRetry={load} />
          ) : records.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-3">No attendance records for today</p>
          ) : (
            <div className="space-y-4">
              {groups.map(({ label, color, bg, items }) => items.length > 0 && (
                <div key={label}>
                  <div className={`text-xs font-semibold uppercase tracking-wide ${color} mb-2`}>
                    {label} ({items.length})
                  </div>
                  <div className="space-y-1">
                    {items.map((r) => (
                      <div key={r._id} className={`flex items-center justify-between px-3 py-1.5 rounded-lg ${bg}`}>
                        <div className="flex items-center gap-2">
                          <div className="h-6 w-6 rounded-full bg-muted flex items-center justify-center flex-shrink-0">
                            <User className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                          </div>
                          <span className="text-sm">{memberName(r)}</span>
                        </div>
                        <span className="text-xs text-muted-foreground">
                          {formatTime(r.checkIn)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
