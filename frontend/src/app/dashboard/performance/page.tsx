'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  AlertTriangle, BarChart2, CheckCircle, ClipboardCheck, Eye, MessageSquare, Pencil, Plus, Star,
  Target, Trash2, Trophy, TrendingUp, Users,
} from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { StatusBadge } from '@/components/ui/status-badge';
import { ErrorState } from '@/components/ui/error-state';
import { ConfirmDialog, ReasonDialog } from '@/components/ui/confirm-dialog';
import { toast } from '@/components/ui/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { useHasAnyPermission, useHasPermission } from '@/components/PermissionGuard';
import { useRealtimeRefetch } from '@/hooks/useRealtimeRefetch';
import { formatDate } from '@/lib/format';
import { describeRequestError } from '@/lib/api/requestError';
import { scoreBand, TONE_TEXT_CLASS } from '@/lib/performanceBands';
import { feedbackAPI, type PerformanceFeedback } from '@/lib/api/feedbackAPI';
import performanceAPI, {
  memberName,
  type Goal,
  type PerformanceReview,
  type PerformanceStats,
  type PeriodParams,
  type Pip,
  type Scorecard,
  type TeamScorecardRow,
} from '@/lib/api/performanceAPI';
import ScorecardView, { useMetricText } from '@/components/performance/ScorecardView';
import {
  GoalProgressDialog, PipCheckInDialog, PipCloseDialog, PipDetailDialog, ReviewDetailDialog,
} from '@/components/performance/PerformanceDialogs';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const THIS_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: 5 }, (_, i) => THIS_YEAR - i);
const TABS = ['scorecard', 'team', 'reviews', 'goals', 'pips', 'feedback'] as const;
type Tab = (typeof TABS)[number];
const OPEN_REVIEW = new Set(['draft', 'pending', 'in_progress']);

type Section<T> = { rows: T; loading: boolean; error: unknown };
const initial = <T,>(rows: T): Section<T> => ({ rows, loading: true, error: null });

const average = (ratings?: Array<{ rating: number }>) =>
  ratings?.length ? (ratings.reduce((sum, r) => sum + r.rating, 0) / ratings.length).toFixed(1) : '—';

function PeriodPicker({ value, onChange }: { value: PeriodParams; onChange: (next: PeriodParams) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select value={value.period} onValueChange={(v) => onChange({ ...value, period: v as PeriodParams['period'] })}>
        <SelectTrigger className="w-32" aria-label="Period"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="monthly">Monthly</SelectItem>
          <SelectItem value="yearly">Yearly</SelectItem>
        </SelectContent>
      </Select>
      {value.period === 'monthly' && (
        <Select value={String(value.month)} onValueChange={(v) => onChange({ ...value, month: Number(v) })}>
          <SelectTrigger className="w-36" aria-label="Month"><SelectValue /></SelectTrigger>
          <SelectContent>
            {MONTHS.map((m, i) => <SelectItem key={m} value={String(i + 1)}>{m}</SelectItem>)}
          </SelectContent>
        </Select>
      )}
      <Select value={String(value.year)} onValueChange={(v) => onChange({ ...value, year: Number(v) })}>
        <SelectTrigger className="w-28" aria-label="Year"><SelectValue /></SelectTrigger>
        <SelectContent>
          {YEARS.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}

function SectionBody<T>({
  section, empty, emptyText, onRetry, children,
}: {
  section: Section<T>;
  empty: boolean;
  emptyText: string;
  onRetry: () => void;
  children: React.ReactNode;
}) {
  if (section.loading) return <p className="py-8 text-center text-muted-foreground">Loading…</p>;
  if (section.error) return <ErrorState compact error={section.error} fallback="These records could not be loaded." onRetry={onRetry} />;
  if (empty) return <p className="py-8 text-center text-muted-foreground">{emptyText}</p>;
  return <>{children}</>;
}

function PerformanceContent() {
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const myUserId = user?._id ? String(user._id) : '';

  const canSeeOrg = useHasPermission('view_team_performance');
  const canCreatePerformance = useHasPermission('create_performance');
  const canUpdatePerformance = useHasPermission('update_performance');
  const canClosePip = useHasAnyPermission(['update_performance', 'approve_performance']);
  const canDeletePerformance = useHasPermission('delete_performance');
  const canCreateGoals = useHasPermission('create_goals');
  const canUpdateGoals = useHasPermission('update_goals');
  const canDeleteGoals = useHasPermission('delete_goals');
  const canViewChampion = useHasAnyPermission(['view_champion', 'manage_champion']);
  const metricText = useMetricText();

  const requestedTab = searchParams?.get('tab') as Tab | null;
  const [tab, setTab] = useState<Tab>(requestedTab && TABS.includes(requestedTab) ? requestedTab : 'scorecard');

  const [stats, setStats] = useState<PerformanceStats | null>(null);
  const [reviews, setReviews] = useState<Section<PerformanceReview[]>>(initial([]));
  const [goals, setGoals] = useState<Section<Goal[]>>(initial([]));
  const [pips, setPips] = useState<Section<Pip[]>>(initial([]));
  const [feedback, setFeedback] = useState<Section<PerformanceFeedback[]>>(initial([]));

  const now = new Date();
  const [period, setPeriod] = useState<PeriodParams>({ period: 'monthly', year: now.getFullYear(), month: now.getMonth() + 1 });
  // Whose scorecard is open: your own unless an organisation-wide viewer picked someone.
  const [subject, setSubject] = useState<{ userId: string; name: string } | null>(null);
  const [scorecard, setScorecard] = useState<Section<Scorecard | null>>(initial(null));
  const [team, setTeam] = useState<Section<TeamScorecardRow[]>>({ rows: [], loading: false, error: null });

  const [viewingReview, setViewingReview] = useState<PerformanceReview | null>(null);
  const [acknowledging, setAcknowledging] = useState<PerformanceReview | null>(null);
  const [deletingReview, setDeletingReview] = useState<PerformanceReview | null>(null);
  const [updatingGoal, setUpdatingGoal] = useState<Goal | null>(null);
  const [deletingGoal, setDeletingGoal] = useState<Goal | null>(null);
  const [viewingPip, setViewingPip] = useState<Pip | null>(null);
  const [checkInPip, setCheckInPip] = useState<Pip | null>(null);
  const [closingPip, setClosingPip] = useState<Pip | null>(null);
  const [deletingPip, setDeletingPip] = useState<Pip | null>(null);

  const load = useCallback(async () => {
    const settle = async <T,>(fn: () => Promise<T>, set: (s: Section<T>) => void, fallback: T) => {
      try {
        set({ rows: await fn(), loading: false, error: null });
      } catch (error) {
        set({ rows: fallback, loading: false, error });
      }
    };
    await Promise.all([
      performanceAPI.getStats().then(setStats).catch(() => setStats(null)),
      settle(() => performanceAPI.listReviews(), setReviews, [] as PerformanceReview[]),
      settle(() => performanceAPI.listGoals(), setGoals, [] as Goal[]),
      settle(() => performanceAPI.listPips(), setPips, [] as Pip[]),
      settle(async () => {
        const rows = await feedbackAPI.getPerformanceFeedback();
        return Array.isArray(rows) ? rows : [];
      }, setFeedback, [] as PerformanceFeedback[]),
    ]);
  }, []);

  useEffect(() => { load(); }, [load]);
  useRealtimeRefetch('performance:updated', load);

  const scorecardUserId = subject?.userId ?? myUserId;
  const periodKey = `${period.period}-${period.year}-${period.month}`;

  const loadScorecard = useCallback(async () => {
    if (!scorecardUserId) return;
    setScorecard((s) => ({ ...s, loading: true, error: null }));
    try {
      const params: PeriodParams = period.period === 'monthly' ? period : { period: 'yearly', year: period.year };
      setScorecard({ rows: await performanceAPI.getScorecard(scorecardUserId, params), loading: false, error: null });
    } catch (error) {
      setScorecard({ rows: null, loading: false, error });
    }
    // periodKey stands for `period`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scorecardUserId, periodKey]);

  const loadTeam = useCallback(async () => {
    if (!canSeeOrg) return;
    setTeam((s) => ({ ...s, loading: true, error: null }));
    try {
      const params: PeriodParams = period.period === 'monthly' ? period : { period: 'yearly', year: period.year };
      const data = await performanceAPI.getTeamScorecards(params);
      setTeam({ rows: data.users ?? [], loading: false, error: null });
    } catch (error) {
      setTeam({ rows: [], loading: false, error });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canSeeOrg, periodKey]);

  useEffect(() => { if (tab === 'scorecard') loadScorecard(); }, [tab, loadScorecard]);
  useEffect(() => { if (tab === 'team') loadTeam(); }, [tab, loadTeam]);

  const isMe = useCallback(
    (m?: { userId?: string } | null) => !!m?.userId && !!myUserId && String(m.userId) === myUserId,
    [myUserId],
  );

  const acknowledge = async (comments: string) => {
    if (!acknowledging) return;
    await performanceAPI.acknowledgeReview(acknowledging._id, comments || undefined);
    toast({ title: 'Review acknowledged' });
    await load();
  };

  const removeReview = async () => {
    if (!deletingReview) return;
    await performanceAPI.deleteReview(deletingReview._id);
    toast({ title: 'Review deleted' });
    await load();
  };

  const removeGoal = async () => {
    if (!deletingGoal) return;
    await performanceAPI.deleteGoal(deletingGoal._id);
    toast({ title: 'Goal deleted' });
    await load();
  };

  const removePip = async () => {
    if (!deletingPip) return;
    await performanceAPI.deletePip(deletingPip._id);
    toast({ title: 'Plan deleted' });
    await load();
  };

  const openScorecardFor = (row: TeamScorecardRow) => {
    setSubject({ userId: String(row.userId), name: row.name });
    setTab('scorecard');
  };

  const statTiles = useMemo(() => [
    { label: 'Reviews', value: stats?.totalReviews ?? 0, icon: ClipboardCheck },
    { label: 'Active goals', value: stats?.activeGoals ?? 0, icon: Target },
    { label: '360° feedback', value: stats?.totalFeedback ?? 0, icon: MessageSquare },
    { label: 'Active improvement plans', value: stats?.activePIPs ?? 0, icon: AlertTriangle },
  ], [stats]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Performance"
        description={stats?.scope === 'organization'
          ? 'Reviews, goals, feedback and improvement plans across the organisation'
          : 'Your reviews, goals and feedback, and those of the people who report to you'}
        icon={BarChart2}
        actions={canViewChampion ? (
          <Link href="/dashboard/performance/champion">
            <Button variant="outline" size="sm"><Trophy className="mr-2 h-4 w-4" />Champion of the Month</Button>
          </Link>
        ) : undefined}
      />

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {statTiles.map(({ label, value, icon: Icon }) => (
          <Card key={label}>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium">{label}</CardTitle>
              <Icon className="h-4 w-4 text-muted-foreground" aria-hidden />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{value}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="space-y-4">
        <TabsList className="flex h-auto flex-wrap">
          <TabsTrigger value="scorecard">Scorecard</TabsTrigger>
          {canSeeOrg && <TabsTrigger value="team">Team overview</TabsTrigger>}
          <TabsTrigger value="reviews">Reviews</TabsTrigger>
          <TabsTrigger value="goals">Goals</TabsTrigger>
          <TabsTrigger value="pips">Improvement plans</TabsTrigger>
          <TabsTrigger value="feedback">360° feedback</TabsTrigger>
        </TabsList>

        {/* ── Scorecard ── */}
        <TabsContent value="scorecard" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-semibold">{subject ? `${subject.name} — scorecard` : 'My scorecard'}</h2>
              {subject && (
                <Button variant="ghost" size="sm" onClick={() => setSubject(null)}>Back to mine</Button>
              )}
            </div>
            <PeriodPicker value={period} onChange={setPeriod} />
          </div>
          {scorecard.loading ? (
            <p className="py-8 text-center text-muted-foreground">Loading scorecard…</p>
          ) : scorecard.error ? (
            <ErrorState error={scorecard.error} fallback="The scorecard could not be loaded." onRetry={loadScorecard} />
          ) : scorecard.rows ? (
            <ScorecardView data={scorecard.rows} />
          ) : null}
        </TabsContent>

        {/* ── Team overview (organisation-wide viewers) ── */}
        {canSeeOrg && (
          <TabsContent value="team" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-semibold">Team overview</h2>
              <PeriodPicker value={period} onChange={setPeriod} />
            </div>
            <Card>
              <CardContent className="overflow-x-auto p-0">
                {team.loading ? (
                  <p className="py-8 text-center text-muted-foreground">Loading…</p>
                ) : team.error ? (
                  <ErrorState compact error={team.error} fallback="The team overview could not be loaded." onRetry={loadTeam} />
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Team member</TableHead>
                        <TableHead className="text-right">Consistency</TableHead>
                        <TableHead className="text-right">Quality</TableHead>
                        <TableHead className="text-right">Punctuality</TableHead>
                        <TableHead className="text-right">Regularity</TableHead>
                        <TableHead className="text-right">Tasks done</TableHead>
                        <TableHead className="text-right"><span className="sr-only">Actions</span></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {team.rows.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">No scored work in this period.</TableCell>
                        </TableRow>
                      ) : team.rows.map((row) => (
                        <TableRow key={String(row.userId)}>
                          <TableCell>
                            <div className="font-medium">{row.name}</div>
                            {row.email && <div className="text-xs text-muted-foreground">{row.email}</div>}
                          </TableCell>
                          {[row.consistencyScore, row.qualityScore, row.punctualityScore, row.regularityScore].map((v, i) => (
                            <TableCell key={i} className={`text-right font-medium ${TONE_TEXT_CLASS[scoreBand(v).tone]}`}>{metricText(v)}</TableCell>
                          ))}
                          <TableCell className="text-right text-muted-foreground">{row.totalCompleted}/{row.totalTasks}</TableCell>
                          <TableCell className="text-right">
                            <Button variant="ghost" size="sm" onClick={() => openScorecardFor(row)}>
                              <Users className="mr-1 h-4 w-4" />Scorecard
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        )}

        {/* ── Reviews ── */}
        <TabsContent value="reviews" className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-semibold">Performance reviews</h2>
            {canCreatePerformance && (
              <Link href="/dashboard/performance/reviews/create">
                <Button size="sm"><Plus className="mr-2 h-4 w-4" />New review</Button>
              </Link>
            )}
          </div>
          <Card>
            <CardContent className="overflow-x-auto pt-6">
              <SectionBody section={reviews} empty={reviews.rows.length === 0} emptyText="No performance reviews yet." onRetry={load}>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Team member</TableHead>
                      <TableHead>Reviewer</TableHead>
                      <TableHead>Cycle</TableHead>
                      <TableHead>Period</TableHead>
                      <TableHead>Rating</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {reviews.rows.map((review) => {
                      const reviewer = isMe(review.reviewer);
                      const subjectIsMe = isMe(review.teamMember);
                      const open = OPEN_REVIEW.has(review.status);
                      const mayDelete = (canCreatePerformance || canDeletePerformance) && ((reviewer && open) || canSeeOrg);
                      return (
                        <TableRow key={review._id}>
                          <TableCell className="font-medium">{memberName(review.teamMember)}{subjectIsMe && <Badge variant="outline" className="ml-2">You</Badge>}</TableCell>
                          <TableCell>{memberName(review.reviewer)}</TableCell>
                          <TableCell>{review.reviewCycle}</TableCell>
                          <TableCell className="whitespace-nowrap">
                            {formatDate(review.reviewPeriod?.startDate)} – {formatDate(review.reviewPeriod?.endDate)}
                          </TableCell>
                          <TableCell>{typeof review.overallRating === 'number' ? `${review.overallRating} / 5` : '—'}</TableCell>
                          <TableCell><StatusBadge status={review.status} /></TableCell>
                          <TableCell className="text-right">
                            <div className="flex justify-end gap-1">
                              <Button variant="ghost" size="sm" onClick={() => setViewingReview(review)} aria-label={`View review of ${memberName(review.teamMember)}`}>
                                <Eye className="h-4 w-4" />
                              </Button>
                              {reviewer && open && (canCreatePerformance || canUpdatePerformance) && (
                                <Link href={`/dashboard/performance/reviews/create?id=${review._id}`}>
                                  <Button variant="ghost" size="sm"><Pencil className="mr-1 h-4 w-4" />Continue</Button>
                                </Link>
                              )}
                              {subjectIsMe && review.status === 'completed' && (
                                <Button variant="outline" size="sm" onClick={() => setAcknowledging(review)}>
                                  <CheckCircle className="mr-1 h-4 w-4" />Acknowledge
                                </Button>
                              )}
                              {mayDelete && (
                                <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setDeletingReview(review)} aria-label="Delete review">
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </SectionBody>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── Goals ── */}
        <TabsContent value="goals" className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-semibold">Goals and OKRs</h2>
            {canCreateGoals && (
              <Link href="/dashboard/performance/goals/create">
                <Button size="sm"><Plus className="mr-2 h-4 w-4" />New goal</Button>
              </Link>
            )}
          </div>
          <Card>
            <CardContent className="overflow-x-auto pt-6">
              <SectionBody section={goals} empty={goals.rows.length === 0} emptyText="No goals set yet." onRetry={load}>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Team member</TableHead>
                      <TableHead>Goal</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead className="w-40">Progress</TableHead>
                      <TableHead>Due</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {goals.rows.map((goal) => {
                      const progress = Math.max(0, Math.min(100, Number(goal.progress) || 0));
                      return (
                        <TableRow key={goal._id}>
                          <TableCell className="font-medium">{memberName(goal.teamMember)}</TableCell>
                          <TableCell>{goal.title}</TableCell>
                          <TableCell>{goal.type}</TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <Progress value={progress} className="h-2" />
                              <span className="w-10 text-right text-xs text-muted-foreground">{Math.round(progress)}%</span>
                            </div>
                          </TableCell>
                          <TableCell className="whitespace-nowrap">{formatDate(goal.dueDate)}</TableCell>
                          <TableCell><StatusBadge status={goal.status} /></TableCell>
                          <TableCell className="text-right">
                            <div className="flex justify-end gap-1">
                              {canUpdateGoals && (
                                <Button variant="ghost" size="sm" onClick={() => setUpdatingGoal(goal)}>
                                  <TrendingUp className="mr-1 h-4 w-4" />Update
                                </Button>
                              )}
                              {canDeleteGoals && (
                                <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setDeletingGoal(goal)} aria-label={`Delete goal ${goal.title}`}>
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </SectionBody>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── Improvement plans ── */}
        <TabsContent value="pips" className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-semibold">Performance improvement plans</h2>
            {canCreatePerformance && (
              <Link href="/dashboard/performance/pips/create">
                <Button size="sm"><Plus className="mr-2 h-4 w-4" />New plan</Button>
              </Link>
            )}
          </div>
          <Card>
            <CardContent className="overflow-x-auto pt-6">
              <SectionBody section={pips} empty={pips.rows.length === 0} emptyText="No improvement plans." onRetry={load}>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Team member</TableHead>
                      <TableHead>Plan</TableHead>
                      <TableHead>Manager</TableHead>
                      <TableHead>Period</TableHead>
                      <TableHead>Check-ins</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pips.rows.map((pip) => {
                      // The plan's manager (or an organisation-wide reviewer) acts on it; never its subject.
                      const mayAct = pip.status === 'active' && !isMe(pip.teamMember) && (isMe(pip.manager) || canSeeOrg);
                      return (
                        <TableRow key={pip._id}>
                          <TableCell className="font-medium">{memberName(pip.teamMember)}</TableCell>
                          <TableCell>{pip.title}</TableCell>
                          <TableCell>{memberName(pip.manager)}</TableCell>
                          <TableCell className="whitespace-nowrap">{formatDate(pip.startDate)} – {formatDate(pip.endDate)}</TableCell>
                          <TableCell>{pip.checkIns?.length ?? 0}</TableCell>
                          <TableCell><StatusBadge status={pip.status} /></TableCell>
                          <TableCell className="text-right">
                            <div className="flex justify-end gap-1">
                              <Button variant="ghost" size="sm" onClick={() => setViewingPip(pip)} aria-label={`View plan ${pip.title}`}>
                                <Eye className="h-4 w-4" />
                              </Button>
                              {mayAct && canUpdatePerformance && (
                                <Button variant="ghost" size="sm" onClick={() => setCheckInPip(pip)}>Check-in</Button>
                              )}
                              {mayAct && canClosePip && (
                                <Button variant="outline" size="sm" onClick={() => setClosingPip(pip)}>Close</Button>
                              )}
                              {canSeeOrg && canDeletePerformance && (
                                <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setDeletingPip(pip)} aria-label={`Delete plan ${pip.title}`}>
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </SectionBody>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── 360° feedback ── */}
        <TabsContent value="feedback" className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-semibold">360° feedback</h2>
            <Link href="/dashboard/performance/feedback/create">
              <Button size="sm"><Plus className="mr-2 h-4 w-4" />Give feedback</Button>
            </Link>
          </div>
          <Card>
            <CardContent className="overflow-x-auto pt-6">
              <SectionBody section={feedback} empty={feedback.rows.length === 0} emptyText="No feedback yet." onRetry={load}>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>About</TableHead>
                      <TableHead>From</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Average rating</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead className="text-right"><span className="sr-only">Open</span></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {feedback.rows.map((f) => (
                      <TableRow key={f._id}>
                        <TableCell className="font-medium">{f.teamMember ? memberName(f.teamMember) : 'Former team member'}</TableCell>
                        <TableCell>
                          {f.provider
                            ? <>{f.provider.name}{f.isAnonymous && <Badge variant="outline" className="ml-2">Anonymous</Badge>}</>
                            : <span className="italic text-muted-foreground">Anonymous</span>}
                        </TableCell>
                        <TableCell className="capitalize">{f.feedbackType}</TableCell>
                        <TableCell>
                          <span className="flex items-center gap-1">
                            <Star className="h-3.5 w-3.5 text-warning" aria-hidden />{average(f.ratings)}
                          </span>
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">{formatDate(f.submittedAt || f.createdAt)}</TableCell>
                        <TableCell className="text-right">
                          <Link href={`/dashboard/performance/feedback/${f._id}`}>
                            <Button variant="ghost" size="sm" aria-label="Open feedback"><Eye className="h-4 w-4" /></Button>
                          </Link>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </SectionBody>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <ReviewDetailDialog review={viewingReview} onOpenChange={(open) => !open && setViewingReview(null)} />
      <ReasonDialog
        open={!!acknowledging}
        onOpenChange={(open) => !open && setAcknowledging(null)}
        title="Acknowledge your review"
        description="Confirms you have read the review. You can add your own comments; they are kept with it."
        label="Your comments (optional)"
        minLength={0}
        maxLength={4000}
        confirmLabel="Acknowledge"
        onSubmit={async (comments) => {
          try {
            await acknowledge(comments);
          } catch (error) {
            toast({ title: 'Could not acknowledge the review', description: describeRequestError(error, 'Please try again'), variant: 'destructive' });
            throw error;
          }
        }}
      />
      <ConfirmDialog
        open={!!deletingReview}
        onOpenChange={(open) => !open && setDeletingReview(null)}
        destructive
        title="Delete this review?"
        description={deletingReview ? `The ${deletingReview.reviewCycle} review of ${memberName(deletingReview.teamMember)} is removed permanently.` : undefined}
        confirmLabel="Delete review"
        onConfirm={removeReview}
      />
      <GoalProgressDialog goal={updatingGoal} onOpenChange={(open) => !open && setUpdatingGoal(null)} onSaved={load} />
      <ConfirmDialog
        open={!!deletingGoal}
        onOpenChange={(open) => !open && setDeletingGoal(null)}
        destructive
        title="Delete this goal?"
        description={deletingGoal ? `"${deletingGoal.title}" is removed permanently.` : undefined}
        confirmLabel="Delete goal"
        onConfirm={removeGoal}
      />
      <PipDetailDialog pip={viewingPip} onOpenChange={(open) => !open && setViewingPip(null)} />
      <PipCheckInDialog pip={checkInPip} onOpenChange={(open) => !open && setCheckInPip(null)} onSaved={load} />
      <PipCloseDialog pip={closingPip} onOpenChange={(open) => !open && setClosingPip(null)} onSaved={load} />
      <ConfirmDialog
        open={!!deletingPip}
        onOpenChange={(open) => !open && setDeletingPip(null)}
        destructive
        title="Delete this improvement plan?"
        description="Deleting removes the plan and its check-ins. To end a plan, close it instead."
        confirmLabel="Delete plan"
        onConfirm={removePip}
      />
    </div>
  );
}

export default function PerformancePage() {
  return (
    <PageShell>
      <Suspense fallback={null}>
        <PerformanceContent />
      </Suspense>
    </PageShell>
  );
}
