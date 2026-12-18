"use client";

import * as React from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRightLeft, BarChart3, Clock, DoorOpen, MessageSquareQuote, UserCheck } from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ErrorState } from '@/components/ui/error-state';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import TeamMemberPicker from '@/components/hr/TeamMemberPicker';
import { useRealtimeRefetch } from '@/hooks/useRealtimeRefetch';
import lifecycleAPI, { type ExitInterview, type Separation } from '@/lib/api/lifecycleAPI';
import { Muted, useLifecycleAccess, type LifecycleAccess } from '@/components/hr/lifecycle/shared';
import {
  ProposePromotionDialog, RecordSeparationDialog, RequestTransferDialog, StartProbationDialog,
} from '@/components/hr/lifecycle/forms';
import {
  ExitInterviewSummary, ProbationRecord, PromotionRecord, SeparationRecord, TransferRecord,
} from '@/components/hr/lifecycle/records';

type TabKey = 'probations' | 'promotions' | 'transfers' | 'separations' | 'exitInterviews';
type Kind = 'probation' | 'promotion' | 'transfer' | 'separation' | 'exit_interview';

const PAGE_STEP = 25;
const ALL = '__all__';

interface StatusOption {
  value: string;
  label: string;
  /** Statuses this option covers; empty means every status. */
  statuses: string[];
}

const STATUS_OPTIONS: Record<Exclude<TabKey, 'exitInterviews'>, StatusOption[]> = {
  probations: [
    { value: 'open', label: 'Open (ongoing or extended)', statuses: ['ongoing', 'extended'] },
    { value: 'confirmed', label: 'Confirmed', statuses: ['confirmed'] },
    { value: 'terminated', label: 'Not confirmed', statuses: ['terminated'] },
    { value: ALL, label: 'All', statuses: [] },
  ],
  promotions: [
    { value: 'pending', label: 'Awaiting approval', statuses: ['pending'] },
    { value: 'approved', label: 'Approved, not yet effective', statuses: ['approved'] },
    { value: 'applied', label: 'Applied', statuses: ['applied'] },
    { value: 'closed', label: 'Rejected or cancelled', statuses: ['rejected', 'cancelled'] },
    { value: ALL, label: 'All', statuses: [] },
  ],
  transfers: [
    { value: 'pending', label: 'Awaiting approval', statuses: ['pending'] },
    { value: 'approved', label: 'Approved, not yet applied', statuses: ['approved'] },
    { value: 'completed', label: 'Applied', statuses: ['completed'] },
    { value: 'closed', label: 'Rejected or cancelled', statuses: ['rejected', 'cancelled'] },
    { value: ALL, label: 'All', statuses: [] },
  ],
  separations: [
    { value: 'submitted', label: 'Awaiting approval', statuses: ['submitted'] },
    { value: 'approved', label: 'Approved (serving notice / clearance)', statuses: ['approved'] },
    { value: 'completed', label: 'Completed', statuses: ['completed'] },
    { value: 'closed', label: 'Rejected or withdrawn', statuses: ['rejected', 'withdrawn'] },
    { value: ALL, label: 'All', statuses: [] },
  ],
};

/** Loads one record type, filtered by member; refetches on its own lifecycle signal. */
function useLifecycleList<T>(kind: Kind, fetcher: (teamMember?: string) => Promise<T[]>, teamMember: string | null) {
  const [rows, setRows] = React.useState<T[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);
  const fetcherRef = React.useRef(fetcher);
  fetcherRef.current = fetcher;

  const load = React.useCallback(async () => {
    try {
      setError(null);
      setRows(await fetcherRef.current(teamMember ?? undefined));
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [teamMember]);

  React.useEffect(() => {
    setLoading(true);
    load();
  }, [load]);

  useRealtimeRefetch('lifecycle:changed', load, { filter: (event) => event?.kind === kind });
  return { rows, loading, error, load };
}

function Filters({
  statusOptions, status, onStatus, member, onMember,
}: {
  statusOptions?: StatusOption[];
  status?: string;
  onStatus?: (v: string) => void;
  member: string | null;
  onMember: (id: string | null) => void;
}) {
  const id = React.useId();
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:max-w-3xl">
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-member`}>Team Member</Label>
        <TeamMemberPicker
          id={`${id}-member`}
          value={member}
          onChange={(value) => onMember(value)}
          includeInactive
          clearable
          placeholder="Everyone"
        />
      </div>
      {statusOptions && onStatus && (
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-status`}>Status</Label>
          <Select value={status} onValueChange={onStatus}>
            <SelectTrigger id={`${id}-status`}><SelectValue /></SelectTrigger>
            <SelectContent>
              {statusOptions.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      )}
    </div>
  );
}

function ListBody<T>({
  loading, error, onRetry, rows, empty, render,
}: {
  loading: boolean;
  error: unknown;
  onRetry: () => unknown;
  rows: T[];
  empty: string;
  render: (row: T) => React.ReactNode;
}) {
  const [shown, setShown] = React.useState(PAGE_STEP);
  React.useEffect(() => setShown(PAGE_STEP), [rows]);

  if (loading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-28 w-full" />
      </div>
    );
  }
  if (error) return <ErrorState error={error} fallback="Could not load these records." onRetry={onRetry} />;
  if (rows.length === 0) return <Card><CardContent className="py-8 text-center"><Muted>{empty}</Muted></CardContent></Card>;
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {rows.length} record{rows.length === 1 ? '' : 's'}
      </p>
      {rows.slice(0, shown).map(render)}
      {rows.length > shown && (
        <div className="flex justify-center">
          <Button variant="outline" size="sm" onClick={() => setShown((n) => n + PAGE_STEP)}>
            Show more ({rows.length - shown} left)
          </Button>
        </div>
      )}
    </div>
  );
}

const byStatus = <T extends { status: string }>(rows: T[], options: StatusOption[], value: string) => {
  const statuses = options.find((o) => o.value === value)?.statuses ?? [];
  return statuses.length === 0 ? rows : rows.filter((r) => statuses.includes(r.status));
};

// ── Tabs ────────────────────────────────────────────────────────────────────

function ProbationsTab({ access }: { access: LifecycleAccess }) {
  const [member, setMember] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState('open');
  const list = useLifecycleList('probation', (teamMember) => lifecycleAPI.probations.list({ teamMember }), member);
  // The server returns them by end date, so the ones ending soonest lead.
  const rows = byStatus(list.rows, STATUS_OPTIONS.probations, status);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Filters statusOptions={STATUS_OPTIONS.probations} status={status} onStatus={setStatus} member={member} onMember={setMember} />
        {access.perms.manageProbation && <StartProbationDialog onDone={list.load} />}
      </div>
      <ListBody
        loading={list.loading}
        error={list.error}
        onRetry={list.load}
        rows={rows}
        empty="No probations match."
        render={(p) => <ProbationRecord key={p._id} probation={p} access={access} onDone={list.load} showMember />}
      />
    </div>
  );
}

function PromotionsTab({ access }: { access: LifecycleAccess }) {
  const [member, setMember] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState('pending');
  const list = useLifecycleList('promotion', (teamMember) => lifecycleAPI.promotions.list({ teamMember }), member);
  const rows = byStatus(list.rows, STATUS_OPTIONS.promotions, status);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Filters statusOptions={STATUS_OPTIONS.promotions} status={status} onStatus={setStatus} member={member} onMember={setMember} />
        {access.perms.createPromotion && (
          <ProposePromotionDialog canSetSalary={access.perms.updateSalary} onDone={list.load} />
        )}
      </div>
      <ListBody
        loading={list.loading}
        error={list.error}
        onRetry={list.load}
        rows={rows}
        empty="No promotions match."
        render={(p) => <PromotionRecord key={p._id} promotion={p} access={access} onDone={list.load} showMember />}
      />
    </div>
  );
}

function TransfersTab({ access }: { access: LifecycleAccess }) {
  const [member, setMember] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState('pending');
  const list = useLifecycleList('transfer', (teamMember) => lifecycleAPI.transfers.list({ teamMember }), member);
  const rows = byStatus(list.rows, STATUS_OPTIONS.transfers, status);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Filters statusOptions={STATUS_OPTIONS.transfers} status={status} onStatus={setStatus} member={member} onMember={setMember} />
        {access.perms.createTransfer && (
          <RequestTransferDialog canSetSalary={access.perms.updateSalary} onDone={list.load} />
        )}
      </div>
      <ListBody
        loading={list.loading}
        error={list.error}
        onRetry={list.load}
        rows={rows}
        empty="No transfers match."
        render={(t) => <TransferRecord key={t._id} transfer={t} access={access} onDone={list.load} showMember />}
      />
    </div>
  );
}

function SeparationsTab({ access }: { access: LifecycleAccess }) {
  const [member, setMember] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState('submitted');
  const list = useLifecycleList<Separation>('separation', (teamMember) => lifecycleAPI.separations.list({ teamMember }), member);
  const interviews = useLifecycleList<ExitInterview>(
    'exit_interview',
    (teamMember) => (access.perms.viewExitInterviews ? lifecycleAPI.exitInterviews.list({ teamMember }) : Promise.resolve([])),
    member,
  );
  const rows = byStatus(list.rows, STATUS_OPTIONS.separations, status);
  const interviewFor = (id: string) => interviews.rows.find((i) => i.separation === id) ?? null;
  const reload = () => {
    list.load();
    interviews.load();
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Filters statusOptions={STATUS_OPTIONS.separations} status={status} onStatus={setStatus} member={member} onMember={setMember} />
        {access.perms.processSeparation && <RecordSeparationDialog onDone={reload} />}
      </div>
      <ListBody
        loading={list.loading}
        error={list.error}
        onRetry={list.load}
        rows={rows}
        empty="No separations match."
        render={(s) => (
          <SeparationRecord
            key={s._id}
            separation={s}
            access={access}
            onDone={reload}
            showMember
            exitInterview={interviewFor(s._id)}
          />
        )}
      />
    </div>
  );
}

function ExitInterviewsTab() {
  const [member, setMember] = React.useState<string | null>(null);
  const list = useLifecycleList('exit_interview', (teamMember) => lifecycleAPI.exitInterviews.list({ teamMember }), member);
  return (
    <div className="space-y-4">
      <Filters member={member} onMember={setMember} />
      <Muted>Exit interviews are recorded from an approved separation on the Separations tab.</Muted>
      <ListBody
        loading={list.loading}
        error={list.error}
        onRetry={list.load}
        rows={list.rows}
        empty="No exit interviews recorded."
        render={(i) => <ExitInterviewSummary key={i._id} interview={i} showMember />}
      />
    </div>
  );
}

// ── Page ────────────────────────────────────────────────────────────────────

export default function LifecycleHubPage() {
  const access = useLifecycleAccess();
  const { perms } = access;

  // A tab is offered only when its list endpoint will answer.
  const tabs = ([
    { key: 'probations', label: 'Probations', icon: Clock, visible: perms.viewProbation },
    { key: 'promotions', label: 'Promotions', icon: BarChart3, visible: perms.viewPromotions },
    { key: 'transfers', label: 'Transfers', icon: ArrowRightLeft, visible: perms.viewTransfers },
    { key: 'separations', label: 'Separations', icon: DoorOpen, visible: perms.viewSeparations },
    { key: 'exitInterviews', label: 'Exit interviews', icon: MessageSquareQuote, visible: perms.viewExitInterviews },
  ] as const).filter((t) => t.visible);

  const [active, setActive] = React.useState<TabKey | null>(null);
  const current: TabKey | null = active && tabs.some((t) => t.key === active) ? active : tabs[0]?.key ?? null;

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title="Lifecycle"
          description="Probation, promotions, transfers and separations across the organisation."
          icon={UserCheck}
          breadcrumb={
            <Link href="/dashboard/teams">
              <Button variant="ghost" size="sm" className="-ml-2">
                <ArrowLeft className="mr-1 h-4 w-4" aria-hidden="true" />
                Back to Team
              </Button>
            </Link>
          }
        />

        {current === null ? (
          <Card>
            <CardContent className="py-8 text-center">
              <Muted>
                You can act on lifecycle requests from a team member&apos;s page, but listing them across the
                organisation needs a view permission for that record type.
              </Muted>
            </CardContent>
          </Card>
        ) : (
          <>
            <Tabs value={current} onValueChange={(v) => setActive(v as TabKey)}>
              <TabsList className="flex h-auto flex-wrap justify-start">
                {tabs.map((t) => (
                  <TabsTrigger key={t.key} value={t.key} className="gap-1.5">
                    <t.icon className="h-4 w-4" aria-hidden="true" />
                    {t.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            {/* Only the open tab is mounted, so only its list is fetched. */}
            {current === 'probations' && <ProbationsTab access={access} />}
            {current === 'promotions' && <PromotionsTab access={access} />}
            {current === 'transfers' && <TransfersTab access={access} />}
            {current === 'separations' && <SeparationsTab access={access} />}
            {current === 'exitInterviews' && <ExitInterviewsTab />}
          </>
        )}
      </div>
    </PageShell>
  );
}
