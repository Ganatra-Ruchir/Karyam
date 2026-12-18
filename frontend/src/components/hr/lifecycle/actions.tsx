"use client";

import * as React from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import lifecycleAPI, {
  CLEARANCE_ITEMS,
  type ClearanceKey,
  type Probation,
  type Promotion,
  type Separation,
  type Transfer,
} from '@/lib/api/lifecycleAPI';
import {
  ConfirmButton, ReasonButton, dayInput, dayReached, formatDay, formatInstant, personName, refId, todayInput, useAction,
  type LifecycleAccess,
} from './shared';
import { ApproveSeparationDialog, ConfirmProbationDialog, ExitInterviewDialog } from './forms';

const DAY_MS = 24 * 60 * 60 * 1000;
const dayAfter = (iso: string): string => new Date(new Date(dayInput(iso)).getTime() + DAY_MS).toISOString().slice(0, 10);

function Row({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2">{children}</div>;
}

// ── Probation ───────────────────────────────────────────────────────────────

export function ProbationActions({
  probation, access, onDone,
}: { probation: Probation; access: LifecycleAccess; onDone?: () => void }) {
  const open = probation.status === 'ongoing' || probation.status === 'extended';
  if (!open || !access.perms.manageProbation || access.isOwn(refId(probation.teamMember))) return null;

  return (
    <Row>
      <ConfirmProbationDialog probationId={probation._id} onDone={onDone} />
      <ReasonButton
        label="Extend"
        title="Extend probation"
        description={`Currently ends ${formatDay(probation.endDate)}. The new end date must be later.`}
        reasonLabel="Reason for the extension"
        confirmLabel="Extend probation"
        dateField={{ label: 'New end date', required: true, min: dayAfter(probation.endDate) }}
        success="Probation extended"
        onDone={onDone}
        action={(reason, date) => lifecycleAPI.probations.extend(probation._id, { newEndDate: date, extensionReason: reason })}
      />
      <ReasonButton
        label="End employment"
        title="Do not confirm — end employment"
        description="The employment ends through a separation; access ends after the last working day and the final settlement follows. This cannot be undone here."
        confirmLabel="End employment"
        destructive
        dateField={{ label: 'Last working day', min: todayInput(), hint: 'Leave empty to end employment today.' }}
        success="Probation ended"
        onDone={onDone}
        action={(reason, date) =>
          lifecycleAPI.probations.terminate(probation._id, { reason, lastWorkingDate: date || undefined })}
      />
    </Row>
  );
}

// ── Promotion ───────────────────────────────────────────────────────────────

export function PromotionActions({
  promotion, access, onDone,
}: { promotion: Promotion; access: LifecycleAccess; onDone?: () => void }) {
  if (promotion.status !== 'pending') return null;
  const own = access.isOwn(refId(promotion.teamMember));
  const proposedByMe = access.isMine(promotion.requestedBy);
  const salaryChange = typeof promotion.newSalary === 'number';
  // Mirrors the server: never the subject, never the proposer (root excepted),
  // and a salary change needs update_salary too.
  const canDecide = access.perms.approvePromotion && !own && (!proposedByMe || access.isRoot)
    && (!salaryChange || access.perms.updateSalary);
  const canCancel = proposedByMe || access.perms.approvePromotion;

  if (!canDecide && !canCancel) return null;
  return (
    <Row>
      {canDecide && (
        <ConfirmButton
          label="Approve"
          variant="success"
          title="Approve promotion"
          description={`Promote to ${promotion.toPosition} with effect from ${formatDay(promotion.effectiveDate)}. If that date has come, the change is applied now.`}
          confirmLabel="Approve promotion"
          success="Promotion approved"
          onDone={onDone}
          action={() => lifecycleAPI.promotions.approve(promotion._id)}
        />
      )}
      {canDecide && (
        <ReasonButton
          label="Reject"
          title="Reject promotion"
          confirmLabel="Reject promotion"
          destructive
          success="Promotion rejected"
          onDone={onDone}
          action={(reason) => lifecycleAPI.promotions.reject(promotion._id, reason)}
        />
      )}
      {canCancel && (
        <ConfirmButton
          label="Cancel proposal"
          title="Cancel this promotion proposal?"
          description="The proposal is withdrawn and nothing changes for the team member."
          confirmLabel="Cancel proposal"
          destructive
          success="Promotion cancelled"
          onDone={onDone}
          action={() => lifecycleAPI.promotions.cancel(promotion._id)}
        />
      )}
    </Row>
  );
}

// ── Transfer ────────────────────────────────────────────────────────────────

export function TransferActions({
  transfer, access, onDone,
}: { transfer: Transfer; access: LifecycleAccess; onDone?: () => void }) {
  if (transfer.status !== 'pending' && transfer.status !== 'approved') return null;
  const own = access.isOwn(refId(transfer.teamMember));
  const requestedByMe = access.isMine(transfer.requestedBy);
  const salaryChange = typeof transfer.salaryChange === 'number' && transfer.salaryChange !== 0;
  const canApprove = transfer.status === 'pending' && access.perms.approveTransfer && !own
    && (!requestedByMe || access.isRoot) && (!salaryChange || access.perms.updateSalary);
  const canReject = transfer.status === 'pending' && access.perms.approveTransfer && !own;
  const canComplete = transfer.status === 'approved' && access.perms.approveTransfer && !own && dayReached(transfer.effectiveDate);
  const canCancel = requestedByMe || access.perms.approveTransfer;

  if (!canApprove && !canReject && !canComplete && !canCancel) return null;
  return (
    <Row>
      {canApprove && (
        <ConfirmButton
          label="Approve"
          variant="success"
          title="Approve transfer"
          description={`Takes effect on ${formatDay(transfer.effectiveDate)}. If that date has come, the move is applied now.`}
          confirmLabel="Approve transfer"
          success="Transfer approved"
          onDone={onDone}
          action={() => lifecycleAPI.transfers.approve(transfer._id)}
        />
      )}
      {canReject && (
        <ReasonButton
          label="Reject"
          title="Reject transfer"
          confirmLabel="Reject transfer"
          destructive
          success="Transfer rejected"
          onDone={onDone}
          action={(reason) => lifecycleAPI.transfers.reject(transfer._id, reason)}
        />
      )}
      {canComplete && (
        <ConfirmButton
          label="Apply now"
          title="Apply the transfer"
          description="The department, location and any salary change are applied to the team member record now."
          confirmLabel="Apply transfer"
          success="Transfer applied"
          onDone={onDone}
          action={() => lifecycleAPI.transfers.complete(transfer._id)}
        />
      )}
      {canCancel && (
        <ConfirmButton
          label="Cancel transfer"
          title="Cancel this transfer?"
          description="The transfer is withdrawn and nothing changes for the team member."
          confirmLabel="Cancel transfer"
          destructive
          success="Transfer cancelled"
          onDone={onDone}
          action={() => lifecycleAPI.transfers.cancel(transfer._id)}
        />
      )}
    </Row>
  );
}

// ── Separation ──────────────────────────────────────────────────────────────

export function SeparationActions({
  separation, access, onDone,
}: { separation: Separation; access: LifecycleAccess; onDone?: () => void }) {
  const own = access.isOwn(refId(separation.teamMember));
  const hr = access.perms.processSeparation && !own;
  const beforeLastDay = !separation.accessEndedAt && dayInput(separation.lastWorkingDate) >= todayInput();
  const allCleared = CLEARANCE_ITEMS.every((c) => separation.clearanceStatus?.[c.key]);

  const canApprove = hr && separation.status === 'submitted';
  const canReject = hr && separation.status === 'submitted';
  // The leaver may withdraw only what is still awaiting a decision; HR may also
  // withdraw an approved one, both before the last working day.
  const canWithdraw = beforeLastDay && (
    (hr && (separation.status === 'submitted' || separation.status === 'approved'))
    || (own && separation.status === 'submitted')
  );
  const canComplete = hr && separation.status === 'approved' && allCleared && dayReached(separation.lastWorkingDate);
  const canInterview = access.perms.conductExitInterview && !own && !separation.exitInterviewCompleted
    && (separation.status === 'approved' || separation.status === 'completed');

  if (!canApprove && !canReject && !canWithdraw && !canComplete && !canInterview) return null;
  return (
    <Row>
      {canApprove && (
        <ApproveSeparationDialog
          separationId={separation._id}
          currentLastWorkingDay={separation.lastWorkingDate}
          onDone={onDone}
        />
      )}
      {canReject && (
        <ReasonButton
          label="Reject"
          title="Reject separation"
          confirmLabel="Reject separation"
          destructive
          success="Separation rejected"
          onDone={onDone}
          action={(reason) => lifecycleAPI.separations.reject(separation._id, reason)}
        />
      )}
      {canWithdraw && (
        <ReasonButton
          label="Withdraw"
          title="Withdraw separation"
          description="The team member stays employed. This is possible only before the last working day."
          confirmLabel="Withdraw separation"
          success="Separation withdrawn"
          onDone={onDone}
          action={(reason) => lifecycleAPI.separations.withdraw(separation._id, reason)}
        />
      )}
      {canComplete && (
        <ConfirmButton
          label="Complete separation"
          title="Complete the separation"
          description="Every clearance is done and the last working day has passed. The record is closed and the account stays deactivated."
          confirmLabel="Complete"
          success="Separation completed"
          onDone={onDone}
          action={() => lifecycleAPI.separations.complete(separation._id)}
        />
      )}
      {canInterview && <ExitInterviewDialog separationId={separation._id} onDone={onDone} />}
    </Row>
  );
}

const clearanceShortName = (key: ClearanceKey): string =>
  ({ it: 'IT', hr: 'HR', finance: 'Finance', admin: 'Admin' })[key];

/** Clearance checklist. Editable by HR on an approved separation; read-only otherwise. */
export function ClearanceChecklist({
  separation, access, onDone,
}: { separation: Separation; access: LifecycleAccess; onDone?: () => void }) {
  const { busy, run } = useAction(onDone);
  const [notes, setNotes] = React.useState<Partial<Record<ClearanceKey, string>>>({});
  const editable = access.perms.processSeparation && !access.isOwn(refId(separation.teamMember))
    && separation.status === 'approved';
  const lastLog = (key: ClearanceKey) =>
    [...(separation.clearanceLog ?? [])].reverse().find((entry) => entry.key === key);

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-foreground">Clearance</p>
      <ul className="space-y-2">
        {CLEARANCE_ITEMS.map((item) => {
          const cleared = !!separation.clearanceStatus?.[item.key];
          const log = lastLog(item.key);
          const id = `clearance-${separation._id}-${item.key}`;
          return (
            <li key={item.key} className="rounded-md border border-border p-2">
              <div className="flex items-start gap-2">
                <Checkbox
                  id={id}
                  checked={cleared}
                  disabled={!editable || busy}
                  onCheckedChange={(value) =>
                    run(
                      () => lifecycleAPI.separations.setClearance(separation._id, {
                        key: item.key,
                        cleared: value === true,
                        note: notes[item.key]?.trim() || undefined,
                      }),
                      value === true ? `${clearanceShortName(item.key)} cleared` : `${clearanceShortName(item.key)} reopened`,
                      'Could not update the clearance',
                    ).then((ok) => ok && setNotes((prev) => ({ ...prev, [item.key]: '' })))}
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <Label htmlFor={id} className="text-sm">{item.label}</Label>
                  {log && (
                    <p className="text-xs text-muted-foreground">
                      {log.cleared ? 'Cleared' : 'Reopened'}
                      {personName(log.by) ? ` by ${personName(log.by)}` : ''} on {formatInstant(log.at)}
                      {log.note ? ` — ${log.note}` : ''}
                    </p>
                  )}
                  {editable && (
                    <Input
                      aria-label={`Note for ${item.label}`}
                      placeholder="Note (optional)"
                      maxLength={500}
                      value={notes[item.key] ?? ''}
                      onChange={(e) => setNotes((prev) => ({ ...prev, [item.key]: e.target.value }))}
                      className="h-8"
                    />
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
