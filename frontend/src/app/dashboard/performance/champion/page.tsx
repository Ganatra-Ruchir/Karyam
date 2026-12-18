'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft, CheckCircle, Crown, Medal, Megaphone, RefreshCw, ShieldAlert, ThumbsDown, ThumbsUp, Trophy,
} from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { StatusBadge } from '@/components/ui/status-badge';
import { ErrorState } from '@/components/ui/error-state';
import { SubmitButton } from '@/components/ui/submit-button';
import { ConfirmDialog, ReasonDialog } from '@/components/ui/confirm-dialog';
import { toast } from '@/components/ui/use-toast';
import TeamMemberPicker from '@/components/hr/TeamMemberPicker';
import { useHasAnyPermission, useHasPermission } from '@/components/PermissionGuard';
import { useAuth } from '@/contexts/AuthContext';
import { useRealtimeRefetch } from '@/hooks/useRealtimeRefetch';
import { describeRequestError } from '@/lib/api/requestError';
import { formatImprovement, improvementBand, scoreBand, TONE_TEXT_CLASS } from '@/lib/performanceBands';
import { championAPI } from '@/lib/api/feedbackAPI';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const THIS_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: 5 }, (_, i) => THIS_YEAR - i);
const LIVE = new Set(['pending', 'approved', 'announced']);

interface ChampionMember {
  _id: string;
  firstName?: string;
  lastName?: string;
  department?: string;
  position?: string;
}

interface ChampionScores {
  consistencyScore: number;
  qualityScore: number;
  punctualityScore: number;
  regularityScore: number;
  taskLoadScore?: number;
  improvementRate?: number;
  compositeScore: number;
}

interface ScoreRow extends ChampionScores {
  userId: string;
  teamMember: ChampionMember | null;
  eligible: boolean;
  totalTasks: number;
  totalCompleted: number;
  improvementRate: number;
  taskLoadScore: number;
}

interface ChampionRecord {
  _id: string;
  userId?: string;
  teamMember: ChampionMember | null;
  month: number;
  year: number;
  status: 'pending' | 'approved' | 'rejected' | 'announced';
  scores: ChampionScores;
  nominationNote?: string;
  rejectionReason?: string;
  manualNomination?: boolean;
  nominatedBy?: { name?: string } | null;
  reviewedBy?: { name?: string } | null;
}

const fullName = (m?: ChampionMember | null) =>
  m ? `${m.firstName ?? ''} ${m.lastName ?? ''}`.trim() || 'Unknown' : 'Former team member';

function RankBadge({ rank }: { rank: number }) {
  if (rank === 1) return <span className="flex items-center gap-1 font-bold text-warning"><Crown className="h-4 w-4" aria-hidden />1st</span>;
  const suffix = rank === 2 ? 'nd' : rank === 3 ? 'rd' : 'th';
  return <span className={rank <= 3 ? 'font-bold' : 'text-sm text-muted-foreground'}>{rank}{suffix}</span>;
}

export default function ChampionPage() {
  const { user } = useAuth();
  const myUserId = user?._id ? String(user._id) : '';
  const canView = useHasAnyPermission(['view_champion', 'manage_champion']);
  const canManage = useHasPermission('manage_champion');
  // Bands for everyone; the raw percentage is the privileged extra.
  const exact = useHasPermission('view_team_member_performance_metrics');
  const metricText = useCallback((v: number) => (exact ? `${v}%` : scoreBand(v).label), [exact]);

  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [scores, setScores] = useState<ScoreRow[]>([]);
  const [scoresError, setScoresError] = useState<unknown>(null);
  const [champions, setChampions] = useState<ChampionRecord[]>([]);
  const [announced, setAnnounced] = useState<ChampionRecord[]>([]);
  const [loading, setLoading] = useState(false);

  const [nominating, setNominating] = useState<{ teamMember: string; note: string } | null>(null);
  const [savingNomination, setSavingNomination] = useState(false);
  const [autoNominating, setAutoNominating] = useState(false);
  const [approving, setApproving] = useState<ChampionRecord | null>(null);
  const [rejecting, setRejecting] = useState<ChampionRecord | null>(null);
  const [announcing, setAnnouncing] = useState<ChampionRecord | null>(null);

  const load = useCallback(async () => {
    if (!canView) return;
    setLoading(true);
    const [scoreResult, announcedResult, allResult] = await Promise.allSettled([
      championAPI.getScores(year, month),
      championAPI.getAnnounced(),
      canManage ? championAPI.getAll() : Promise.resolve([]),
    ]);
    if (scoreResult.status === 'fulfilled') {
      setScores(Array.isArray(scoreResult.value?.scores) ? scoreResult.value.scores : []);
      setScoresError(null);
    } else {
      setScores([]);
      setScoresError(scoreResult.reason);
    }
    if (announcedResult.status === 'fulfilled') setAnnounced(Array.isArray(announcedResult.value) ? announcedResult.value : []);
    if (allResult.status === 'fulfilled') setChampions(Array.isArray(allResult.value) ? allResult.value : []);
    else toast({ title: 'Could not load nominations', description: describeRequestError(allResult.reason, 'Please try again'), variant: 'destructive' });
    setLoading(false);
  }, [canView, canManage, year, month]);

  useEffect(() => { load(); }, [load]);
  useRealtimeRefetch('champion:updated', load, { enabled: canView });

  // One live nomination per month; a rejected one frees the month again.
  const liveForMonth = useMemo(
    () => champions.find((c) => c.year === year && c.month === month && LIVE.has(c.status)) ?? null,
    [champions, year, month],
  );
  const scoredIds = useMemo(() => new Set(scores.map((s) => s.teamMember?._id).filter(Boolean) as string[]), [scores]);
  const isMine = (userId?: string) => !!userId && userId === myUserId;

  const autoNominate = async () => {
    if (autoNominating) return;
    setAutoNominating(true);
    try {
      await championAPI.nominate(month, year);
      toast({ title: 'Top scorer nominated', description: 'The nomination is waiting for review.' });
      await load();
    } catch (error) {
      toast({ title: 'Could not nominate', description: describeRequestError(error, 'Nomination failed'), variant: 'destructive' });
    } finally {
      setAutoNominating(false);
    }
  };

  const submitNomination = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nominating?.teamMember || savingNomination) return;
    setSavingNomination(true);
    try {
      await championAPI.nominate(month, year, nominating.teamMember, nominating.note.trim() || undefined);
      toast({ title: 'Nominated', description: 'The nomination is waiting for review.' });
      setNominating(null);
      await load();
    } catch (error) {
      toast({ title: 'Could not nominate', description: describeRequestError(error, 'Nomination failed'), variant: 'destructive' });
    } finally {
      setSavingNomination(false);
    }
  };

  if (!canView) {
    return (
      <PageShell>
        <div className="flex min-h-[60vh] flex-col items-center justify-center space-y-4 text-center">
          <ShieldAlert className="h-12 w-12 text-muted-foreground" aria-hidden />
          <h2 className="text-xl font-semibold">Access denied</h2>
          <p className="max-w-sm text-sm text-muted-foreground">
            Viewing Champion of the Month needs the view_champion or manage_champion permission.
          </p>
          <Link href="/dashboard/performance">
            <Button variant="outline" size="sm"><ArrowLeft className="mr-2 h-4 w-4" />Back to Performance</Button>
          </Link>
        </div>
      </PageShell>
    );
  }

  const monthName = MONTHS[month - 1];

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title="Champion of the Month"
          description="Scores, nominations and announcements"
          icon={Trophy}
          breadcrumb={
            <Link href="/dashboard/performance">
              <Button variant="ghost" size="sm" className="h-8 w-8 p-0" aria-label="Back to Performance"><ArrowLeft className="h-4 w-4" /></Button>
            </Link>
          }
          actions={
            <Button variant="outline" size="sm" onClick={load} disabled={loading}>
              <RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Refresh
            </Button>
          }
        />

        <div className="flex flex-wrap items-center gap-3">
          <Select value={String(month)} onValueChange={(v) => setMonth(Number(v))}>
            <SelectTrigger className="w-36" aria-label="Month"><SelectValue /></SelectTrigger>
            <SelectContent>
              {MONTHS.map((m, i) => <SelectItem key={m} value={String(i + 1)}>{m}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
            <SelectTrigger className="w-28" aria-label="Year"><SelectValue /></SelectTrigger>
            <SelectContent>
              {YEARS.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
            </SelectContent>
          </Select>
          {canManage && !liveForMonth && (
            <>
              <SubmitButton type="button" size="sm" pending={autoNominating} onClick={autoNominate}>
                <Trophy className="mr-2 h-4 w-4" />Nominate top eligible scorer
              </SubmitButton>
              <Button size="sm" variant="outline" onClick={() => setNominating({ teamMember: '', note: '' })}>
                Nominate someone else
              </Button>
            </>
          )}
          {canManage && liveForMonth && (
            <p className="text-sm text-muted-foreground">
              {fullName(liveForMonth.teamMember)} is nominated for {monthName} {year} ({liveForMonth.status}).
            </p>
          )}
        </div>

        {announced.length > 0 && (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {announced.map((c) => (
              <Card key={c._id} className="border-2 border-warning">
                <CardContent className="pb-4 pt-5">
                  <div className="mb-3 flex items-center gap-3">
                    <div className="rounded-full bg-warning-subtle p-2"><Trophy className="h-5 w-5 text-warning" aria-hidden /></div>
                    <div>
                      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{MONTHS[c.month - 1]} {c.year}</p>
                      <p className="text-lg font-bold leading-tight">{fullName(c.teamMember)}</p>
                    </div>
                  </div>
                  <p className="mb-3 text-sm text-muted-foreground">
                    {[c.teamMember?.department, c.teamMember?.position].filter(Boolean).join(' · ')}
                  </p>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-muted-foreground">Composite score</span>
                    <span className="text-xl font-black text-warning">{metricText(c.scores?.compositeScore ?? 0)}</span>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <Medal className="h-4 w-4 text-warning" aria-hidden />Scores — {monthName} {year}
            </CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto p-0">
            {scoresError ? (
              <ErrorState compact error={scoresError} fallback="Scores could not be loaded." onRetry={load} />
            ) : scores.length === 0 ? (
              <div className="flex flex-col items-center justify-center space-y-3 py-16 text-center">
                <Medal className="h-10 w-10 text-muted-foreground" aria-hidden />
                <p className="font-semibold">{loading ? 'Loading scores…' : `No scored work for ${monthName} ${year}`}</p>
                <p className="text-sm text-muted-foreground">
                  Active team members are scored from work due or done in the month, reviewer ratings and attendance.
                </p>
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-12">Rank</TableHead>
                    <TableHead>Team member</TableHead>
                    <TableHead className="text-right">Consistency</TableHead>
                    <TableHead className="text-right">Quality</TableHead>
                    <TableHead className="text-right">Punctuality</TableHead>
                    <TableHead className="text-right">Regularity</TableHead>
                    <TableHead className="text-right">Task load</TableHead>
                    <TableHead className="text-right">Improvement</TableHead>
                    <TableHead className="text-right">Composite</TableHead>
                    <TableHead className="text-right">Tasks</TableHead>
                    {canManage && <TableHead className="text-right"><span className="sr-only">Actions</span></TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {scores.map((s, i) => (
                    <TableRow key={String(s.userId)}>
                      <TableCell><RankBadge rank={i + 1} /></TableCell>
                      <TableCell>
                        <div className="font-medium">{fullName(s.teamMember)}</div>
                        <div className="text-xs text-muted-foreground">
                          {s.teamMember?.department}
                          {!s.eligible && <Badge variant="outline" className="ml-2">Not eligible</Badge>}
                        </div>
                      </TableCell>
                      {[s.consistencyScore, s.qualityScore, s.punctualityScore, s.regularityScore, s.taskLoadScore].map((v, idx) => (
                        <TableCell key={idx} className={`text-right font-semibold ${TONE_TEXT_CLASS[scoreBand(v).tone]}`}>{metricText(v)}</TableCell>
                      ))}
                      <TableCell className={`text-right font-semibold ${TONE_TEXT_CLASS[improvementBand(s.improvementRate).tone]}`}>
                        {exact ? formatImprovement(s.improvementRate) : improvementBand(s.improvementRate).label}
                      </TableCell>
                      <TableCell className="text-right text-base font-black">{metricText(s.compositeScore)}</TableCell>
                      <TableCell className="text-right text-sm text-muted-foreground">{s.totalCompleted}/{s.totalTasks}</TableCell>
                      {canManage && (
                        <TableCell className="text-right">
                          {!liveForMonth && s.teamMember && !isMine(s.userId) && (
                            <Button size="sm" variant="ghost" onClick={() => setNominating({ teamMember: s.teamMember!._id, note: '' })}>
                              Nominate
                            </Button>
                          )}
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        {scores.length > 0 && (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {scores.slice(0, 3).map((s, i) => (
              <Card key={String(s.userId)} className={i === 0 ? 'border-2 border-warning' : ''}>
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-sm font-medium">
                    <RankBadge rank={i + 1} />{fullName(s.teamMember)}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {[
                    { label: 'Consistency', value: s.consistencyScore },
                    { label: 'Quality', value: s.qualityScore },
                    { label: 'Punctuality', value: s.punctualityScore },
                    { label: 'Regularity', value: s.regularityScore },
                    { label: 'Task load', value: s.taskLoadScore },
                  ].map(({ label, value }) => (
                    <div key={label} className="space-y-0.5">
                      <div className="flex justify-between text-xs">
                        <span className="text-muted-foreground">{label}</span>
                        <span className="font-medium">{metricText(value)}</span>
                      </div>
                      <Progress value={value} className="h-1.5" />
                    </div>
                  ))}
                  <div className="flex items-center justify-between border-t border-border pt-1">
                    <span className="text-xs text-muted-foreground">Composite</span>
                    <span className="text-lg font-black">{metricText(s.compositeScore)}</span>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}

        {canManage && champions.length > 0 && (
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <Trophy className="h-4 w-4 text-warning" aria-hidden />Nominations
              </CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Team member</TableHead>
                    <TableHead>Month</TableHead>
                    <TableHead className="text-right">Composite</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {champions.map((c) => {
                    const own = isMine(c.userId);
                    return (
                      <TableRow key={c._id}>
                        <TableCell>
                          <div className="font-medium">{fullName(c.teamMember)}</div>
                          {c.nominationNote && <div className="text-xs text-muted-foreground">{c.nominationNote}</div>}
                          {c.status === 'rejected' && c.rejectionReason && (
                            <div className="text-xs text-destructive">Rejected: {c.rejectionReason}</div>
                          )}
                        </TableCell>
                        <TableCell className="text-muted-foreground">{MONTHS[c.month - 1]} {c.year}</TableCell>
                        <TableCell className="text-right font-bold">{metricText(c.scores?.compositeScore ?? 0)}</TableCell>
                        <TableCell><StatusBadge status={c.status} /></TableCell>
                        <TableCell className="text-right">
                          <div className="flex flex-wrap justify-end gap-2">
                            {c.status === 'pending' && !own && (
                              <>
                                <Button size="sm" variant="outline" onClick={() => setApproving(c)}>
                                  <ThumbsUp className="mr-1 h-3.5 w-3.5" />Approve
                                </Button>
                                <Button size="sm" variant="outline" className="text-destructive" onClick={() => setRejecting(c)}>
                                  <ThumbsDown className="mr-1 h-3.5 w-3.5" />Reject
                                </Button>
                              </>
                            )}
                            {c.status === 'pending' && own && (
                              <span className="text-xs text-muted-foreground">Another reviewer decides your nomination</span>
                            )}
                            {c.status === 'approved' && (
                              <Button size="sm" onClick={() => setAnnouncing(c)}>
                                <Megaphone className="mr-1 h-3.5 w-3.5" />Announce
                              </Button>
                            )}
                            {c.status === 'announced' && (
                              <span className="flex items-center gap-1 text-xs font-medium text-success">
                                <CheckCircle className="h-3.5 w-3.5" aria-hidden />Announced
                              </span>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}
      </div>

      <Dialog open={!!nominating} onOpenChange={(open) => !open && !savingNomination && setNominating(null)}>
        <DialogContent>
          <form onSubmit={submitNomination}>
            <DialogHeader>
              <DialogTitle>Nominate for {monthName} {year}</DialogTitle>
              <DialogDescription>
                The nominee must be an active team member with scored work this month. Another reviewer approves the nomination.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div>
                <Label htmlFor="champion-nominee">Team member</Label>
                <TeamMemberPicker
                  id="champion-nominee"
                  value={nominating?.teamMember || null}
                  onChange={(id) => setNominating((n) => (n ? { ...n, teamMember: id ?? '' } : n))}
                />
                {nominating?.teamMember && !scoredIds.has(nominating.teamMember) && (
                  <p className="mt-1 text-xs text-warning">This team member has no scored work in {monthName} {year}.</p>
                )}
              </div>
              <div>
                <Label htmlFor="champion-note">Why (optional)</Label>
                <Textarea
                  id="champion-note"
                  rows={3}
                  maxLength={1000}
                  value={nominating?.note ?? ''}
                  onChange={(e) => setNominating((n) => (n ? { ...n, note: e.target.value } : n))}
                />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setNominating(null)} disabled={savingNomination}>Cancel</Button>
              <SubmitButton pending={savingNomination} disabled={!nominating?.teamMember}>Nominate</SubmitButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!approving}
        onOpenChange={(open) => !open && setApproving(null)}
        title="Approve this nomination?"
        description={approving ? `${fullName(approving.teamMember)} for ${MONTHS[approving.month - 1]} ${approving.year}. It can then be announced.` : undefined}
        confirmLabel="Approve"
        onConfirm={async () => {
          if (!approving) return;
          await championAPI.review(approving._id, 'approve');
          toast({ title: 'Nomination approved' });
          await load();
        }}
      />
      <ReasonDialog
        open={!!rejecting}
        onOpenChange={(open) => !open && setRejecting(null)}
        destructive
        title="Reject this nomination"
        description="The month can be nominated again after a rejection."
        label="Why is it being rejected?"
        minLength={5}
        maxLength={1000}
        confirmLabel="Reject"
        onSubmit={async (reason) => {
          if (!rejecting) return;
          await championAPI.review(rejecting._id, 'reject', reason);
          toast({ title: 'Nomination rejected' });
          await load();
        }}
      />
      <ConfirmDialog
        open={!!announcing}
        onOpenChange={(open) => !open && setAnnouncing(null)}
        title="Announce the champion?"
        description={announcing ? `Every active team member will be told that ${fullName(announcing.teamMember)} is Champion of ${MONTHS[announcing.month - 1]} ${announcing.year}.` : undefined}
        confirmLabel="Announce"
        onConfirm={async () => {
          if (!announcing) return;
          await championAPI.announce(announcing._id);
          toast({ title: 'Champion announced' });
          await load();
        }}
      />
    </PageShell>
  );
}
