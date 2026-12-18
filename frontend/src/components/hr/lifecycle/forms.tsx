"use client";

import * as React from 'react';
import { Button, type ButtonProps } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { SubmitButton } from '@/components/ui/submit-button';
import TeamMemberPicker from '@/components/hr/TeamMemberPicker';
import lifecycleAPI, { SEPARATION_TYPES, type SeparationType } from '@/lib/api/lifecycleAPI';
import { MIN_REASON, addDaysInput, formatDay, todayInput, useAction, useLifecycleAccess, useOrgOptions } from './shared';

const NONE = '__none__';

interface FormShellProps {
  label: string;
  title: string;
  description?: string;
  submitLabel: string;
  open: boolean;
  setOpen: (open: boolean) => void;
  busy: boolean;
  valid: boolean;
  onSubmit: () => void;
  onReset: () => void;
  children: React.ReactNode;
  size?: ButtonProps['size'];
  variant?: ButtonProps['variant'];
  disabled?: boolean;
  destructive?: boolean;
}

function FormShell({
  label, title, description, submitLabel, open, setOpen, busy, valid, onSubmit, onReset, children,
  size = 'sm', variant = 'default', disabled, destructive,
}: FormShellProps) {
  return (
    <>
      <Button type="button" size={size} variant={variant} disabled={disabled} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (busy) return;
          setOpen(next);
          if (!next) onReset();
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (valid && !busy) onSubmit();
            }}
          >
            {children}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <SubmitButton
                variant={destructive ? 'destructive' : 'default'}
                disabled={!valid}
                pending={busy}
                pendingText="Saving…"
              >
                {submitLabel}
              </SubmitButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Field({ id, label, hint, children }: { id?: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function MemberField({
  fixedTeamMemberId, value, onChange,
}: { fixedTeamMemberId?: string; value: string | null; onChange: (id: string | null) => void }) {
  const { ownTeamMemberId } = useLifecycleAccess();
  if (fixedTeamMemberId) return null;
  return (
    <Field label="Team Member">
      <TeamMemberPicker
        value={value}
        onChange={(id) => onChange(id)}
        excludeIds={ownTeamMemberId ? [ownTeamMemberId] : undefined}
        aria-label="Team Member"
      />
    </Field>
  );
}

function ReasonField({ id, label = 'Reason', value, onChange }: { id: string; label?: string; value: string; onChange: (v: string) => void }) {
  return (
    <Field id={id} label={label} hint={`At least ${MIN_REASON} characters.`}>
      <Textarea id={id} rows={3} maxLength={2000} value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

const RATING_OPTIONS = ['1', '2', '3', '4', '5'];

function RatingSelect({ id, value, onChange, optional }: { id: string; value: string; onChange: (v: string) => void; optional?: boolean }) {
  return (
    <Select value={value || NONE} onValueChange={(v) => onChange(v === NONE ? '' : v)}>
      <SelectTrigger id={id}>
        <SelectValue placeholder="Choose a rating" />
      </SelectTrigger>
      <SelectContent>
        {optional && <SelectItem value={NONE}>No rating</SelectItem>}
        {RATING_OPTIONS.map((r) => (
          <SelectItem key={r} value={r}>{r} / 5</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// ── Probation ───────────────────────────────────────────────────────────────

export function StartProbationDialog({ teamMemberId, onDone }: { teamMemberId?: string; onDone?: () => void }) {
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const [member, setMember] = React.useState<string | null>(null);
  const [months, setMonths] = React.useState('6');
  const [startDate, setStartDate] = React.useState('');
  const { busy, run } = useAction(onDone);
  const subject = teamMemberId ?? member;
  const n = Number(months);
  const valid = !!subject && Number.isInteger(n) && n >= 1 && n <= 24;
  const reset = () => { setMember(null); setMonths('6'); setStartDate(''); };

  return (
    <FormShell
      label="Start probation" title="Start a probation" submitLabel="Start probation"
      description="The end date is the start date plus the probation length."
      open={open} setOpen={setOpen} busy={busy} valid={valid} onReset={reset}
      onSubmit={async () => {
        const done = await run(
          () => lifecycleAPI.probations.create({ teamMember: subject!, durationMonths: n, startDate: startDate || undefined }),
          'Probation started', 'Could not start the probation',
        );
        if (done) { setOpen(false); reset(); }
      }}
    >
      <MemberField fixedTeamMemberId={teamMemberId} value={member} onChange={setMember} />
      <Field id={`${id}-months`} label="Length (months)" hint="1 to 24 months.">
        <Input id={`${id}-months`} type="number" min={1} max={24} value={months} onChange={(e) => setMonths(e.target.value)} />
      </Field>
      <Field id={`${id}-start`} label="Start date" hint="Leave empty to start on the joining date.">
        <Input id={`${id}-start`} type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
      </Field>
    </FormShell>
  );
}

export function ConfirmProbationDialog({ probationId, onDone, disabled }: { probationId: string; onDone?: () => void; disabled?: boolean }) {
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const [comments, setComments] = React.useState('');
  const [rating, setRating] = React.useState('');
  const { busy, run } = useAction(onDone);
  const valid = comments.trim().length >= MIN_REASON;
  const reset = () => { setComments(''); setRating(''); };

  return (
    <FormShell
      label="Confirm" title="Confirm probation" submitLabel="Confirm employment" variant="success"
      description="Confirms the team member's employment. The team member is notified."
      open={open} setOpen={setOpen} busy={busy} valid={valid} onReset={reset} disabled={disabled}
      onSubmit={async () => {
        const done = await run(
          () => lifecycleAPI.probations.confirm(probationId, {
            reviewComments: comments.trim(),
            performanceRating: rating ? Number(rating) : undefined,
          }),
          'Probation confirmed', 'Could not confirm the probation',
        );
        if (done) { setOpen(false); reset(); }
      }}
    >
      <ReasonField id={`${id}-comments`} label="Review comments" value={comments} onChange={setComments} />
      <Field id={`${id}-rating`} label="Performance rating (optional)">
        <RatingSelect id={`${id}-rating`} value={rating} onChange={setRating} optional />
      </Field>
    </FormShell>
  );
}

// ── Promotion ───────────────────────────────────────────────────────────────

export function ProposePromotionDialog({
  teamMemberId, canSetSalary, onDone,
}: { teamMemberId?: string; canSetSalary: boolean; onDone?: () => void }) {
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const [member, setMember] = React.useState<string | null>(null);
  const [toPosition, setToPosition] = React.useState('');
  const [department, setDepartment] = React.useState('');
  const [newSalary, setNewSalary] = React.useState('');
  const [effectiveDate, setEffectiveDate] = React.useState(todayInput());
  const [reason, setReason] = React.useState('');
  const [rating, setRating] = React.useState('');
  const { departments, unavailable } = useOrgOptions(open);
  const { busy, run } = useAction(onDone);
  const subject = teamMemberId ?? member;
  const salaryNumber = newSalary.trim() === '' ? undefined : Number(newSalary);
  const salaryValid = salaryNumber === undefined || (Number.isFinite(salaryNumber) && salaryNumber >= 0);
  const valid = !!subject && !!toPosition.trim() && !!effectiveDate && reason.trim().length >= MIN_REASON && salaryValid;
  const reset = () => {
    setMember(null); setToPosition(''); setDepartment(''); setNewSalary('');
    setEffectiveDate(todayInput()); setReason(''); setRating('');
  };

  return (
    <FormShell
      label="Propose promotion" title="Propose a promotion" submitLabel="Send for approval"
      description="Nothing changes until someone else approves it; it applies on the effective date."
      open={open} setOpen={setOpen} busy={busy} valid={valid} onReset={reset}
      onSubmit={async () => {
        const done = await run(
          () => lifecycleAPI.promotions.create({
            teamMember: subject!,
            toPosition: toPosition.trim(),
            toDepartmentId: department || undefined,
            newSalary: canSetSalary ? salaryNumber : undefined,
            effectiveDate,
            reason: reason.trim(),
            performanceRating: rating ? Number(rating) : undefined,
          }),
          'Promotion sent for approval', 'Could not propose the promotion',
        );
        if (done) { setOpen(false); reset(); }
      }}
    >
      <MemberField fixedTeamMemberId={teamMemberId} value={member} onChange={setMember} />
      <Field id={`${id}-position`} label="New position">
        <Input id={`${id}-position`} maxLength={120} value={toPosition} onChange={(e) => setToPosition(e.target.value)} />
      </Field>
      <Field id={`${id}-dept`} label="Department (optional)" hint={unavailable ?? 'Leave unchanged to keep the current department.'}>
        <Select value={department || NONE} onValueChange={(v) => setDepartment(v === NONE ? '' : v)}>
          <SelectTrigger id={`${id}-dept`}><SelectValue placeholder="Keep current department" /></SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>Keep current department</SelectItem>
            {departments.map((d) => <SelectItem key={d._id} value={d._id}>{d.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>
      {canSetSalary && (
        <Field id={`${id}-salary`} label="New monthly salary (₹, optional)" hint="Leave empty for no salary change.">
          <Input id={`${id}-salary`} type="number" min={0} step="0.01" inputMode="decimal" value={newSalary} onChange={(e) => setNewSalary(e.target.value)} />
        </Field>
      )}
      <Field id={`${id}-effective`} label="Effective date">
        <Input id={`${id}-effective`} type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
      </Field>
      <ReasonField id={`${id}-reason`} value={reason} onChange={setReason} />
      <Field id={`${id}-rating`} label="Performance rating (optional)">
        <RatingSelect id={`${id}-rating`} value={rating} onChange={setRating} optional />
      </Field>
    </FormShell>
  );
}

// ── Transfer ────────────────────────────────────────────────────────────────

export function RequestTransferDialog({
  teamMemberId, canSetSalary, onDone,
}: { teamMemberId?: string; canSetSalary: boolean; onDone?: () => void }) {
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const [member, setMember] = React.useState<string | null>(null);
  const [department, setDepartment] = React.useState('');
  const [location, setLocation] = React.useState('');
  const [salaryChange, setSalaryChange] = React.useState('');
  const [effectiveDate, setEffectiveDate] = React.useState(todayInput());
  const [reason, setReason] = React.useState('');
  const { departments, locations, unavailable } = useOrgOptions(open);
  const { busy, run } = useAction(onDone);
  const subject = teamMemberId ?? member;
  const change = salaryChange.trim() === '' ? undefined : Number(salaryChange);
  const valid = !!subject && (!!department || !!location) && !!effectiveDate
    && reason.trim().length >= MIN_REASON && (change === undefined || Number.isFinite(change));
  const reset = () => {
    setMember(null); setDepartment(''); setLocation(''); setSalaryChange('');
    setEffectiveDate(todayInput()); setReason('');
  };

  return (
    <FormShell
      label="Request transfer" title="Request a transfer" submitLabel="Send for approval"
      description="Choose the new department, the new location, or both. It applies once, on the effective date."
      open={open} setOpen={setOpen} busy={busy} valid={valid} onReset={reset}
      onSubmit={async () => {
        const done = await run(
          () => lifecycleAPI.transfers.create({
            teamMember: subject!,
            toDepartmentId: department || undefined,
            toLocationId: location || undefined,
            effectiveDate,
            reason: reason.trim(),
            salaryChange: canSetSalary && change ? change : undefined,
          }),
          'Transfer sent for approval', 'Could not request the transfer',
        );
        if (done) { setOpen(false); reset(); }
      }}
    >
      <MemberField fixedTeamMemberId={teamMemberId} value={member} onChange={setMember} />
      <Field id={`${id}-dept`} label="New department">
        <Select value={department || NONE} onValueChange={(v) => setDepartment(v === NONE ? '' : v)}>
          <SelectTrigger id={`${id}-dept`}><SelectValue placeholder="No change" /></SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>No change</SelectItem>
            {departments.map((d) => <SelectItem key={d._id} value={d._id}>{d.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>
      <Field id={`${id}-loc`} label="New location" hint={unavailable ?? undefined}>
        <Select value={location || NONE} onValueChange={(v) => setLocation(v === NONE ? '' : v)}>
          <SelectTrigger id={`${id}-loc`}><SelectValue placeholder="No change" /></SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>No change</SelectItem>
            {locations.map((l) => <SelectItem key={l._id} value={l._id}>{l.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>
      {canSetSalary && (
        <Field id={`${id}-salary`} label="Monthly salary change (₹, optional)" hint="Positive for an increase, negative for a decrease.">
          <Input id={`${id}-salary`} type="number" step="0.01" inputMode="decimal" value={salaryChange} onChange={(e) => setSalaryChange(e.target.value)} />
        </Field>
      )}
      <Field id={`${id}-effective`} label="Effective date">
        <Input id={`${id}-effective`} type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
      </Field>
      <ReasonField id={`${id}-reason`} value={reason} onChange={setReason} />
    </FormShell>
  );
}

// ── Separation ──────────────────────────────────────────────────────────────

export function RecordSeparationDialog({ teamMemberId, onDone }: { teamMemberId?: string; onDone?: () => void }) {
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const [member, setMember] = React.useState<string | null>(null);
  const [type, setType] = React.useState<SeparationType>('resignation');
  const [lastWorkingDate, setLastWorkingDate] = React.useState(addDaysInput(30));
  const [reason, setReason] = React.useState('');
  const { busy, run } = useAction(onDone);
  const subject = teamMemberId ?? member;
  const valid = !!subject && !!lastWorkingDate && lastWorkingDate >= todayInput() && reason.trim().length >= MIN_REASON;
  const reset = () => { setMember(null); setType('resignation'); setLastWorkingDate(addDaysInput(30)); setReason(''); };

  return (
    <FormShell
      label="Record separation" title="Record a separation" submitLabel="Submit for approval" variant="outline"
      description="Access ends after the last working day once the separation is approved."
      open={open} setOpen={setOpen} busy={busy} valid={valid} onReset={reset}
      onSubmit={async () => {
        const done = await run(
          () => lifecycleAPI.separations.create({ teamMember: subject!, type, reason: reason.trim(), lastWorkingDate }),
          'Separation recorded', 'Could not record the separation',
        );
        if (done) { setOpen(false); reset(); }
      }}
    >
      <MemberField fixedTeamMemberId={teamMemberId} value={member} onChange={setMember} />
      <Field id={`${id}-type`} label="Type">
        <Select value={type} onValueChange={(v) => setType(v as SeparationType)}>
          <SelectTrigger id={`${id}-type`}><SelectValue /></SelectTrigger>
          <SelectContent>
            {SEPARATION_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>
      <Field id={`${id}-lwd`} label="Last working day" hint="The notice period is counted from today.">
        <Input id={`${id}-lwd`} type="date" min={todayInput()} value={lastWorkingDate} onChange={(e) => setLastWorkingDate(e.target.value)} />
      </Field>
      <ReasonField id={`${id}-reason`} value={reason} onChange={setReason} />
    </FormShell>
  );
}

export function ApproveSeparationDialog({
  separationId, currentLastWorkingDay, onDone, disabled,
}: { separationId: string; currentLastWorkingDay: string; onDone?: () => void; disabled?: boolean }) {
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const [lwd, setLwd] = React.useState('');
  const { busy, run } = useAction(onDone);
  const valid = !lwd || lwd >= todayInput();

  return (
    <FormShell
      label="Approve" title="Approve separation" submitLabel="Approve separation"
      description="The team member is notified, and the final settlement and exit interview are handed to the people who process them."
      open={open} setOpen={setOpen} busy={busy} valid={valid} onReset={() => setLwd('')} disabled={disabled}
      onSubmit={async () => {
        const done = await run(
          () => lifecycleAPI.separations.approve(separationId, { lastWorkingDate: lwd || undefined }),
          'Separation approved', 'Could not approve the separation',
        );
        if (done) { setOpen(false); setLwd(''); }
      }}
    >
      <Field
        id={`${id}-lwd`}
        label="Last working day (optional change)"
        hint={`Currently ${formatDay(currentLastWorkingDay)}. Change it for a notice waiver or buy-out.`}
      >
        <Input id={`${id}-lwd`} type="date" min={todayInput()} value={lwd} onChange={(e) => setLwd(e.target.value)} />
      </Field>
    </FormShell>
  );
}

// ── Exit interview ──────────────────────────────────────────────────────────

const EXIT_RATINGS = [
  { key: 'workEnvironmentRating', label: 'Work environment' },
  { key: 'managementRating', label: 'Management' },
  { key: 'careerGrowthRating', label: 'Career growth' },
  { key: 'workLifeBalanceRating', label: 'Work–life balance' },
] as const;
type ExitRatingKey = (typeof EXIT_RATINGS)[number]['key'];

export function ExitInterviewDialog({ separationId, onDone }: { separationId: string; onDone?: () => void }) {
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const [interviewDate, setInterviewDate] = React.useState(todayInput());
  const [reasonForLeaving, setReasonForLeaving] = React.useState('');
  const [ratings, setRatings] = React.useState<Record<ExitRatingKey, string>>({
    workEnvironmentRating: '', managementRating: '', careerGrowthRating: '', workLifeBalanceRating: '',
  });
  const [wouldRecommend, setWouldRecommend] = React.useState(false);
  const [feedback, setFeedback] = React.useState('');
  const [suggestions, setSuggestions] = React.useState('');
  const { busy, run } = useAction(onDone);
  const valid = !!interviewDate && !!reasonForLeaving.trim() && EXIT_RATINGS.every((r) => !!ratings[r.key]);
  const reset = () => {
    setInterviewDate(todayInput()); setReasonForLeaving(''); setWouldRecommend(false); setFeedback(''); setSuggestions('');
    setRatings({ workEnvironmentRating: '', managementRating: '', careerGrowthRating: '', workLifeBalanceRating: '' });
  };

  return (
    <FormShell
      label="Record exit interview" title="Exit interview" submitLabel="Save exit interview" variant="outline"
      open={open} setOpen={setOpen} busy={busy} valid={valid} onReset={reset}
      onSubmit={async () => {
        const done = await run(
          () => lifecycleAPI.exitInterviews.create({
            separation: separationId,
            interviewDate,
            reasonForLeaving: reasonForLeaving.trim(),
            workEnvironmentRating: Number(ratings.workEnvironmentRating),
            managementRating: Number(ratings.managementRating),
            careerGrowthRating: Number(ratings.careerGrowthRating),
            workLifeBalanceRating: Number(ratings.workLifeBalanceRating),
            wouldRecommend,
            feedback: feedback.trim() || undefined,
            suggestions: suggestions.trim() || undefined,
          }),
          'Exit interview saved', 'Could not save the exit interview',
        );
        if (done) { setOpen(false); reset(); }
      }}
    >
      <Field id={`${id}-date`} label="Interview date">
        <Input id={`${id}-date`} type="date" value={interviewDate} onChange={(e) => setInterviewDate(e.target.value)} />
      </Field>
      <Field id={`${id}-why`} label="Reason for leaving">
        <Textarea id={`${id}-why`} rows={2} maxLength={2000} value={reasonForLeaving} onChange={(e) => setReasonForLeaving(e.target.value)} />
      </Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {EXIT_RATINGS.map((r) => (
          <Field key={r.key} id={`${id}-${r.key}`} label={r.label}>
            <RatingSelect
              id={`${id}-${r.key}`}
              value={ratings[r.key]}
              onChange={(v) => setRatings((prev) => ({ ...prev, [r.key]: v }))}
            />
          </Field>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <Checkbox id={`${id}-recommend`} checked={wouldRecommend} onCheckedChange={(v) => setWouldRecommend(v === true)} />
        <Label htmlFor={`${id}-recommend`}>Would recommend working here</Label>
      </div>
      <Field id={`${id}-feedback`} label="Feedback (optional)">
        <Textarea id={`${id}-feedback`} rows={2} maxLength={4000} value={feedback} onChange={(e) => setFeedback(e.target.value)} />
      </Field>
      <Field id={`${id}-suggestions`} label="Suggestions (optional)">
        <Textarea id={`${id}-suggestions`} rows={2} maxLength={4000} value={suggestions} onChange={(e) => setSuggestions(e.target.value)} />
      </Field>
    </FormShell>
  );
}
