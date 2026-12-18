'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Award, BookOpen, Calendar, Plus, TrendingUp, Users } from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import SkeletonLoader from '@/components/shared/SkeletonLoader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/use-toast';
import { useHasAnyPermission, useHasPermission } from '@/components/PermissionGuard';
import AddParticipantsDialog from '@/components/training/AddParticipantsDialog';
import CancelProgramDialog from '@/components/training/CancelProgramDialog';
import CertificationDialog from '@/components/training/CertificationDialog';
import ConfirmActionDialog, { type ConfirmRequest } from '@/components/training/ConfirmActionDialog';
import ProgramFormDialog from '@/components/training/ProgramFormDialog';
import RecordOutcomeDialog from '@/components/training/RecordOutcomeDialog';
import SkillGapDialog from '@/components/training/SkillGapDialog';
import { useAuth } from '@/contexts/AuthContext';
import { useRealtime } from '@/hooks/useRealtime';
import { describeRequestError } from '@/lib/api/requestError';
import { formatDate } from '@/lib/format';
import trainingAPI, {
  EMPTY_TRAINING_STATS,
  OPEN_ENROLLMENT_STATUSES,
  formatTrainingDay,
  passCriteriaText,
  type Certification,
  type Enrollment,
  type EnrollmentMember,
  type EnrollmentProgram,
  type EnrollmentStatus,
  type SkillGap,
  type TrainingProgram,
  type TrainingStats,
} from '@/lib/api/trainingAPI';

const TAB_KEY = 'trainingManagementTab';
const TABS = ['programs', 'enrollments', 'certifications', 'skillgaps'];

const memberOf = (e: Enrollment): EnrollmentMember | null =>
  e.teamMember && typeof e.teamMember === 'object' ? e.teamMember : null;
const programOf = (e: Enrollment): EnrollmentProgram | null =>
  e.program && typeof e.program === 'object' ? e.program : null;
const fullName = (m?: { firstName?: string; lastName?: string } | null) =>
  `${m?.firstName ?? ''} ${m?.lastName ?? ''}`.trim() || 'Team Member';
const instantDay = (value?: string) => (value ? formatDate(value) : '');

const ENROLLMENT_LABEL: Record<EnrollmentStatus, string> = {
  enrolled: 'Enrolled',
  'in-progress': 'In progress',
  completed: 'Completed',
  failed: 'Not passed',
  dropped: 'Ended',
};
const ENROLLMENT_TONE: Record<EnrollmentStatus, string> = {
  enrolled: 'bg-info-subtle text-info',
  'in-progress': 'bg-info-subtle text-info',
  completed: 'bg-success-subtle text-success',
  failed: 'bg-error-subtle text-error',
  dropped: 'bg-muted text-muted-foreground',
};
const PROGRAM_TONE: Record<TrainingProgram['status'], string> = {
  scheduled: 'bg-info-subtle text-info',
  ongoing: 'bg-warning-subtle text-warning',
  completed: 'bg-success-subtle text-success',
  cancelled: 'bg-muted text-muted-foreground',
};

const isOpenProgram = (p: TrainingProgram) => p.status === 'scheduled' || p.status === 'ongoing';

export default function TrainingManagement() {
  const { user } = useAuth();
  const canCreate = useHasPermission('create_training');
  const canEdit = useHasPermission('update_training');
  const canDelete = useHasPermission('delete_training');
  const canAssign = useHasPermission('enroll_training');
  const canRecord = useHasAnyPermission(['update_training', 'approve_training']);

  const [activeTab, setActiveTab] = useState('programs');
  const [programs, setPrograms] = useState<TrainingProgram[]>([]);
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [certifications, setCertifications] = useState<Certification[]>([]);
  const [skillGaps, setSkillGaps] = useState<SkillGap[]>([]);
  const [stats, setStats] = useState<TrainingStats>(EMPTY_TRAINING_STATS);
  const [categories, setCategories] = useState<Array<{ key: string; label: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [enrollmentStatus, setEnrollmentStatus] = useState<'all' | EnrollmentStatus>('all');

  const [programDialog, setProgramDialog] = useState<{ open: boolean; program: TrainingProgram | null }>({ open: false, program: null });
  const [participantsFor, setParticipantsFor] = useState<{ open: boolean; programId?: string }>({ open: false });
  const [cancelling, setCancelling] = useState<TrainingProgram | null>(null);
  const [outcomeFor, setOutcomeFor] = useState<Enrollment | null>(null);
  const [certOpen, setCertOpen] = useState(false);
  const [skillGapOpen, setSkillGapOpen] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    try {
      const [programsData, enrollmentsData, certsData, skillGapsData, statsData, categoriesData] = await Promise.all([
        trainingAPI.getPrograms(),
        trainingAPI.getEnrollments(),
        trainingAPI.getCertifications(),
        trainingAPI.getSkillGaps(),
        trainingAPI.getStats(),
        trainingAPI.getCategories(),
      ]);
      setPrograms(programsData);
      setEnrollments(enrollmentsData);
      setCertifications(certsData);
      setSkillGaps(skillGapsData);
      setStats(statsData);
      setCategories(categoriesData);
    } catch (error) {
      toast({ title: 'Error', description: describeRequestError(error, 'Failed to load training data'), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, []);

  // Socket events carry ids only; the page refetches over REST.
  useRealtime({
    events: {
      'training:programChanged': () => { void fetchData(); },
      'training:enrollmentChanged': () => { void fetchData(); },
    },
    pollingFn: fetchData,
  });

  useEffect(() => {
    void fetchData();
    try {
      const saved = localStorage.getItem(TAB_KEY);
      if (saved && TABS.includes(saved)) setActiveTab(saved);
    } catch {
      // Storage may be unavailable (private window); the default tab stands.
    }
  }, [fetchData]);

  const changeTab = (tab: string) => {
    setActiveTab(tab);
    try {
      localStorage.setItem(TAB_KEY, tab);
    } catch {
      // Not remembering the tab is harmless.
    }
  };

  const myEmail = (user?.email ?? '').toLowerCase();
  const isOwn = useCallback(
    (e: Enrollment) => !!myEmail && (memberOf(e)?.email ?? '').toLowerCase() === myEmail,
    [myEmail],
  );
  const myEnrollmentByProgram = useMemo(() => {
    const map = new Map<string, Enrollment>();
    for (const e of enrollments) {
      const program = programOf(e);
      if (program && isOwn(e)) map.set(program._id, e);
    }
    return map;
  }, [enrollments, isOwn]);

  const categoryLabel = (key: string) => categories.find((c) => c.key === key)?.label || key;
  const openPrograms = useMemo(() => programs.filter(isOpenProgram), [programs]);

  const q = searchQuery.trim().toLowerCase();
  const filteredPrograms = programs.filter((p) => !q || p.title?.toLowerCase().includes(q));
  const filteredEnrollments = enrollments.filter((e) => {
    if (enrollmentStatus !== 'all' && e.status !== enrollmentStatus) return false;
    if (!q) return true;
    return `${fullName(memberOf(e))} ${programOf(e)?.title ?? ''}`.toLowerCase().includes(q);
  });
  const filteredCerts = certifications.filter((c) => !q || `${c.name} ${fullName(c.teamMember)}`.toLowerCase().includes(q));
  const filteredSkillGaps = skillGaps.filter((s) => !q || fullName(s.teamMember).toLowerCase().includes(q));

  // ── Actions ────────────────────────────────────────────────────────────────

  const run = async (id: string, work: () => Promise<void>) => {
    setBusyId(id);
    try {
      await work();
    } finally {
      setBusyId(null);
    }
  };

  const handleSelfEnroll = (program: TrainingProgram) =>
    run(program._id, async () => {
      try {
        await trainingAPI.enrollSelf(program._id);
        toast({ title: 'Enrolled', description: `You are on "${program.title}"` });
        await fetchData();
      } catch (error) {
        toast({ title: 'Could not enrol', description: describeRequestError(error, 'Failed to enrol'), variant: 'destructive' });
      }
    });

  const requestDeleteProgram = (program: TrainingProgram) =>
    setConfirm({
      title: 'Delete programme?',
      description: `"${program.title}" will be removed. A programme anyone has been enrolled on cannot be deleted; cancel it instead.`,
      confirmLabel: 'Delete',
      destructive: true,
      action: async () => {
        try {
          await trainingAPI.deleteProgram(program._id);
          toast({ title: 'Programme deleted' });
          await fetchData();
        } catch (error) {
          const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
          if (response?.status === 409 && response.data?.code === 'HAS_ENROLLMENTS') {
            toast({ title: 'People are enrolled on it', description: 'Cancel the programme instead; it stays in their training record.' });
            if (canEdit && isOpenProgram(program)) setCancelling(program);
            return;
          }
          toast({ title: 'Could not delete', description: describeRequestError(error, 'The programme was not deleted'), variant: 'destructive' });
        }
      },
    });

  const requestWithdraw = (e: Enrollment) =>
    setConfirm({
      title: isOwn(e) ? 'Withdraw from this programme?' : 'Remove this enrolment?',
      description: `${fullName(memberOf(e))} — ${programOf(e)?.title ?? 'programme'}.`,
      confirmLabel: 'Withdraw',
      destructive: true,
      action: async () => {
        try {
          await trainingAPI.withdraw(e._id);
          toast({ title: 'Enrolment withdrawn' });
          await fetchData();
        } catch (error) {
          toast({ title: 'Could not withdraw', description: describeRequestError(error, 'Failed to withdraw'), variant: 'destructive' });
        }
      },
    });

  const handleIssueCertificate = (e: Enrollment) =>
    run(e._id, async () => {
      try {
        await trainingAPI.issueCertificate(e._id);
        toast({ title: 'Certificate issued', description: `${fullName(memberOf(e))} has been told.` });
        await fetchData();
      } catch (error) {
        toast({ title: 'Could not issue the certificate', description: describeRequestError(error, 'Nothing was issued'), variant: 'destructive' });
      }
    });

  /** Fetched rather than linked: the endpoint needs the bearer token. */
  const handleDownloadCertificate = (e: Enrollment) =>
    run(e._id, async () => {
      try {
        const { blob, filename } = await trainingAPI.downloadCertificate(e._id);
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (error) {
        toast({ title: 'Certificate not available', description: describeRequestError(error, 'The certificate could not be generated.'), variant: 'destructive' });
      }
    });

  const requestDeleteCert = (c: Certification) =>
    setConfirm({
      title: 'Delete certification?',
      description: `"${c.name}" held by ${fullName(c.teamMember)}.`,
      confirmLabel: 'Delete',
      destructive: true,
      action: async () => {
        try {
          await trainingAPI.deleteCertification(c._id);
          toast({ title: 'Certification deleted' });
          await fetchData();
        } catch (error) {
          toast({ title: 'Could not delete', description: describeRequestError(error, 'Failed to delete certification'), variant: 'destructive' });
        }
      },
    });

  const requestDeleteSkillGap = (s: SkillGap) =>
    setConfirm({
      title: 'Delete skill gap analysis?',
      description: `The analysis for ${fullName(s.teamMember)}.`,
      confirmLabel: 'Delete',
      destructive: true,
      action: async () => {
        try {
          await trainingAPI.deleteSkillGap(s._id);
          toast({ title: 'Analysis deleted' });
          await fetchData();
        } catch (error) {
          toast({ title: 'Could not delete', description: describeRequestError(error, 'Failed to delete analysis'), variant: 'destructive' });
        }
      },
    });

  // ── Render ─────────────────────────────────────────────────────────────────

  const statTiles: Array<{ label: string; value: string | number; icon: typeof BookOpen }> = [
    { label: 'Total Programs', value: stats.totalPrograms, icon: BookOpen },
    { label: 'Active Programs', value: stats.activePrograms, icon: Calendar },
    { label: 'Enrollments', value: stats.totalEnrollments, icon: Users },
    { label: 'Completion Rate', value: `${stats.completionRate}%`, icon: TrendingUp },
    { label: 'Certifications', value: stats.activeCertifications, icon: Award },
    { label: 'Skill Gaps', value: stats.openSkillGaps, icon: TrendingUp },
  ];

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title="Training & Development"
          description="Programmes, enrolments, outcomes, certifications and skill gaps"
          icon={BookOpen}
        />

        {loading ? (
          <SkeletonLoader type="card" count={6} />
        ) : (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
            {statTiles.map(({ label, value, icon: Icon }) => (
              <Card key={label}>
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <CardTitle className="text-sm font-medium">{label}</CardTitle>
                  <Icon className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent><div className="text-2xl font-bold">{value}</div></CardContent>
              </Card>
            ))}
          </div>
        )}

        <Tabs value={activeTab} onValueChange={changeTab}>
          <TabsList className="flex-wrap">
            <TabsTrigger value="programs">Programs</TabsTrigger>
            <TabsTrigger value="enrollments">Enrollments</TabsTrigger>
            <TabsTrigger value="certifications">Certifications</TabsTrigger>
            <TabsTrigger value="skillgaps">Skill Gaps</TabsTrigger>
          </TabsList>

          <TabsContent value="programs" className="space-y-4">
            <div className="flex flex-wrap gap-3">
              <Input placeholder="Search programmes..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="max-w-sm" />
              {canCreate && (
                <Button onClick={() => setProgramDialog({ open: true, program: null })}>
                  <Plus className="mr-2 h-4 w-4" />Add Program
                </Button>
              )}
            </div>
            {!loading && filteredPrograms.length === 0 && (
              <p className="py-8 text-center text-sm text-muted-foreground">No programmes yet.</p>
            )}
            <div className="grid gap-4">
              {filteredPrograms.map((p) => {
                const mine = myEnrollmentByProgram.get(p._id);
                const open = isOpenProgram(p);
                return (
                  <Card key={p._id}>
                    <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
                      <CardTitle className="text-lg">{p.title}</CardTitle>
                      <Badge className={PROGRAM_TONE[p.status]}>{p.status}</Badge>
                    </CardHeader>
                    <CardContent>
                      {p.description && <p className="mb-2 text-sm text-muted-foreground">{p.description}</p>}
                      <div className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
                        <span>Category: {categoryLabel(p.category)}</span>
                        <span>Duration: {p.duration}h</span>
                        <span>Dates: {formatTrainingDay(p.startDate)} – {formatTrainingDay(p.endDate)}</span>
                        <span>Mode: {p.mode}{p.location ? ` · ${p.location}` : ''}</span>
                        <span>Level: {p.level}</span>
                        {p.instructor && <span>Instructor: {p.instructor}</span>}
                        <span className="sm:col-span-2 text-muted-foreground">{passCriteriaText(p)}</span>
                        {p.status === 'cancelled' && p.cancellationReason && (
                          <span className="sm:col-span-2 text-muted-foreground">Cancelled: {p.cancellationReason}</span>
                        )}
                      </div>
                      <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-3">
                        {open && !mine && (
                          <Button size="sm" disabled={busyId === p._id} onClick={() => handleSelfEnroll(p)}>Enrol me</Button>
                        )}
                        {mine && (
                          <span className="self-center text-sm text-muted-foreground">You: {ENROLLMENT_LABEL[mine.status]}</span>
                        )}
                        {canAssign && open && (
                          <Button size="sm" variant="outline" onClick={() => setParticipantsFor({ open: true, programId: p._id })}>
                            Add participants
                          </Button>
                        )}
                        {canEdit && p.status !== 'cancelled' && (
                          <Button size="sm" variant="outline" onClick={() => setProgramDialog({ open: true, program: p })}>Edit</Button>
                        )}
                        {canEdit && open && (
                          <Button size="sm" variant="outline" onClick={() => setCancelling(p)}>Cancel programme</Button>
                        )}
                        {canDelete && (
                          <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => requestDeleteProgram(p)}>
                            Delete
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </TabsContent>

          <TabsContent value="enrollments" className="space-y-4">
            <div className="flex flex-wrap gap-3">
              <Input placeholder="Search by name or programme..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="max-w-sm" />
              <Select value={enrollmentStatus} onValueChange={(v) => setEnrollmentStatus(v as typeof enrollmentStatus)}>
                <SelectTrigger className="w-44" aria-label="Filter by status"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  {(Object.keys(ENROLLMENT_LABEL) as EnrollmentStatus[]).map((s) => (
                    <SelectItem key={s} value={s}>{ENROLLMENT_LABEL[s]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {canAssign && (
                <Button onClick={() => setParticipantsFor({ open: true })}>
                  <Plus className="mr-2 h-4 w-4" />Add Participants
                </Button>
              )}
            </div>
            {!loading && filteredEnrollments.length === 0 && (
              <p className="py-8 text-center text-sm text-muted-foreground">No enrolments to show.</p>
            )}
            <div className="grid gap-4">
              {filteredEnrollments.map((e) => {
                const member = memberOf(e);
                const program = programOf(e);
                const own = isOwn(e);
                const openStatus = OPEN_ENROLLMENT_STATUSES.includes(e.status);
                const busy = busyId === e._id;
                return (
                  <Card key={e._id}>
                    <CardContent className="pt-6">
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-foreground">
                          {fullName(member)} — {program?.title ?? 'Programme removed'}
                        </span>
                        <Badge className={ENROLLMENT_TONE[e.status]}>{ENROLLMENT_LABEL[e.status]}</Badge>
                      </div>
                      <div className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
                        <span>Enrolled: {instantDay(e.enrollmentDate)}{e.selfEnrolled ? ' (self)' : ''}</span>
                        {openStatus && <span>Progress: {e.progress}%</span>}
                        {e.completionDate && <span>Result recorded: {instantDay(e.completionDate)}</span>}
                        {typeof e.score === 'number' && <span>Score: {e.score}%</span>}
                        {typeof e.attendancePercent === 'number' && <span>Attendance: {e.attendancePercent}%</span>}
                        {e.status === 'completed' && (
                          <span>Certificate: {e.certificateIssued ? `issued ${instantDay(e.certificateIssuedAt)}` : 'not issued'}</span>
                        )}
                        {e.status === 'dropped' && e.dropReason && (
                          <span className="sm:col-span-2 text-muted-foreground">{e.dropReason}</span>
                        )}
                        {e.feedback && <span className="sm:col-span-2 text-muted-foreground">Feedback: {e.feedback}</span>}
                        {openStatus && program && <span className="sm:col-span-2 text-muted-foreground">{passCriteriaText(program)}</span>}
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2 border-t border-border pt-3">
                        {canRecord && openStatus && !own && (
                          <Button size="sm" onClick={() => setOutcomeFor(e)}>Record outcome</Button>
                        )}
                        {canRecord && e.status === 'completed' && !e.certificateIssued && !own && (
                          <Button size="sm" variant="outline" disabled={busy} onClick={() => handleIssueCertificate(e)}>
                            Issue certificate
                          </Button>
                        )}
                        {e.certificateIssued && (
                          <Button size="sm" variant="outline" disabled={busy} onClick={() => handleDownloadCertificate(e)}>
                            <Award className="mr-2 h-4 w-4" />
                            {busy ? 'Preparing…' : 'Download certificate'}
                          </Button>
                        )}
                        {(openStatus || e.status === 'dropped') && (own || canAssign) && (
                          <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => requestWithdraw(e)}>
                            {own ? 'Withdraw' : 'Remove'}
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </TabsContent>

          <TabsContent value="certifications" className="space-y-4">
            <div className="flex flex-wrap gap-3">
              <Input placeholder="Search certifications..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="max-w-sm" />
              {canEdit && (
                <Button onClick={() => setCertOpen(true)}><Plus className="mr-2 h-4 w-4" />Add Certification</Button>
              )}
            </div>
            {!loading && filteredCerts.length === 0 && (
              <p className="py-8 text-center text-sm text-muted-foreground">No certifications recorded.</p>
            )}
            <div className="grid gap-4">
              {filteredCerts.map((c) => (
                <Card key={c._id}>
                  <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
                    <CardTitle className="text-lg">{c.name}</CardTitle>
                    <Badge className={c.status === 'active' ? 'bg-success-subtle text-success' : 'bg-muted text-muted-foreground'}>{c.status}</Badge>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
                      <span>Team Member: {fullName(c.teamMember)}</span>
                      <span>Organisation: {c.issuingOrganization}</span>
                      <span>Issued: {instantDay(c.issueDate)}</span>
                      {c.expiryDate && <span>Expires: {instantDay(c.expiryDate)}</span>}
                      {c.skills?.length > 0 && <span className="sm:col-span-2">Skills: {c.skills.join(', ')}</span>}
                    </div>
                    {canDelete && (
                      <div className="mt-3 border-t border-border pt-3">
                        <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => requestDeleteCert(c)}>Delete</Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="skillgaps" className="space-y-4">
            <div className="flex flex-wrap gap-3">
              <Input placeholder="Search skill gaps..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="max-w-sm" />
              {canEdit && (
                <Button onClick={() => setSkillGapOpen(true)}><Plus className="mr-2 h-4 w-4" />Create Analysis</Button>
              )}
            </div>
            {!loading && filteredSkillGaps.length === 0 && (
              <p className="py-8 text-center text-sm text-muted-foreground">No skill gap analyses yet.</p>
            )}
            <div className="grid gap-4">
              {filteredSkillGaps.map((s) => (
                <Card key={s._id}>
                  <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
                    <CardTitle className="text-lg">{fullName(s.teamMember)}</CardTitle>
                    <Badge variant="secondary">{s.status}</Badge>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-2 text-sm">
                      <div className="text-muted-foreground">{[s.department, s.position].filter(Boolean).join(' · ')}</div>
                      {s.gaps?.length ? (
                        <>
                          <div className="font-semibold">Gaps identified</div>
                          {s.gaps.map((g, i) => (
                            <div key={i} className="ml-4">{g.skill}: {g.gap} level{g.gap === 1 ? '' : 's'} short</div>
                          ))}
                        </>
                      ) : (
                        <div>No gaps against the required skills.</div>
                      )}
                    </div>
                    {canDelete && (
                      <div className="mt-3 border-t border-border pt-3">
                        <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => requestDeleteSkillGap(s)}>Delete</Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          </TabsContent>
        </Tabs>

        <ProgramFormDialog
          open={programDialog.open}
          program={programDialog.program}
          categories={categories}
          onOpenChange={(open) => setProgramDialog((d) => ({ open, program: open ? d.program : null }))}
          onSaved={fetchData}
        />
        <AddParticipantsDialog
          open={participantsFor.open}
          programId={participantsFor.programId}
          programs={openPrograms}
          onOpenChange={(open) => setParticipantsFor((d) => ({ open, programId: open ? d.programId : undefined }))}
          onAdded={fetchData}
        />
        <CancelProgramDialog program={cancelling} onOpenChange={(open) => !open && setCancelling(null)} onCancelled={fetchData} />
        <RecordOutcomeDialog enrollment={outcomeFor} onOpenChange={(open) => !open && setOutcomeFor(null)} onRecorded={fetchData} />
        <CertificationDialog open={certOpen} onOpenChange={setCertOpen} onSaved={fetchData} />
        <SkillGapDialog open={skillGapOpen} onOpenChange={setSkillGapOpen} onSaved={fetchData} />
        <ConfirmActionDialog request={confirm} onClose={() => setConfirm(null)} />
      </div>
    </PageShell>
  );
}
