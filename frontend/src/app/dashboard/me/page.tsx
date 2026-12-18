//path: frontend\src\app\dashboard\page.tsx

"use client";

import React, { useState, useEffect, useRef, useCallback, memo, useMemo } from "react";
import { useRouter } from "next/navigation";
import { useAuth, UserRole } from "@/contexts/AuthContext";
import { usePermissions } from "@/contexts/PermissionContext";
import {
  scoreBand,
  improvementBand,
  formatImprovement,
  formatDaysOverdue,
  TONE_TEXT_CLASS,
  resolveScore,
} from "@/lib/performanceBands";
import ErrorBoundary from "@/components/ErrorBoundary";
import DashboardHeader from "@/components/Dashboard/DashboardHeader";
import { PageShell } from "@/components/shared/PageShell";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { 
  BarChart4, 
  ShieldCheck, 
  UserCog,
  Settings,
  RefreshCw,
  Wifi,
  WifiOff,
  AlertCircle,
  CheckCircle2,
  Clock,
  CalendarOff,
  FolderKanban,
  ListTodo,
  User,
  Users,
  TrendingDown,
  AlertTriangle,
  Trophy
} from "lucide-react";
import { toast } from "@/components/ui/use-toast";
import { getErrorMessage } from "@/lib/errorHandler";
import { formatDate, formatTime, todayInputValue } from "@/lib/format";
import { initializeSocket, getSocket } from "@/lib/socket";
import { projectsAPI } from "@/lib/api/projectsAPI";
import { tasksAPI } from "@/lib/api/tasksAPI";
import { leaveAPI } from "@/lib/api/leaveAPI";
import { attendanceAPI } from "@/lib/api/attendanceAPI";
import api from "@/lib/api";
import MarkAttendance from "@/components/MarkAttendance";
import MyPerformanceOverview from "@/components/Dashboard/MyPerformanceOverview";
import { attendanceRateFor } from "@/lib/attendanceDays";
import Link from "next/link";
import { championAPI, feedbackAPI } from "@/lib/api/feedbackAPI";
import CompetitionLeaderboard from "@/components/Dashboard/CompetitionLeaderboard";

// ── Champion of the Month inline component ──────────────────────────────────
const CHAMP_MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const CHAMP_YEARS = Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - i);
const CHAMP_STATUS_COLORS: Record<string, string> = {
  pending: 'bg-warning-subtle text-warning',
  approved: 'bg-info-subtle text-info',
  rejected: 'bg-error-subtle text-error',
  announced: 'bg-success-subtle text-success',
};

function ChampionTabContent({ canManage }: { canManage: boolean }) {
  const { hasPermission: hasPerm } = usePermissions();
  // Bands for everyone; the raw percentage is the privileged extra. This matters
  // most here, where the scores on show belong to other people.
  const canSeeMetricPercentages = hasPerm('view_team_member_performance_metrics');
  // Through `resolveScore`, so a figure the server had nothing to compute reads
  // as the starting baseline rather than "undefined%".
  const metricText = (v: number | null | undefined) =>
    (canSeeMetricPercentages ? `${resolveScore(v)}%` : scoreBand(v).label);
  const metricClass = (v: number | null | undefined) => TONE_TEXT_CLASS[scoreBand(v).tone];
  const [month, setMonth] = useState(new Date().getMonth() + 1);
  const [year, setYear] = useState(new Date().getFullYear());
  const [scores, setScores] = useState<any[]>([]);
  const [champions, setChampions] = useState<any[]>([]);
  const [announced, setAnnounced] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [scoresData, announcedData] = await Promise.all([
        championAPI.getScores(year, month),
        championAPI.getAnnounced(),
      ]);
      setScores(scoresData.scores || []);
      setAnnounced(announcedData);
      if (canManage) {
        const noms = await championAPI.getAll();
        setChampions(noms);
      }
    } catch (e) {
      toast({ title: 'Champion scores could not be loaded', description: getErrorMessage(e, 'Try again in a moment'), variant: 'destructive' });
    }
    finally { setLoading(false); }
  }, [year, month, canManage]);

  useEffect(() => { load(); }, [load]);

  const handleNominate = async () => {
    setLoading(true);
    try {
      await championAPI.nominate(month, year);
      toast({ title: 'Nominated!', description: 'Top scorer nominated and sent for review.' });
      load();
    } catch (e) {
      toast({ title: 'Error', description: getErrorMessage(e, 'Nomination failed'), variant: 'destructive' });
    } finally { setLoading(false); }
  };

  const handleReview = async (id: string, action: 'approve' | 'reject') => {
    setLoading(true);
    try {
      await championAPI.review(id, action, action === 'reject' ? rejectReason : undefined);
      toast({ title: action === 'approve' ? 'Approved!' : 'Rejected', description: `Record ${action}d.` });
      setRejectingId(null); setRejectReason('');
      load();
    } catch (e) {
      toast({ title: 'Error', description: getErrorMessage(e, 'The review could not be saved'), variant: 'destructive' });
    } finally { setLoading(false); }
  };

  const handleAnnounce = async (id: string) => {
    setLoading(true);
    try {
      await championAPI.announce(id);
      toast({ title: '🏆 Announced!', description: 'Champion announced to all team members!' });
      load();
    } catch (e) {
      toast({ title: 'Error', description: getErrorMessage(e, 'The champion could not be announced'), variant: 'destructive' });
    } finally { setLoading(false); }
  };

  const monthName = CHAMP_MONTHS[month - 1];

  return (
    <div className="space-y-6">
      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <Trophy className="w-5 h-5 text-yellow-500" />Champion of the Month
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={String(month)} onValueChange={v => setMonth(Number(v))}>
            <SelectTrigger className="w-32" aria-label="Month"><SelectValue /></SelectTrigger>
            <SelectContent>{CHAMP_MONTHS.map((m, i) => <SelectItem key={i} value={String(i+1)}>{m}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={String(year)} onValueChange={v => setYear(Number(v))}>
            <SelectTrigger className="w-24" aria-label="Year"><SelectValue /></SelectTrigger>
            <SelectContent>{CHAMP_YEARS.map(y => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}</SelectContent>
          </Select>
          <Button size="sm" onClick={load} disabled={loading} variant="outline">
            <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />{loading ? 'Loading...' : 'Load'}
          </Button>
          {canManage && (
            <Button size="sm" onClick={handleNominate} disabled={loading} className="bg-yellow-500 hover:bg-yellow-600 text-white">
              <Trophy className="w-3.5 h-3.5 mr-1.5" />Auto-Nominate
            </Button>
          )}
        </div>
      </div>

      {/* Announced Champions */}
      {announced.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {announced.map((c: any) => {
            const mn = CHAMP_MONTHS[c.month - 1] ?? '';
            return (
              <Card key={c._id} className="border-2 border-yellow-400 bg-gradient-to-br from-yellow-50 to-amber-50 dark:from-yellow-950 dark:to-amber-950">
                <CardContent className="pt-5 pb-4">
                  <div className="flex items-center gap-3 mb-3">
                    <div className="bg-yellow-400 rounded-full p-2 flex-shrink-0"><Trophy className="w-5 h-5 text-white" /></div>
                    <div className="min-w-0">
                      <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">{mn} {c.year}</p>
                      <p className="font-bold text-lg leading-tight truncate">{c.teamMember?.firstName} {c.teamMember?.lastName}</p>
                    </div>
                  </div>
                  <p className="text-sm text-muted-foreground mb-3">{c.teamMember?.department} · {c.teamMember?.position}</p>
                  <div className="grid grid-cols-2 gap-2 text-xs mb-3">
                    {[['Consistency', c.scores.consistencyScore],['Quality', c.scores.qualityScore],['Punctuality', c.scores.punctualityScore],['Regularity', c.scores.regularityScore]].map(([label, val]) => (
                      <div key={String(label)} className="bg-white/60 dark:bg-black/20 rounded px-2 py-1">
                        <span className="text-muted-foreground">{label}</span>
                        <span className={`float-right font-semibold ${metricClass(Number(val))}`}>{metricText(Number(val))}</span>
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center justify-between border-t pt-2">
                    <span className="text-xs text-muted-foreground">Composite Score</span>
                    <span className="text-xl font-black text-yellow-600">{metricText(c.scores.compositeScore)}</span>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* All Scores Table */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold">Team Member Scores — {monthName} {year}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {scores.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-xs text-muted-foreground">
                    <th className="px-4 py-2 text-left w-10">#</th>
                    <th className="px-4 py-2 text-left">Team Member</th>
                    <th className="px-4 py-2 text-right">Consistency</th>
                    <th className="px-4 py-2 text-right">Quality</th>
                    <th className="px-4 py-2 text-right">Punctuality</th>
                    <th className="px-4 py-2 text-right">Regularity</th>
                    <th className="px-4 py-2 text-right">Improvement</th>
                    <th className="px-4 py-2 text-right">Composite</th>
                    <th className="px-4 py-2 text-right">Tasks</th>
                  </tr>
                </thead>
                <tbody>
                  {scores.map((s: any, i: number) => (
                    <tr key={String(s.userId)} className={`border-b last:border-0 ${i === 0 ? 'bg-yellow-50/50 dark:bg-yellow-950/20' : 'hover:bg-muted/30'}`}>
                      <td className="px-4 py-2">
                        {i === 0 ? <span className="flex items-center gap-1 font-bold text-yellow-600"><Trophy className="w-3.5 h-3.5" />1</span>
                          : i === 1 ? <span className="font-bold text-slate-500">2</span>
                          : i === 2 ? <span className="font-bold text-amber-600">3</span>
                          : <span className="text-muted-foreground">{i+1}</span>}
                      </td>
                      <td className="px-4 py-2">
                        <div className="font-medium">{s.teamMember ? `${s.teamMember.firstName} ${s.teamMember.lastName}` : 'Unknown'}</div>
                        <div className="text-xs text-muted-foreground">{s.teamMember?.department}</div>
                      </td>
                      <td className="px-4 py-2 text-right"><span className={`font-semibold ${metricClass(s.consistencyScore)}`}>{metricText(s.consistencyScore)}</span></td>
                      <td className="px-4 py-2 text-right"><span className={`font-semibold ${metricClass(s.qualityScore)}`}>{metricText(s.qualityScore)}</span></td>
                      <td className="px-4 py-2 text-right"><span className={`font-semibold ${metricClass(s.punctualityScore)}`}>{metricText(s.punctualityScore)}</span></td>
                      <td className="px-4 py-2 text-right"><span className={`font-semibold ${metricClass(s.regularityScore)}`}>{metricText(s.regularityScore)}</span></td>
                      <td className="px-4 py-2 text-right"><span className={`font-semibold ${TONE_TEXT_CLASS[improvementBand(s.improvementRate).tone]}`}>{canSeeMetricPercentages ? formatImprovement(s.improvementRate) : improvementBand(s.improvementRate).label}</span></td>
                      <td className="px-4 py-2 text-right"><span className={`font-black ${i === 0 ? 'text-yellow-600 text-base' : ''}`}>{metricText(s.compositeScore)}</span></td>
                      <td className="px-4 py-2 text-right text-muted-foreground">{s.totalCompleted}/{s.totalTasks}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center py-12 text-center space-y-2">
              <Trophy className="w-8 h-8 text-muted-foreground" />
              <p className="font-medium text-sm">No score data for {monthName} {year}</p>
              <p className="text-xs text-muted-foreground">Click Load to compute scores for this period.</p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Top 3 Breakdown */}
      {scores.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {scores.slice(0, 3).map((s: any, i: number) => (
            <Card key={String(s.userId)} className={i === 0 ? 'border-2 border-yellow-400' : ''}>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  {i === 0 ? <Trophy className="w-4 h-4 text-yellow-500" /> : <span className="text-muted-foreground font-bold">{i+1}.</span>}
                  {s.teamMember ? `${s.teamMember.firstName} ${s.teamMember.lastName}` : 'Unknown'}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {[['Consistency', s.consistencyScore],['Quality', s.qualityScore],['Punctuality', s.punctualityScore],['Regularity', s.regularityScore]].map(([label, value]) => (
                  <div key={String(label)} className="space-y-0.5">
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">{label}</span>
                      <span className={`font-medium ${metricClass(Number(value))}`}>{metricText(Number(value))}</span>
                    </div>
                    <Progress value={Number(value)} className="h-1.5" />
                  </div>
                ))}
                <div className="pt-1 flex justify-between items-center border-t">
                  <span className="text-xs text-muted-foreground">Composite</span>
                  <span className={`font-black text-lg ${i === 0 ? 'text-yellow-600' : ''}`}>{metricText(s.compositeScore)}</span>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Nominations Management */}
      {canManage && champions.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <Trophy className="w-4 h-4 text-yellow-500" />Nominations — Review & Announce
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-xs text-muted-foreground">
                    <th className="px-4 py-2 text-left">Team Member</th>
                    <th className="px-4 py-2 text-left">Period</th>
                    <th className="px-4 py-2 text-right">Score</th>
                    <th className="px-4 py-2 text-left">Status</th>
                    <th className="px-4 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {champions.map((c: any) => {
                    const mn = (CHAMP_MONTHS[c.month - 1] ?? '').slice(0, 3);
                    return (
                      <tr key={c._id} className="border-b last:border-0 hover:bg-muted/30">
                        <td className="px-4 py-3">
                          <div className="font-medium">{c.teamMember?.firstName} {c.teamMember?.lastName}</div>
                          <div className="text-xs text-muted-foreground">{c.teamMember?.department}</div>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">{mn} {c.year}</td>
                        <td className="px-4 py-3 text-right font-black text-yellow-600">{metricText(c.scores.compositeScore)}</td>
                        <td className="px-4 py-3">
                          <Badge className={`${CHAMP_STATUS_COLORS[c.status]} border-0 capitalize text-xs`}>{c.status}</Badge>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex justify-end gap-2 flex-wrap">
                            {c.status === 'pending' && (
                              <>
                                <Button size="sm" variant="outline" className="h-7 text-xs text-success border-success hover:bg-success-subtle" onClick={() => handleReview(c._id, 'approve')} disabled={loading}>✓ Approve</Button>
                                <Button size="sm" variant="outline" className="h-7 text-xs text-error border-error hover:bg-error-subtle" onClick={() => setRejectingId(c._id)} disabled={loading}>✕ Reject</Button>
                              </>
                            )}
                            {c.status === 'approved' && (
                              <Button size="sm" className="h-7 text-xs bg-yellow-500 hover:bg-yellow-600 text-white" onClick={() => handleAnnounce(c._id)} disabled={loading}>📢 Announce</Button>
                            )}
                            {c.status === 'announced' && <span className="text-xs text-success font-medium">✓ Announced</span>}
                            {c.status === 'rejected' && <span className="text-xs text-error font-medium">Rejected</span>}
                          </div>
                          {rejectingId === c._id && (
                            <div className="mt-2 flex gap-2 justify-end">
                              <input className="border border-input bg-background text-foreground rounded px-2 py-1 text-xs w-36" placeholder="Reason (optional)" aria-label="Rejection reason" value={rejectReason} onChange={e => setRejectReason(e.target.value)} />
                              <Button size="sm" variant="destructive" className="h-7 text-xs" onClick={() => handleReview(c._id, 'reject')} disabled={loading}>Confirm</Button>
                              <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => { setRejectingId(null); setRejectReason(''); }}>Cancel</Button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
// ── End ChampionTabContent ───────────────────────────────────────────────────

/**
 * Permissions that make the administrative dashboard the right landing page.
 * Anyone holding none of them gets the personal dashboard at /dashboard/team-member
 * instead — the two are separate surfaces, not one view with sections hidden.
 *
 * Permission strings rather than role labels: `admin` is a bundle root chose and
 * carries no intrinsic meaning here.
 */
/**
 * Events that mean something on this dashboard changed for the viewer: their
 * tasks, absences, attendance, or a new notification about any of them.
 */
const DASHBOARD_REFRESH_EVENTS = [
  'task:created',
  'task:updated',
  'task:status:updated',
  'task:assigned',
  'task:deleted',
  'leave:created',
  'leave:updated',
  'leave:cancelled',
  'attendance:updated',
  'notification:new',
] as const;

const ADMIN_DASHBOARD_PERMISSIONS = [
  'view_team_members',
  'view_reports',
  'manage_roles',
  'manage_planner',
  'view_all_tasks',
];

const Dashboard = () => {
  const { user, loading, isAuthenticated, hasMinimumRole } = useAuth();
  const { hasPermission, hasAnyPermission } = usePermissions();
  // Everyone sees the band; the raw percentage is the privileged extra.
  const canSeeMetricPercentages = hasPermission('view_team_member_performance_metrics');
  const router = useRouter();

  const isAdminView = user?.role === 'root' || hasAnyPermission(ADMIN_DASHBOARD_PERMISSIONS);

  // Send non-administrative users to their own dashboard. Waits for `loading` so
  // a not-yet-populated permission set cannot bounce an admin to the team member view.
  useEffect(() => {
    if (!loading && isAuthenticated && !isAdminView) {
      router.replace('/dashboard/team-member');
    }
  }, [loading, isAuthenticated, isAdminView, router]);

  // State management with proper typing
  const [activeTab, setActiveTab] = useState("overview");
  const [dataLoading, setDataLoading] = useState(true);
  const [dataError, setDataError] = useState<string | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);
  const [myTasks, setMyTasks] = useState<any[]>([]);
  const [myProjects, setMyProjects] = useState<any[]>([]);
  const [todayLeaves, setTodayLeaves] = useState<any[]>([]);
  const [todayAttendance, setTodayAttendance] = useState<any>(null);
  const [leaveBalance, setLeaveBalance] = useState<any>(null);
  const [todayStats, setTodayStats] = useState<any>(null);
  const [pendingLeaves, setPendingLeaves] = useState<any[]>([]);
  const [pendingPolicyCount, setPendingPolicyCount] = useState(0);
  const [attendance, setAttendance] = useState<any[]>([]);
  const [announcedChampions, setAnnouncedChampions] = useState<any[]>([]);

  // Calculate punctuality percentage (100% - late percentage)
  const punctualityRate = useMemo(() => {
    if (!attendance.length) return 100;
    const lateCount = attendance.filter((entry: any) => entry.status === 'late').length;
    const punctuality = Math.round(((attendance.length - lateCount) / attendance.length) * 100);
    return Math.max(0, Math.min(100, punctuality));
  }, [attendance]);

  // Calculate average work hours
  const avgWorkHours = useMemo(() => {
    const validDays = attendance.filter((entry: any) => entry.checkIn && entry.checkOut);
    if (!validDays.length) return "0.0";

    const total = validDays.reduce(
      (sum: number, entry: any) => {
        const checkIn = new Date(entry.checkIn).getTime();
        const checkOut = new Date(entry.checkOut).getTime();
        const hours = (checkOut - checkIn) / (1000 * 60 * 60);
        return sum + hours;
      },
      0
    );

    return (total / validDays.length).toFixed(1);
  }, [attendance]);

  // Work productivity: completed tasks / total tasks across all projects
  const workProductivity = useMemo(() => {
    if (!myTasks.length) return 100; // no tasks yet is a clean record, not 0%
    const completed = myTasks.filter((t: any) => t.status === 'completed').length;
    return Math.round((completed / myTasks.length) * 100);
  }, [myTasks]);

  // Days attended over days recorded. Counting only `status === 'present'` read
  // every late arrival and every half day as a day missed, so somebody who came
  // in at 10:25 all month scored zero — and now that lateness is flagged
  // properly, that was most people's figure. The rule lives in one place and
  // agrees with the backend's.
  const attendanceRate = useMemo(() => attendanceRateFor(attendance), [attendance]);

  const attendanceStreak = useMemo(() => {
    if (!attendance.length) return 0;

    const okStatuses = new Set(['present', 'late', 'half-day']);

    const normalize = (d: Date) => {
      const x = new Date(d);
      x.setHours(0, 0, 0, 0);
      return x;
    };

    const byDay = new Map<number, any>();
    for (const a of attendance) {
      const raw = a?.date || a?.checkIn || a?.createdAt;
      if (!raw) continue;
      const day = normalize(new Date(raw)).getTime();
      byDay.set(day, a);
    }

    const today = normalize(new Date()).getTime();
    let streak = 0;
    let cursor = today;

    while (true) {
      const record = byDay.get(cursor);
      if (!record) break;
      if (!okStatuses.has(record.status)) break;
      streak += 1;
      cursor -= 24 * 60 * 60 * 1000;
    }

    return streak;
  }, [attendance]);



  
  // Refs
  const socketRef = useRef<ReturnType<typeof getSocket>>(null);

  // The org-wide cards need their own grants; asking without them only earns a
  // 403. Plain booleans so the fetch below is stable across renders.
  const isRootUser = user?.role === 'root';
  const canSeeTodayStats = isRootUser || hasPermission('view_attendance');
  const canSeePendingLeaves = isRootUser || hasAnyPermission(['approve_leave', 'view_all_team_member_leaves']);

  useEffect(() => {
    const fetchPolicyCompliance = async () => {
      if (!user) return;
      try {
        const meRes = await api.get('/auth/me');
        const userData = meRes.data.user;
        let empId = userData.teamMemberId?._id || userData.teamMemberId;
        if (!empId) {
          const empRes = await api.get('/team-members', { params: { userId: userData._id } });
          const emps = Array.isArray(empRes.data) ? empRes.data : (empRes.data?.data ?? []);
          empId = emps[0]?._id;
        }
        if (!empId) return;
        const res = await api.get(`/policies/compliance/${empId}`);
        const { counts } = res.data;
        setPendingPolicyCount((counts?.mandatoryImmediate ?? 0) + (counts?.mandatoryGrace ?? 0));
      } catch (err) {
        // The policy badge is a nudge; the rest of the dashboard stands without it.
        console.warn('[dashboard] policy compliance unavailable:', (err as Error)?.message || err);
      }
    };
    if (isAuthenticated) fetchPolicyCompliance();
  }, [isAuthenticated, user]);

  // Fetch user's tasks, projects, today's leaves and attendance. Each source
  // degrades to empty on its own; if any failed the caller is told once.
  const fetchMyWork = useCallback(async () => {
    if (!isAuthenticated || !user) return;

    const failed: string[] = [];
    const soft = <T,>(label: string, request: Promise<T>, fallback: T): Promise<T> =>
      request.catch((err) => {
        failed.push(label);
        console.warn(`[dashboard] ${label} failed:`, err?.message || err);
        return fallback;
      });

    // The organisation's calendar day, as the leave endpoint expects it.
    const today = todayInputValue();

    // Own attendance comes from the self-resolving endpoints, which need no
    // organisation-wide grant. Tasks and projects are resolved server-side to
    // the caller ("assigned to me", "projects I am on") rather than filtered
    // out of whatever first page of everything the client happened to get.
    const [tasks, projects, leavesRes, todayAttendanceRes, balanceRes, myAttendanceRes] = await Promise.all([
      soft('tasks', tasksAPI.getAll({ assignedTo: 'me', limit: 100 }), []),
      soft('projects', projectsAPI.getMyProjects(), []),
      soft('absences today', leaveAPI.getAll({ status: 'approved', startDate: today, endDate: today }), []),
      soft('today\'s attendance', attendanceAPI.getMyToday(), null),
      soft('absence balance', leaveAPI.getMyBalance(), null),
      soft('attendance history', attendanceAPI.getMine(), []),
    ]);

    // Kept as a guard: the card says "Tasks assigned to you" and every figure
    // drawn from it means exactly that.
    setMyTasks(
      (Array.isArray(tasks) ? tasks : []).filter((task: any) => {
        const assignee = typeof task.assignedTo === 'object' ? task.assignedTo?._id : task.assignedTo;
        return assignee && String(assignee) === String(user._id);
      })
    );
    setMyProjects(Array.isArray(projects) ? projects : []);
    setTodayLeaves(Array.isArray(leavesRes) ? leavesRes : []);
    setLeaveBalance(balanceRes);
    setAttendance(Array.isArray(myAttendanceRes) ? myAttendanceRes : []);
    setTodayAttendance(todayAttendanceRes || null);

    const [todayStatsRes, pendingLeavesRes] = await Promise.all([
      canSeeTodayStats ? soft('team attendance', attendanceAPI.getTodayStats(), null) : Promise.resolve(null),
      canSeePendingLeaves ? soft('pending absences', leaveAPI.getAll({ status: 'pending' }), []) : Promise.resolve([]),
    ]);
    setTodayStats(todayStatsRes);
    setPendingLeaves(Array.isArray(pendingLeavesRes) ? pendingLeavesRes : []);

    if (failed.length > 0) {
      throw new Error(`Could not load: ${failed.join(', ')}`);
    }
  }, [isAuthenticated, user, canSeeTodayStats, canSeePendingLeaves]);

  // Drives `dataLoading`, which gates the task/leave skeletons below. A quiet
  // refresh (socket event, focus, interval) keeps what is on screen and does not
  // toast; an explicit load shows the skeletons and reports a failure.
  const fetchDashboardData = useCallback(async (quiet = false) => {
    if (!isAuthenticated) return;

    try {
      if (!quiet) setDataLoading(true);
      setDataError(null);
      await fetchMyWork();
    } catch (error) {
      const message = (error as Error)?.message || 'Some dashboard data could not be loaded.';
      setDataError(message);
      if (!quiet) {
        toast({
          title: "Some of your dashboard could not load",
          description: message,
          variant: "destructive",
        });
      }
    } finally {
      if (!quiet) setDataLoading(false);
    }
  }, [isAuthenticated, fetchMyWork]);

  // Initial data fetch
  useEffect(() => {
    if (!isAuthenticated) {
      setDataLoading(false);
      return;
    }

    fetchDashboardData();
    championAPI.getAnnounced()
      .then(setAnnouncedChampions)
      .catch((err) => console.warn('[dashboard] championAPI.getAnnounced failed:', err?.message || err));
  }, [isAuthenticated, fetchDashboardData]);

  // Connection state for the Live / Polling badge. The socket is the app's
  // shared connection: this page listens to it but never closes it.
  useEffect(() => {
    if (!isAuthenticated) return;

    const socket = getSocket() ?? initializeSocket();
    socketRef.current = socket;
    if (!socket) return;

    const handleConnect = () => setSocketConnected(true);
    const handleDisconnect = () => setSocketConnected(false);
    setSocketConnected(socket.connected);

    socket.on("connect", handleConnect);
    socket.on("disconnect", handleDisconnect);
    socket.on("connect_error", handleDisconnect);
    return () => {
      socket.off("connect", handleConnect);
      socket.off("disconnect", handleDisconnect);
      socket.off("connect_error", handleDisconnect);
    };
  }, [isAuthenticated]);

  // Refetch when something these cards show may have changed. The server sends
  // these to the people concerned; the payloads are not read, only the fact.
  useEffect(() => {
    if (!isAuthenticated) return;
    const socket = getSocket();
    if (!socket) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => fetchDashboardData(true), 1000);
    };
    DASHBOARD_REFRESH_EVENTS.forEach(event => socket.on(event, schedule));
    return () => {
      if (timer) clearTimeout(timer);
      DASHBOARD_REFRESH_EVENTS.forEach(event => socket.off(event, schedule));
    };
  }, [isAuthenticated, fetchDashboardData, socketConnected]);

  // Coming back to the tab, and a slow poll, catch anything the events missed —
  // a dropped connection, or a change the server does not announce. The poll
  // runs faster while the socket is down.
  useEffect(() => {
    if (!isAuthenticated) return;
    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') fetchDashboardData(true);
    };
    window.addEventListener('focus', refreshIfVisible);
    const interval = setInterval(refreshIfVisible, socketConnected ? 120_000 : 30_000);
    return () => {
      window.removeEventListener('focus', refreshIfVisible);
      clearInterval(interval);
    };
  }, [isAuthenticated, fetchDashboardData, socketConnected]);



  // Role-specific welcome components
  const RoleWelcomeCard = ({ role, icon: Icon, title, description, colorScheme }: {
    role: UserRole;
    icon: any;
    title: string;
    description: string;
    colorScheme: 'red' | 'purple' | 'blue';
  }) => (
    <Card className={`
      mb-4 sm:mb-6 theme-card theme-shadow theme-transition
      ${colorScheme === 'red' ? 'border-red-200 bg-red-50/50 dark:bg-red-950/20 dark:border-red-800' : ''}
      ${colorScheme === 'purple' ? 'border-purple-200 bg-purple-50/50 dark:bg-purple-950/20 dark:border-purple-800' : ''}
      ${colorScheme === 'blue' ? 'border-blue-200 bg-blue-50/50 dark:bg-blue-950/20 dark:border-blue-800' : ''}
    `}>
      <CardContent className="pt-4 sm:pt-6 p-3 sm:p-4 theme-compact-padding">
        <div className="flex items-start gap-3 sm:gap-4">
          <Icon className={`
            h-6 w-6 sm:h-8 sm:w-8 flex-shrink-0
            ${colorScheme === 'red' ? 'text-red-600 dark:text-red-400' : ''}
            ${colorScheme === 'purple' ? 'text-purple-600 dark:text-purple-400' : ''}
            ${colorScheme === 'blue' ? 'text-blue-600 dark:text-blue-400' : ''}
          `} />
          <div>
            <h3 className={`
              font-bold text-base sm:text-lg theme-responsive-text theme-text
              ${colorScheme === 'red' ? 'text-red-800 dark:text-red-300' : ''}
              ${colorScheme === 'purple' ? 'text-purple-800 dark:text-purple-300' : ''}
              ${colorScheme === 'blue' ? 'text-blue-800 dark:text-blue-300' : ''}
            `}>
              {title}
            </h3>
            <p className={`
              text-xs sm:text-sm theme-text
              ${colorScheme === 'red' ? 'text-red-700 dark:text-red-400' : ''}
              ${colorScheme === 'purple' ? 'text-purple-700 dark:text-purple-400' : ''}
              ${colorScheme === 'blue' ? 'text-blue-700 dark:text-blue-400' : ''}
            `}>
              {description}
            </p>
          </div>
        </div>
      </CardContent>
    </Card>
  );

  // Connection status component
  const ConnectionStatus = () => (
    <Card className={`
      theme-card theme-shadow theme-transition mb-3 sm:mb-4
      border-border ${socketConnected ? 'bg-success-subtle' : 'bg-warning-subtle'}
    `}>
      <CardContent className="py-3 sm:py-4 px-3 sm:px-4 theme-compact-padding">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 sm:gap-3">
            {socketConnected ? (
              <Wifi className="h-3 w-3 sm:h-4 sm:w-4 text-success" />
            ) : (
              <WifiOff className="h-3 w-3 sm:h-4 sm:w-4 text-warning" />
            )}
            <span className={`
              text-xs sm:text-sm font-medium theme-text
              ${socketConnected ? 'text-success' : 'text-warning'}
            `}>
              {socketConnected ? 'Live' : 'Polling'}
            </span>
          </div>
          {!socketConnected && (
            <Button 
              variant="ghost" 
              size="sm"
              onClick={() => {
                const socket = getSocket();
                if (socket) {
                  socket.connect();
                } else {
                  socketRef.current = initializeSocket();
                }
                fetchDashboardData(true);
              }}
              className="text-warning theme-button theme-touch-target theme-focusable theme-transition"
              aria-label="Reconnect to real-time updates"
              id="reconnect-socket-btn"
            >
              Reconnect
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );

  // Analytics content component
  const AnalyticsContent = () => (
    <>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
        {/* Revenue Analytics Card */}
        <Card className="theme-card theme-shadow theme-transition">
          <CardHeader className="theme-compact-padding">
            <CardTitle className="theme-text theme-responsive-text">Reports</CardTitle>
          </CardHeader>
          <CardContent className="theme-compact-padding">
            <Button onClick={() => router.push("/dashboard/reports")} className="w-full theme-button theme-touch-target theme-focusable theme-transition">
              View Detailed Reports
            </Button>
          </CardContent>
        </Card>
      </div>
    </>
  );

  // Redirect to login if not authenticated after loading completes
  useEffect(() => {
    if (!loading && !isAuthenticated) {
      router.push('/login');
    }
  }, [loading, isAuthenticated, router]);

  // Loading state - wait for auth initialization
  if (loading) {
    return (
      <PageShell>
        <div className="flex h-[60vh] items-center justify-center">
          <div className="text-center">
            <RefreshCw className="h-8 w-8 animate-spin mx-auto mb-4 text-muted-foreground" />
            <p className="text-muted-foreground theme-text">Loading dashboard...</p>
          </div>
        </div>
      </PageShell>
    );
  }

  if (!isAuthenticated) return null;

  return (
    <ErrorBoundary>
      <>
      <PageShell>
        <div className="space-y-6">
          {/* Header */}
          <DashboardHeader 
            user={user} 
            isAuthenticated={isAuthenticated}
            socketConnected={socketConnected}
          />

          {/* Role-specific welcome messages */}
          {isAuthenticated && user && (
            <>
              {user.role === UserRole.ROOT && (
                <RoleWelcomeCard 
                  role={UserRole.ROOT}
                  icon={ShieldCheck}
                  title="Root Access Granted"
                  description="You have full system access with root privileges. Use with caution."
                  colorScheme="red"
                />
              )}
              {user.role === UserRole.SUPER_ADMIN && (
                <RoleWelcomeCard 
                  role={UserRole.SUPER_ADMIN}
                  icon={ShieldCheck}
                  title="Super Admin Access"
                  description="Welcome to your administrative dashboard with elevated permissions."
                  colorScheme="purple"
                />
              )}
              {user.role === UserRole.ADMIN && (
                <RoleWelcomeCard 
                  role={UserRole.ADMIN}
                  icon={UserCog}
                  title="Admin Dashboard"
                  description="You have administrative access to manage business operations."
                  colorScheme="blue"
                />
              )}
            </>
          )}

          {/* Connection Status */}
          {isAuthenticated && <ConnectionStatus />}

          {/* Data Error Alert */}
          {dataError && (
            <Alert variant="destructive" className="theme-card theme-border theme-transition">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription className="flex justify-between items-center theme-text">
                <span>{dataError}</span>
                <Button 
                  variant="ghost" 
                  size="sm"
                  onClick={() => {
                    setDataError(null);
                    fetchDashboardData();
                  }}
                  className="theme-button theme-focusable theme-transition"
                  aria-label="Retry loading dashboard data"
                  id="retry-dashboard-data-btn"
                >
                  Retry
                </Button>
              </AlertDescription>
            </Alert>
          )}

          {/* Login Prompt for unauthenticated users */}
          {!isAuthenticated && (
            <Card className="theme-card theme-shadow theme-transition">
              <CardContent className="pt-6 text-center theme-compact-padding">
                <h2 className="text-xl font-semibold mb-2 text-foreground theme-responsive-text theme-text">
                  Welcome to Karyam
                </h2>
                <p className="text-muted-foreground mb-4 theme-text">
                  Please log in to access your dashboard and view real-time data.
                </p>
                <Button 
                  onClick={() => router.push("/login")}
                  size="lg"
                  className="theme-button theme-touch-target theme-focusable theme-transition"
                  aria-label="Navigate to login page to access dashboard"
                  id="login-to-dashboard-btn"
                >
                  Login to Dashboard
                </Button>
              </CardContent>
            </Card>
          )}

          {/* Main Dashboard Content */}
          <Tabs defaultValue="overview" className="space-y-3 sm:space-y-4 w-full" onValueChange={setActiveTab}>
            {/* Column count tracks the number of triggers actually rendered: Overview,
                plus Analytics / Admin / Champion when permitted. */}
            <TabsList className="flex w-full flex-wrap gap-1 bg-muted/50 p-1 rounded-xl h-auto [&>*]:flex-1 [&>*]:min-w-[5rem]">
              <TabsTrigger value="overview" className="rounded-lg data-[state=active]:bg-background data-[state=active]:shadow-sm text-xs sm:text-sm py-2" aria-label="Overview dashboard tab">
                <span className="hidden sm:inline">Overview</span>
                <span className="sm:hidden">Home</span>
              </TabsTrigger>
              {/* <TabsTrigger value="finance" className="rounded-lg data-[state=active]:bg-background data-[state=active]:shadow-sm text-xs sm:text-sm py-2" aria-label="Finance management tab">Finance</TabsTrigger> */}
              {(user?.role === 'root' || hasPermission('view_reports')) && (
                <TabsTrigger value="analytics" className="rounded-lg data-[state=active]:bg-background data-[state=active]:shadow-sm text-xs sm:text-sm py-2" aria-label="Analytics dashboard tab">
                  <span className="hidden lg:inline">Analytics</span>
                  <span className="lg:hidden">Stats</span>
                </TabsTrigger>
              )}
              {(user?.role === 'root' || hasPermission('manage_roles')) && (
                <TabsTrigger value="admin" className="rounded-lg data-[state=active]:bg-background data-[state=active]:shadow-sm text-xs sm:text-sm py-2" aria-label="Admin panel tab">Admin</TabsTrigger>
              )}
              {/* Open to everyone: a competition leaderboard is meant to be seen by
                  the people competing. The Champion nomination workflow it replaces
                  here still lives at /dashboard/performance/champion for holders of
                  view_champion / manage_champion. */}
              <TabsTrigger value="leaderboard" className="rounded-lg data-[state=active]:bg-background data-[state=active]:shadow-sm text-xs sm:text-sm py-2" aria-label="Competition leaderboard tab">
                <Trophy className="w-3.5 h-3.5 mr-1 text-yellow-500" />
                <span className="hidden sm:inline">Leaderboard</span>
              </TabsTrigger>
            </TabsList>

            {/* Overview Tab */}
            <TabsContent value="overview" className="space-y-4 w-full">

              {/* Policy Notification Card */}
              {pendingPolicyCount > 0 && (
                <Card className="border-amber-300 bg-amber-50/60 dark:bg-amber-950/20 dark:border-amber-700">
                  <CardContent className="py-3 px-4 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400 flex-shrink-0" />
                      <span className="text-sm font-medium text-amber-800 dark:text-amber-300">
                        {pendingPolicyCount} mandatory {pendingPolicyCount === 1 ? 'policy requires' : 'policies require'} your signature
                      </span>
                    </div>
                    <Button size="sm" variant="outline" className="border-amber-400 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/40" onClick={() => router.push('/dashboard/policies')}>
                      Sign Now
                    </Button>
                  </CardContent>
                </Card>
              )}

              {/* Main Grid: Attendance Card + Performance Charts */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              
                {/* Left: MARK MY OWN ATTENDANCE */}
                <MarkAttendance onCheckedIn={fetchMyWork} onCheckedOut={fetchMyWork} />

                {/* Right: Performance & Analytics.
                    Extracted so the admin dashboard can show the same box —
                    anyone holding `access_admin_dashboard` lands there instead
                    of here and could not otherwise see their own scorecard. */}
                <MyPerformanceOverview />
              </div>

              {/* Quick Stats Row — all users */}
            
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {[
                  { label: 'Pending Tasks', value: myTasks.filter((t: any) => t.status !== 'completed').length, icon: ListTodo, color: 'text-warning' },
                  { label: 'Completed Tasks', value: myTasks.filter((t: any) => t.status === 'completed').length, icon: CheckCircle2, color: 'text-success' },
                  { label: 'Active Projects', value: myProjects.filter((p: any) => p.status === 'active').length, icon: FolderKanban, color: 'text-info' },
                  { label: 'Absence Days Left', value: leaveBalance?.balances?.reduce((sum: number, b: any) => sum + (b.available || 0), 0) ?? 0, icon: CalendarOff, color: 'text-primary' },
                ].map(({ label, value, icon: Icon, color }) => (
                  <Card key={label}>
                    <CardContent className="pt-4 pb-3 px-4">
                      {dataLoading ? (
                        <Skeleton className="h-8 w-16 mb-1" />
                      ) : (
                        <div className={`text-2xl font-bold ${color}`}>{value}</div>
                      )}
                      <div className="flex items-center gap-1 mt-1">
                        <Icon className={`h-3.5 w-3.5 ${color}`} />
                        <span className="text-xs text-muted-foreground">{label}</span>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>

              {/* Overdue Tasks — all users */}
              {(() => {
                const today = new Date();
                today.setHours(0, 0, 0, 0);
                const overdue = myTasks.filter((t: any) => t.status !== 'completed' && t.dueDate && new Date(t.dueDate) < today);
                if (dataLoading) return (
                  <Card>
                    <CardHeader className="pb-2"><Skeleton className="h-5 w-32" /></CardHeader>
                    <CardContent><Skeleton className="h-16 w-full" /></CardContent>
                  </Card>
                );
                if (overdue.length === 0) return null;
                return (
                  <Card className="border-destructive/40">
                    <CardHeader className="pb-2">
                      <CardTitle className="flex items-center gap-2 text-base text-destructive">
                        <AlertTriangle className="h-4 w-4" />
                        Overdue Tasks ({overdue.length})
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="space-y-2">
                        {overdue.slice(0, 5).map((task: any) => (
                          <div
                            key={task._id}
                            className="flex items-center justify-between p-2 rounded-lg bg-error-subtle border border-destructive/30 cursor-pointer"
                            onClick={() => router.push('/dashboard/projects/my-tasks')}
                          >
                            <span className="text-sm font-medium text-error truncate flex-1">{task.title}</span>
                            <span className="text-xs text-error ml-2 flex-shrink-0 text-right">
                              <span className="font-semibold">{formatDaysOverdue(task.dueDate)}</span>
                              <span className="block text-[10px] opacity-80">
                                due {formatDate(task.dueDate)}
                              </span>
                            </span>
                          </div>
                        ))}
                        {overdue.length > 5 && <p className="text-xs text-muted-foreground text-center pt-1">+{overdue.length - 5} more</p>}
                      </div>
                    </CardContent>
                  </Card>
                );
              })()}

              {/* Absent Today — all users */}
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center justify-between text-base">
                    <div className="flex items-center gap-2">
                      <CalendarOff className="h-4 w-4 text-warning" />
                      Absent Today
                    </div>
                    {!dataLoading && <Badge variant="secondary">{todayLeaves.length}</Badge>}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {dataLoading ? (
                    <div className="space-y-2">
                      {[0,1,2].map(i => <Skeleton key={i} className="h-8 w-full" />)}
                    </div>
                  ) : todayLeaves.length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center py-3">No one is on absence today</p>
                  ) : (
                    <div className="space-y-1">
                      {todayLeaves.map((leave: any) => (
                        <div key={leave._id} className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-warning-subtle">
                          <div className="flex items-center gap-2">
                            <div className="h-6 w-6 rounded-full bg-muted flex items-center justify-center flex-shrink-0">
                              <User className="h-3 w-3 text-muted-foreground" />
                            </div>
                            <span className="text-sm">{leave.teamMember?.firstName} {leave.teamMember?.lastName}</span>
                          </div>
                          <Badge variant="outline" className="text-xs">{leave.leaveType}</Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Upcoming Deadlines — all users */}
              {(() => {
                const today = new Date();
                today.setHours(0, 0, 0, 0);
                const in7Days = new Date(today);
                in7Days.setDate(in7Days.getDate() + 7);
                const upcomingTasks = myTasks.filter((t: any) =>
                  t.status !== 'completed' && t.dueDate &&
                  new Date(t.dueDate) >= today && new Date(t.dueDate) <= in7Days
                );
                const upcomingProjects = myProjects.filter((p: any) =>
                  p.status !== 'completed' && p.endDate &&
                  new Date(p.endDate) >= today && new Date(p.endDate) <= in7Days
                );
                const combined = [
                  ...upcomingTasks.map((t: any) => ({ id: t._id, title: t.title, date: t.dueDate, type: 'Task' })),
                  ...upcomingProjects.map((p: any) => ({ id: p._id, title: p.name, date: p.endDate, type: 'Project' })),
                ].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
                if (dataLoading) return (
                  <Card>
                    <CardHeader className="pb-2"><Skeleton className="h-5 w-40" /></CardHeader>
                    <CardContent><Skeleton className="h-16 w-full" /></CardContent>
                  </Card>
                );
                if (combined.length === 0) return null;
                return (
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="flex items-center gap-2 text-base">
                        <Clock className="h-4 w-4 text-primary" />
                        Upcoming Deadlines (Next 7 Days)
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="space-y-2">
                        {combined.slice(0, 6).map((item) => (
                          <div key={item.id} className="flex items-center justify-between p-2 border rounded-lg">
                            <div className="flex items-center gap-2 flex-1 min-w-0">
                              <Badge variant="outline" className="text-xs flex-shrink-0">{item.type}</Badge>
                              <span className="text-sm truncate">{item.title}</span>
                            </div>
                            <span className="text-xs text-muted-foreground ml-2 flex-shrink-0">
                              {formatDate(item.date)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </CardContent>
                  </Card>
                );
              })()}

              {user?.role !== 'root' ? (
                <div className="space-y-4">

                  {/* Tasks */}
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="flex items-center justify-between text-base">
                        <div className="flex items-center gap-2">
                          <ListTodo className="h-4 w-4 text-primary" />
                          Tasks
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge variant="secondary">{myTasks.length}</Badge>
                          <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => router.push('/dashboard/projects/my-tasks')}>View all</Button>
                        </div>
                      </CardTitle>
                      <CardDescription>Tasks assigned to you</CardDescription>
                    </CardHeader>
                    <CardContent>
                      {myTasks.length === 0 ? (
                        <p className="text-sm text-muted-foreground text-center py-4">No tasks assigned</p>
                      ) : (
                        <div className="space-y-2">
                          {myTasks.slice(0, 5).map((task: any) => (
                            <div
                              key={task._id}
                              className="flex items-center justify-between p-3 border rounded-lg hover:bg-accent cursor-pointer transition-colors"
                              onClick={() => router.push('/dashboard/projects/my-tasks')}
                            >
                              <div className="flex items-center gap-2 flex-1 min-w-0">
                                <CheckCircle2 className={`h-4 w-4 flex-shrink-0 ${task.status === 'completed' ? 'text-success' : 'text-muted-foreground'}`} />
                                <div className="min-w-0">
                                  <p className="font-medium text-sm truncate">{task.title}</p>
                                  <p className="text-xs text-muted-foreground truncate">{task.project?.name || 'General'}</p>
                                </div>
                              </div>
                              <div className="flex items-center gap-2 flex-shrink-0">
                                <Badge
                                  variant={task.priority === 'critical' ? 'destructive' : task.priority === 'high' ? 'destructive' : 'secondary'}
                                  className="text-xs"
                                >
                                  {task.priority}
                                </Badge>
                                <Badge variant={task.status === 'completed' ? 'default' : 'outline'} className="text-xs">
                                  {task.status}
                                </Badge>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </CardContent>
                  </Card>

                  {/* My Projects */}
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="flex items-center justify-between text-base">
                        <div className="flex items-center gap-2">
                          <FolderKanban className="h-4 w-4 text-primary" />
                          My Projects
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge variant="secondary">{myProjects.length}</Badge>
                          <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => router.push('/dashboard/projects')}>View all</Button>
                        </div>
                      </CardTitle>
                      <CardDescription>Projects you're involved in</CardDescription>
                    </CardHeader>
                    <CardContent>
                      {myProjects.length === 0 ? (
                        <p className="text-sm text-muted-foreground text-center py-4">No projects assigned</p>
                      ) : (
                        <div className="space-y-3">
                          {myProjects.slice(0, 5).map((project: any) => (
                            <div
                              key={project._id}
                              className="p-3 border rounded-lg hover:bg-accent cursor-pointer transition-colors"
                              onClick={() => router.push(`/dashboard/projects/${project._id}`)}
                            >
                              <div className="flex items-center justify-between mb-2">
                                <p className="font-medium text-sm truncate flex-1">{project.name}</p>
                                <Badge variant={project.status === 'active' ? 'default' : 'secondary'} className="text-xs ml-2 flex-shrink-0">
                                  {project.status}
                                </Badge>
                              </div>
                              <div className="flex items-center gap-2">
                                <Progress value={project.progress || 0} className="h-1.5 flex-1" />
                                <span className="text-xs text-muted-foreground flex-shrink-0">{project.progress || 0}%</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </CardContent>
                  </Card>

                </div>
              ) : (
                /* Root/Admin Dashboard */
                <div className="space-y-4">

                  {/* Team Attendance Summary */}
                  {(() => {
                    const records: any[] = todayStats?.attendanceRecords ?? [];
                    const groups = [
                      { label: 'Present', status: 'present', color: 'text-success', bg: 'bg-success-subtle', items: records.filter(r => r.status === 'present') },
                      { label: 'Late', status: 'late', color: 'text-warning', bg: 'bg-warning-subtle', items: records.filter(r => r.status === 'late') },
                      { label: 'Absent', status: 'absent', color: 'text-error', bg: 'bg-error-subtle', items: records.filter(r => r.status === 'absent') },
                    ];
                    return (
                      <Card>
                        <CardHeader className="pb-2">
                          <CardTitle className="flex items-center gap-2 text-base">
                            <Users className="h-4 w-4 text-primary" />
                            Team Attendance Today
                          </CardTitle>
                        </CardHeader>
                        <CardContent>
                          {dataLoading ? (
                            <div className="space-y-2">
                              {[0,1,2,3].map(i => <Skeleton key={i} className="h-8 w-full" />)}
                            </div>
                          ) : records.length === 0 ? (
                            <p className="text-sm text-muted-foreground text-center py-3">No attendance records for today</p>
                          ) : (
                            <div className="space-y-4">
                              {groups.map(({ label, color, bg, items }) => items.length > 0 && (
                                <div key={label}>
                                  <div className={`text-xs font-semibold uppercase tracking-wide ${color} mb-2`}>{label} ({items.length})</div>
                                  <div className="space-y-1">
                                    {items.map((r: any) => (
                                      <div key={r._id} className={`flex items-center justify-between px-3 py-1.5 rounded-lg ${bg}`}>
                                        <div className="flex items-center gap-2">
                                          <div className="h-6 w-6 rounded-full bg-muted flex items-center justify-center flex-shrink-0">
                                            <User className="h-3 w-3 text-muted-foreground" />
                                          </div>
                                          <span className="text-sm">{`${r.teamMember?.firstName ?? ''} ${r.teamMember?.lastName ?? ''}`.trim() || 'Removed team member'}</span>
                                        </div>
                                        <span className="text-xs text-muted-foreground">
                                          {r.checkIn ? formatTime(r.checkIn) : '—'}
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
                    );
                  })()}

                  {/* Pending Absence Approvals */}
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="flex items-center justify-between text-base">
                        <div className="flex items-center gap-2">
                          <CalendarOff className="h-4 w-4 text-warning" />
                          Pending Leave Approvals
                        </div>
                        {dataLoading ? <Skeleton className="h-5 w-8" /> : <Badge variant="secondary">{pendingLeaves.length}</Badge>}
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      {dataLoading ? (
                        <Skeleton className="h-10 w-full" />
                      ) : pendingLeaves.length === 0 ? (
                        <p className="text-sm text-muted-foreground text-center py-2">No pending approvals</p>
                      ) : (
                        <div className="flex items-center justify-between">
                          <p className="text-sm text-muted-foreground">{pendingLeaves.length} request{pendingLeaves.length !== 1 ? 's' : ''} awaiting approval</p>
                          <Button size="sm" variant="outline" onClick={() => router.push('/dashboard/teams/leaves-management')}>
                            Review
                          </Button>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </div>
              )}
            </TabsContent>

            {/* Finance Tab */}
            <TabsContent value="finance" className="space-y-3 sm:space-y-4 w-full">
              {(user?.role === 'root' || hasAnyPermission(['view_expenses', 'view_reports'])) ? (
                <>
              <Card>
                <CardHeader>
                  <CardTitle>Financial Management</CardTitle>
                  <CardDescription>Access comprehensive financial tools</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <Button onClick={() => router.push("/dashboard/projects")} variant="outline" className="h-20 flex-col">
                      <span className="text-2xl mb-1">📈</span>
                      <span className="text-xs">Project Budgets</span>
                    </Button>
                    <Button onClick={() => router.push("/dashboard/teams/salary")} variant="outline" className="h-20 flex-col">
                      <span className="text-2xl mb-1">💳</span>
                      <span className="text-xs">Salaries</span>
                    </Button>
                    <Button onClick={() => router.push("/dashboard/reports")} variant="outline" className="h-20 flex-col">
                      <span className="text-2xl mb-1">📋</span>
                      <span className="text-xs">Reports</span>
                    </Button>
                    <Button onClick={() => router.push("/dashboard/analytics/comprehensive")} variant="outline" className="h-20 flex-col">
                      <span className="text-2xl mb-1">📊</span>
                      <span className="text-xs">Analytics</span>
                    </Button>
                  </div>
                </CardContent>
              </Card>
              </>
              ) : (
                <Card className="theme-card theme-shadow">
                  <CardContent className="p-8 text-center">
                    <AlertCircle className="h-12 w-12 mx-auto mb-4 text-muted-foreground" />
                    <p className="text-muted-foreground">You don't have permission to view finance data</p>
                  </CardContent>
                </Card>
              )}
            </TabsContent>

            {/* Analytics Tab */}
            {(user?.role === 'root' || hasPermission('view_reports')) && (
              <TabsContent value="analytics" className="space-y-3 sm:space-y-4 w-full">
                {isAuthenticated && (user?.role === 'root' || hasPermission('view_reports')) ? (
                  <AnalyticsContent />
                ) : (
                  <Card className="border-border shadow-sm rounded-xl">
                    <CardContent className="p-8 text-center theme-compact-padding">
                      <BarChart4 className="h-20 w-20 mx-auto mb-4 text-muted-foreground" />
                      <h3 className="text-xl font-medium mb-2 text-foreground theme-responsive-text theme-text">
                        Analytics Dashboard
                      </h3>
                      <p className="text-muted-foreground mb-6 theme-text max-w-md mx-auto">
                        Access detailed analytics and business intelligence reports.
                      </p>
                      <Button 
                        onClick={() => router.push("/login")}
                        size="lg"
                        className="theme-button theme-touch-target theme-focusable theme-transition"
                      >
                        Login to View Analytics
                      </Button>
                    </CardContent>
                  </Card>
                )}
              </TabsContent>
            )}
          
            {/* Competition Leaderboard Tab */}
            <TabsContent value="leaderboard" className="space-y-6">
              <CompetitionLeaderboard limit={20} />

              {/* The nomination and review workflow stays available to the people
                  who run it, alongside the open standings. */}
              {(user?.role === 'root' || hasAnyPermission(['view_champion', 'manage_champion'])) && (
                <ChampionTabContent
                  canManage={user?.role === 'root' || hasPermission('manage_champion')}
                />
              )}
            </TabsContent>

            {/* Administration Tab */}
            {(user?.role === 'root' || hasPermission('manage_roles')) && (
              <TabsContent value="admin" className="space-y-4">
                {/* The administrative surfaces this dashboard is responsible for
                    pointing at. Each is permission-gated at its own page and API,
                    so a link that is not usable simply is not shown. */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                  {[
                    { href: '/dashboard/planner', label: 'Calendar & Planner', show: true },
                    { href: '/dashboard/meetings', label: 'Meetings', show: true },
                    { href: '/dashboard/teams/approvals', label: 'Approval Requests', show: hasPermission('approve_attendance') },
                    { href: '/dashboard/teams', label: 'Team Overview', show: hasPermission('view_team_members') },
                    { href: '/dashboard/teams', label: 'Team Member Management', show: hasPermission('update_team_member') },
                    { href: '/dashboard/analytics/comprehensive', label: 'Organisation Analytics', show: hasPermission('view_reports') },
                    { href: '/dashboard/reports', label: 'Reports', show: hasPermission('view_reports') },
                    { href: '/dashboard/teams/financial-releases', label: 'Document Releases', show: hasAnyPermission(['view_financial_document_releases', 'request_financial_document_release']) },
                  ]
                    .filter(link => link.show)
                    .map(link => (
                      <Link key={`${link.href}-${link.label}`} href={link.href}>
                        <Card className="h-full transition-shadow hover:shadow-md">
                          <CardContent className="flex h-full items-center p-4">
                            <span className="text-sm font-medium">{link.label}</span>
                          </CardContent>
                        </Card>
                      </Link>
                    ))}
                </div>

                {/* Admin Action Cards */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 md:gap-6">
                  <Card className="border-border shadow-sm rounded-xl hover:shadow-md transition-shadow">
                    <CardHeader className="theme-compact-padding">
                      <CardTitle className="flex items-center theme-text theme-responsive-text">
                        <UserCog className="h-5 w-5 mr-2 text-primary" />
                        User Management
                      </CardTitle>
                      <CardDescription className="theme-text">
                        Manage system users and permissions
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="theme-compact-padding">
                      <p className="text-sm text-muted-foreground mb-4 theme-text">
                        Create, update, and manage user accounts and their access levels.
                      </p>
                      <Button
                        onClick={() => router.push("/dashboard/users")}
                        className="w-full theme-button theme-touch-target theme-focusable theme-transition"
                      >
                        Manage Users
                      </Button>
                    </CardContent>
                  </Card>

                  <Card className="border-border shadow-sm rounded-xl hover:shadow-md transition-shadow">
                    <CardHeader className="theme-compact-padding">
                      <CardTitle className="flex items-center theme-text theme-responsive-text">
                        <Settings className="h-5 w-5 mr-2 text-primary" />
                        System Settings
                      </CardTitle>
                      <CardDescription className="theme-text">
                        Configure global system preferences
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="theme-compact-padding">
                      <p className="text-sm text-muted-foreground mb-4 theme-text">
                        Adjust system-wide settings, notifications, and default behaviors.
                      </p>
                      <Button
                        variant="outline"
                        onClick={() => router.push("/dashboard/settings")}
                        className="w-full theme-button theme-touch-target theme-focusable theme-transition"
                      >
                        System Settings
                      </Button>
                    </CardContent>
                  </Card>

                  {hasMinimumRole(UserRole.ROOT) && (
                    <Card className="border-red-200 bg-red-50/50 dark:bg-red-950/20 dark:border-red-800 shadow-sm rounded-xl hover:shadow-md transition-shadow">
                      <CardHeader className="theme-compact-padding">
                        <CardTitle className="flex items-center theme-text theme-responsive-text">
                          <ShieldCheck className="h-5 w-5 mr-2 text-red-600 dark:text-red-400" />
                          System Administration
                        </CardTitle>
                        <CardDescription className="theme-text">
                          Advanced system operations and maintenance
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="theme-compact-padding">
                        <p className="text-sm text-muted-foreground mb-4 theme-text">
                          Access advanced system controls, logs, and maintenance tools.
                        </p>
                        <Button
                          variant="destructive"
                          onClick={() => router.push("/dashboard/admin")}
                          className="w-full theme-button theme-touch-target theme-focusable theme-transition"
                        >
                          System Admin Panel
                        </Button>
                      </CardContent>
                    </Card>
                  )}
                </div>
              
                {/* Role Information Card */}
                <Card className="border-amber-200 bg-amber-50/50 dark:bg-amber-950/20 dark:border-amber-800 shadow-sm rounded-xl">
                  <CardHeader className="theme-compact-padding">
                    <CardTitle className="theme-text theme-responsive-text">Administrative Information</CardTitle>
                    <CardDescription className="theme-text">
                      Current role and system access levels
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="theme-compact-padding">
                    <div className="space-y-4">
                      <div className="flex items-center gap-2">
                        <span className="text-sm text-foreground theme-text">Your current role:</span>
                        <Badge 
                          variant="outline" 
                          className="font-semibold theme-rounded theme-text"
                        >
                          {user?.role}
                        </Badge>
                      </div>
                    
                      <div className="space-y-3">
                        <h4 className="text-sm font-semibold text-foreground theme-text">Role Hierarchy:</h4>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {user?.role === UserRole.ROOT && (
                          <div className="flex items-center gap-2">
                            <Badge 
                              variant="outline" 
                              className="text-red-700 border-red-700 dark:text-red-400 dark:border-red-400 theme-rounded theme-text"
                            >
                              Root
                            </Badge>
                            <span className="text-sm text-muted-foreground theme-text">Complete system access</span>
                          </div>
                          )}
                          <div className="flex items-center gap-2">
                            <Badge 
                              variant="outline" 
                              className="text-purple-700 border-purple-700 dark:text-purple-400 dark:border-purple-400 theme-rounded theme-text"
                            >
                              Super Admin
                            </Badge>
                            <span className="text-sm text-muted-foreground theme-text">Administrative access</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <Badge 
                              variant="outline" 
                              className="text-blue-700 border-blue-700 dark:text-blue-400 dark:border-blue-400 theme-rounded theme-text"
                            >
                              Admin
                            </Badge>
                            <span className="text-sm text-muted-foreground theme-text">Management access</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <Badge 
                              variant="outline" 
                              className="text-green-700 border-green-700 dark:text-green-400 dark:border-green-400 theme-rounded theme-text"
                            >
                              Normal
                            </Badge>
                            <span className="text-sm text-muted-foreground theme-text">Standard access</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>
            )}
          </Tabs>
        </div>
      </PageShell>
    </>
    </ErrorBoundary>
  );
};

export default Dashboard;




