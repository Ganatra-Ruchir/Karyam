"use client";

import * as React from 'react';
import Link from 'next/link';
import {
  SEPARATION_TYPES,
  type ExitInterview,
  type MemberRef,
  type Probation,
  type Promotion,
  type Ref,
  type Separation,
  type Transfer,
} from '@/lib/api/lifecycleAPI';
import {
  StatusBadge, formatDay, formatINR, formatInstant, memberName, personName, refId, type LifecycleAccess,
} from './shared';
import {
  ClearanceChecklist, ProbationActions, PromotionActions, SeparationActions, TransferActions,
} from './actions';

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm text-foreground break-words">{children}</dd>
    </div>
  );
}

function RecordShell({
  title, status, member, showMember, children, extra, actions,
}: {
  title: React.ReactNode;
  status: string;
  member?: Ref<MemberRef>;
  showMember?: boolean;
  children: React.ReactNode;
  extra?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  const memberId = refId(member);
  return (
    <div className="space-y-3 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          {showMember && memberId && (
            <Link href={`/dashboard/teams/${memberId}`} className="text-sm font-medium text-primary hover:underline">
              {memberName(member)}
              {typeof member === 'object' && member?.teamMemberId ? ` (${member.teamMemberId})` : ''}
            </Link>
          )}
          <p className="font-medium text-foreground">{title}</p>
        </div>
        <StatusBadge status={status} />
      </div>
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{children}</dl>
      {extra}
      {actions}
    </div>
  );
}

const by = (who: Ref<{ _id: string; name?: string; email?: string }>) => {
  const name = personName(who);
  return name ? ` by ${name}` : '';
};

export function ProbationRecord({
  probation, access, onDone, showMember,
}: { probation: Probation; access: LifecycleAccess; onDone?: () => void; showMember?: boolean }) {
  return (
    <RecordShell
      title={`Probation · ${probation.duration} month${probation.duration === 1 ? '' : 's'}`}
      status={probation.status}
      member={probation.teamMember}
      showMember={showMember}
      actions={<ProbationActions probation={probation} access={access} onDone={onDone} />}
      extra={(probation.extensions?.length ?? 0) > 0 && (
        <div>
          <p className="text-xs text-muted-foreground">Extensions</p>
          <ul className="mt-1 space-y-1 text-sm text-foreground">
            {probation.extensions!.map((e, i) => (
              <li key={i}>
                {formatDay(e.previousEndDate)} → {formatDay(e.newEndDate)} — {e.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
    >
      <Detail label="Started">{formatDay(probation.startDate)}</Detail>
      <Detail label={probation.status === 'confirmed' || probation.status === 'terminated' ? 'Was due to end' : 'Ends'}>
        {formatDay(probation.endDate)}
      </Detail>
      {probation.reviewDate && (
        <Detail label="Decided">{formatInstant(probation.reviewDate)}{by(probation.reviewedBy)}</Detail>
      )}
      {typeof probation.performanceRating === 'number' && (
        <Detail label="Rating">{probation.performanceRating} / 5</Detail>
      )}
      {probation.reviewComments && <Detail label="Comments">{probation.reviewComments}</Detail>}
    </RecordShell>
  );
}

export function PromotionRecord({
  promotion, access, onDone, showMember,
}: { promotion: Promotion; access: LifecycleAccess; onDone?: () => void; showMember?: boolean }) {
  const deptChange = promotion.toDepartment && promotion.toDepartment !== promotion.fromDepartment;
  return (
    <RecordShell
      title={`${promotion.fromPosition} → ${promotion.toPosition}`}
      status={promotion.status}
      member={promotion.teamMember}
      showMember={showMember}
      actions={<PromotionActions promotion={promotion} access={access} onDone={onDone} />}
    >
      <Detail label="Effective">{formatDay(promotion.effectiveDate)}</Detail>
      {deptChange && <Detail label="Department">{promotion.fromDepartment || '—'} → {promotion.toDepartment}</Detail>}
      {typeof promotion.newSalary === 'number' && (
        <Detail label="Monthly salary">{formatINR(promotion.previousSalary)} → {formatINR(promotion.newSalary)}</Detail>
      )}
      {promotion.reason && <Detail label="Reason">{promotion.reason}</Detail>}
      {personName(promotion.requestedBy) && <Detail label="Proposed by">{personName(promotion.requestedBy)}</Detail>}
      {promotion.decidedAt && (
        <Detail label={promotion.status === 'rejected' ? 'Rejected' : 'Decided'}>
          {formatInstant(promotion.decidedAt)}{by(promotion.approvedBy)}
        </Detail>
      )}
      {promotion.rejectionReason && <Detail label="Rejection reason">{promotion.rejectionReason}</Detail>}
      {promotion.appliedAt && <Detail label="Applied">{formatInstant(promotion.appliedAt)}</Detail>}
    </RecordShell>
  );
}

export function TransferRecord({
  transfer, access, onDone, showMember,
}: { transfer: Transfer; access: LifecycleAccess; onDone?: () => void; showMember?: boolean }) {
  const parts: string[] = [];
  if (transfer.toDepartment) parts.push(`${transfer.fromDepartment || '—'} → ${transfer.toDepartment}`);
  if (transfer.toLocation) parts.push(`${transfer.fromLocation || '—'} → ${transfer.toLocation}`);
  return (
    <RecordShell
      title={parts.join(' · ') || 'Transfer'}
      status={transfer.status}
      member={transfer.teamMember}
      showMember={showMember}
      actions={<TransferActions transfer={transfer} access={access} onDone={onDone} />}
    >
      <Detail label="Effective">{formatDay(transfer.effectiveDate)}</Detail>
      {typeof transfer.salaryChange === 'number' && transfer.salaryChange !== 0 && (
        <Detail label="Monthly salary change">{transfer.salaryChange > 0 ? '+' : ''}{formatINR(transfer.salaryChange)}</Detail>
      )}
      <Detail label="Reason">{transfer.reason}</Detail>
      {personName(transfer.requestedBy) && <Detail label="Requested by">{personName(transfer.requestedBy)}</Detail>}
      {transfer.decidedAt && (
        <Detail label={transfer.status === 'rejected' ? 'Rejected' : 'Decided'}>
          {formatInstant(transfer.decidedAt)}{by(transfer.approvedBy)}
        </Detail>
      )}
      {transfer.rejectionReason && <Detail label="Rejection reason">{transfer.rejectionReason}</Detail>}
      {transfer.completedAt && <Detail label="Applied">{formatInstant(transfer.completedAt)}</Detail>}
    </RecordShell>
  );
}

const separationTypeLabel = (type: string) =>
  SEPARATION_TYPES.find((t) => t.value === type)?.label ?? type.replace(/_/g, ' ');

export function SeparationRecord({
  separation, access, onDone, showMember, exitInterview,
}: {
  separation: Separation;
  access: LifecycleAccess;
  onDone?: () => void;
  showMember?: boolean;
  exitInterview?: ExitInterview | null;
}) {
  const showClearance = separation.status === 'approved' || separation.status === 'completed';
  return (
    <RecordShell
      title={separationTypeLabel(separation.type)}
      status={separation.status}
      member={separation.teamMember}
      showMember={showMember}
      actions={<SeparationActions separation={separation} access={access} onDone={onDone} />}
      extra={(showClearance || exitInterview) && (
        <div className="space-y-3">
          {showClearance && <ClearanceChecklist separation={separation} access={access} onDone={onDone} />}
          {exitInterview && <ExitInterviewSummary interview={exitInterview} />}
        </div>
      )}
    >
      <Detail label="Submitted">{formatInstant(separation.submittedDate)}{by(separation.requestedBy)}</Detail>
      <Detail label="Last working day">{formatDay(separation.lastWorkingDate)}</Detail>
      <Detail label="Notice period">{separation.noticePeriod} day{separation.noticePeriod === 1 ? '' : 's'}</Detail>
      <Detail label="Reason">{separation.reason}</Detail>
      {separation.approvedAt && (
        <Detail label={separation.status === 'rejected' ? 'Rejected' : 'Approved'}>
          {formatInstant(separation.approvedAt)}{by(separation.approvedBy)}
        </Detail>
      )}
      {separation.rejectionReason && <Detail label="Rejection reason">{separation.rejectionReason}</Detail>}
      {separation.withdrawalReason && (
        <Detail label="Withdrawn">{separation.withdrawalReason}{by(separation.withdrawnBy)}</Detail>
      )}
      {separation.accessEndedAt && <Detail label="Access ended">{formatInstant(separation.accessEndedAt)}</Detail>}
      {separation.completedAt && <Detail label="Completed">{formatInstant(separation.completedAt)}</Detail>}
      {(separation.status === 'approved' || separation.status === 'completed') && (
        <Detail label="Exit interview">{separation.exitInterviewCompleted ? 'Done' : 'Not yet held'}</Detail>
      )}
    </RecordShell>
  );
}

export function ExitInterviewSummary({ interview, showMember }: { interview: ExitInterview; showMember?: boolean }) {
  const ratings = [
    ['Work environment', interview.workEnvironmentRating],
    ['Management', interview.managementRating],
    ['Career growth', interview.careerGrowthRating],
    ['Work–life balance', interview.workLifeBalanceRating],
  ] as const;
  return (
    <div className="space-y-2 rounded-md border border-border bg-muted/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium text-foreground">
          {showMember ? `${memberName(interview.teamMember)} — ` : ''}Exit interview · {formatDay(interview.interviewDate)}
          {by(interview.conductedBy)}
        </p>
        <span className="text-xs text-muted-foreground">
          {interview.wouldRecommend ? 'Would recommend working here' : 'Would not recommend working here'}
        </span>
      </div>
      <p className="text-sm text-foreground">{interview.reasonForLeaving}</p>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {ratings.map(([label, value]) => (
          <Detail key={label} label={label}>{value} / 5</Detail>
        ))}
      </dl>
      {(interview.feedback || interview.suggestions) && (
        <dl className="space-y-2">
          {interview.feedback && <Detail label="Feedback">{interview.feedback}</Detail>}
          {interview.suggestions && <Detail label="Suggestions">{interview.suggestions}</Detail>}
        </dl>
      )}
    </div>
  );
}
