"use client";

import * as React from 'react';
import { ArrowRightLeft, BarChart3, Clock, DoorOpen } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState } from '@/components/ui/error-state';
import SkeletonLoader from '@/components/shared/SkeletonLoader';
import { useRealtimeRefetch } from '@/hooks/useRealtimeRefetch';
import lifecycleAPI, { type MemberLifecycle } from '@/lib/api/lifecycleAPI';
import { Muted, useLifecycleAccess } from './shared';
import { ProposePromotionDialog, RecordSeparationDialog, RequestTransferDialog, StartProbationDialog } from './forms';
import { ProbationRecord, PromotionRecord, SeparationRecord, TransferRecord } from './records';

/**
 * The Lifecycle tab of a team member's page: probation, promotions, transfers,
 * separation and exit interview, with the actions the viewer may take.
 */
export interface MemberLifecyclePanelProps {
  teamMemberId: string;
  /** Called after any change so the host page can refresh the member record. */
  onChanged?: () => void;
}

function Section({
  title, icon: Icon, action, children,
}: { title: string; icon: React.ElementType; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="flex items-center gap-2 text-base">
          <Icon className="h-4 w-4 text-muted-foreground" />
          {title}
        </CardTitle>
        {action}
      </CardHeader>
      <CardContent className="space-y-3">{children}</CardContent>
    </Card>
  );
}

export default function MemberLifecyclePanel({ teamMemberId, onChanged }: MemberLifecyclePanelProps) {
  const access = useLifecycleAccess();
  const { perms } = access;
  const [data, setData] = React.useState<MemberLifecycle | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const load = React.useCallback(async () => {
    try {
      setError(null);
      setData(await lifecycleAPI.getMemberLifecycle(teamMemberId));
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [teamMemberId]);

  React.useEffect(() => {
    setLoading(true);
    load();
  }, [load]);

  const changed = React.useCallback(() => {
    load();
    onChanged?.();
  }, [load, onChanged]);

  // Another person's decision (or the daily job) changed this member's records.
  useRealtimeRefetch('lifecycle:changed', changed, {
    filter: (event) => !event?.teamMember || event.teamMember === teamMemberId,
  });

  if (loading) return <SkeletonLoader type="card" count={2} />;
  if (error) {
    return (
      <Card>
        <CardContent className="py-6">
          <ErrorState compact error={error} fallback="Could not load the lifecycle records." onRetry={load} />
        </CardContent>
      </Card>
    );
  }
  if (!data) return null;

  const own = access.isOwn(teamMemberId);
  const openProbation = data.probations?.some((p) => p.status === 'ongoing' || p.status === 'extended');
  const openPromotion = data.promotions?.some((p) => p.status === 'pending' || p.status === 'approved');
  const openTransfer = data.transfers?.some((t) => t.status === 'pending' || t.status === 'approved');
  const openSeparation = data.separations?.some((s) => s.status === 'submitted' || s.status === 'approved');
  const interviewFor = (separationId: string) =>
    data.exitInterviews?.find((i) => i.separation === separationId) ?? null;

  const nothingVisible = [data.probations, data.promotions, data.transfers, data.separations].every((x) => x === null);
  if (nothingVisible) {
    return (
      <Card>
        <CardContent className="py-6">
          <Muted>You do not have access to this team member&apos;s lifecycle records.</Muted>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      {data.probations !== null && (
        <Section
          title="Probation"
          icon={Clock}
          action={perms.manageProbation && !own && !openProbation
            ? <StartProbationDialog teamMemberId={teamMemberId} onDone={changed} />
            : undefined}
        >
          {data.probations.length === 0
            ? <Muted>No probation on record.</Muted>
            : data.probations.map((p) => (
              <ProbationRecord key={p._id} probation={p} access={access} onDone={changed} />
            ))}
        </Section>
      )}

      {data.promotions !== null && (
        <Section
          title="Promotions"
          icon={BarChart3}
          action={perms.createPromotion && !own && !openPromotion
            ? <ProposePromotionDialog teamMemberId={teamMemberId} canSetSalary={perms.updateSalary} onDone={changed} />
            : undefined}
        >
          {data.promotions.length === 0
            ? <Muted>No promotions yet.</Muted>
            : data.promotions.map((p) => (
              <PromotionRecord key={p._id} promotion={p} access={access} onDone={changed} />
            ))}
        </Section>
      )}

      {data.transfers !== null && (
        <Section
          title="Transfers"
          icon={ArrowRightLeft}
          action={perms.createTransfer && !own && !openTransfer
            ? <RequestTransferDialog teamMemberId={teamMemberId} canSetSalary={perms.updateSalary} onDone={changed} />
            : undefined}
        >
          {data.transfers.length === 0
            ? <Muted>No transfers yet.</Muted>
            : data.transfers.map((t) => (
              <TransferRecord key={t._id} transfer={t} access={access} onDone={changed} />
            ))}
        </Section>
      )}

      {data.separations !== null && (
        <Section
          title="Separation"
          icon={DoorOpen}
          action={perms.processSeparation && !own && !openSeparation
            ? <RecordSeparationDialog teamMemberId={teamMemberId} onDone={changed} />
            : undefined}
        >
          {data.separations.length === 0
            ? <Muted>No separation on record.</Muted>
            : data.separations.map((s) => (
              <SeparationRecord
                key={s._id}
                separation={s}
                access={access}
                onDone={changed}
                exitInterview={interviewFor(s._id)}
              />
            ))}
        </Section>
      )}
    </div>
  );
}
