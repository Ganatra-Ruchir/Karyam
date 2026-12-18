"use client";

import * as React from 'react';
import { Star } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';
import { StatusBadge } from '@/components/ui/status-badge';
import { toast } from '@/components/ui/use-toast';
import { describeRequestError } from '@/lib/api/requestError';
import { formatDate } from '@/lib/format';
import performanceAPI, {
  memberName,
  type Goal,
  type GoalStatus,
  type PerformanceReview,
  type Pip,
} from '@/lib/api/performanceAPI';

function ListBlock({ title, items }: { title: string; items?: string[] }) {
  if (!items?.length) return null;
  return (
    <div>
      <p className="text-sm font-medium text-foreground">{title}</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">
        {items.map((item, i) => <li key={i}>{item}</li>)}
      </ul>
    </div>
  );
}

/** Read-only view of a review, for the reviewer, the subject and HR. */
export function ReviewDetailDialog({
  review,
  onOpenChange,
}: {
  review: PerformanceReview | null;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={!!review} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        {review && (
          <>
            <DialogHeader>
              <DialogTitle>{review.reviewCycle} review — {memberName(review.teamMember)}</DialogTitle>
              <DialogDescription>
                Reviewed by {memberName(review.reviewer)} · {formatDate(review.reviewPeriod?.startDate)} to {formatDate(review.reviewPeriod?.endDate)}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <StatusBadge status={review.status} />
                {typeof review.overallRating === 'number' && (
                  <span className="flex items-center gap-1 text-sm font-semibold">
                    <Star className="h-4 w-4 text-warning" aria-hidden />{review.overallRating} / 5
                  </span>
                )}
                <span className="text-xs text-muted-foreground">Due {formatDate(review.dueDate)}</span>
              </div>
              {review.ratings?.length > 0 && (
                <div className="rounded-lg border border-border">
                  {review.ratings.map((r) => (
                    <div key={r.competency} className="flex items-start justify-between gap-3 border-b border-border px-3 py-2 last:border-0">
                      <div>
                        <p className="text-sm font-medium">{r.competency}</p>
                        {r.comments && <p className="text-xs text-muted-foreground">{r.comments}</p>}
                      </div>
                      <span className="shrink-0 text-sm font-semibold">{r.rating} / 5</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                <ListBlock title="Strengths" items={review.strengths} />
                <ListBlock title="Areas for improvement" items={review.areasForImprovement} />
                <ListBlock title="Achievements" items={review.achievements} />
                <ListBlock title="Goals for the next period" items={review.goals} />
              </div>
              {review.reviewerComments && (
                <div>
                  <p className="text-sm font-medium">Reviewer comments</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{review.reviewerComments}</p>
                </div>
              )}
              {review.teamMemberComments && (
                <div>
                  <p className="text-sm font-medium">Team member comments</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{review.teamMemberComments}</p>
                </div>
              )}
              {review.acknowledgedAt && (
                <p className="text-xs text-muted-foreground">Acknowledged {formatDate(review.acknowledgedAt)}</p>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

const GOAL_STATUSES: Array<{ value: GoalStatus; label: string }> = [
  { value: 'not_started', label: 'Not started' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'at_risk', label: 'At risk' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
];

/** Record progress on a goal. */
export function GoalProgressDialog({
  goal,
  onOpenChange,
  onSaved,
}: {
  goal: Goal | null;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const [progress, setProgress] = React.useState(0);
  const [status, setStatus] = React.useState<GoalStatus>('in_progress');
  const [notes, setNotes] = React.useState('');
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (!goal) return;
    setProgress(Math.max(0, Math.min(100, Number(goal.progress) || 0)));
    setStatus(goal.status);
    setNotes(goal.notes ?? '');
  }, [goal]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goal || saving) return;
    setSaving(true);
    try {
      await performanceAPI.updateGoal(goal._id, {
        progress: status === 'completed' ? 100 : progress,
        status,
        notes: notes.trim() || undefined,
      });
      toast({ title: 'Goal updated' });
      onOpenChange(false);
      onSaved();
    } catch (error) {
      toast({ title: 'Could not update the goal', description: describeRequestError(error, 'Update failed'), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!goal} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent>
        <form onSubmit={save}>
          <DialogHeader>
            <DialogTitle>Update goal</DialogTitle>
            <DialogDescription>{goal?.title}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div>
              <Label htmlFor="goal-progress">Progress (%)</Label>
              <Input
                id="goal-progress"
                type="number"
                min={0}
                max={100}
                value={progress}
                onChange={(e) => setProgress(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
              />
            </div>
            <div>
              <Label htmlFor="goal-status">Status</Label>
              <Select value={status} onValueChange={(v) => setStatus(v as GoalStatus)}>
                <SelectTrigger id="goal-status"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {GOAL_STATUSES.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="goal-notes">Notes</Label>
              <Textarea id="goal-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
            <SubmitButton pending={saving} pendingText="Saving…">Save</SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Everything on an improvement plan: concerns, goals, check-ins and the outcome. */
export function PipDetailDialog({ pip, onOpenChange }: { pip: Pip | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={!!pip} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        {pip && (
          <>
            <DialogHeader>
              <DialogTitle>{pip.title}</DialogTitle>
              <DialogDescription>
                {memberName(pip.teamMember)} · managed by {memberName(pip.manager)} · {formatDate(pip.startDate)} to {formatDate(pip.endDate)}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <StatusBadge status={pip.status} />
              <div>
                <p className="text-sm font-medium">Reason</p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{pip.reason}</p>
              </div>
              {pip.areasOfConcern?.length > 0 && (
                <div>
                  <p className="text-sm font-medium">Areas of concern</p>
                  <ul className="mt-1 space-y-1 text-sm text-muted-foreground">
                    {pip.areasOfConcern.map((a, i) => (
                      <li key={i}>
                        <span className="font-medium text-foreground">{a.area}</span>
                        {a.severity ? ` (${a.severity})` : ''}{a.description ? ` — ${a.description}` : ''}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {pip.goals?.length > 0 && (
                <div>
                  <p className="text-sm font-medium">Improvement goals</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">
                    {pip.goals.map((g, i) => (
                      <li key={i}>{g.description}{g.targetDate ? ` — by ${formatDate(g.targetDate)}` : ''}</li>
                    ))}
                  </ul>
                </div>
              )}
              <div>
                <p className="text-sm font-medium">Check-ins</p>
                {pip.checkIns?.length ? (
                  <ul className="mt-1 space-y-2">
                    {pip.checkIns.map((c, i) => (
                      <li key={c._id ?? i} className="rounded-lg border border-border p-2 text-sm">
                        <p className="text-xs text-muted-foreground">
                          {formatDate(c.date)}{c.conductedBy ? ` · ${memberName(c.conductedBy)}` : ''}
                        </p>
                        <p className="mt-1"><span className="font-medium">Progress:</span> {c.progress}</p>
                        <p className="text-muted-foreground">{c.notes}</p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 text-sm text-muted-foreground">No check-ins yet.</p>
                )}
              </div>
              {pip.finalReview?.comments && (
                <div>
                  <p className="text-sm font-medium">Outcome</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{pip.finalReview.comments}</p>
                  {pip.finalReview.nextSteps && (
                    <p className="mt-1 text-sm text-muted-foreground"><span className="font-medium text-foreground">Next steps:</span> {pip.finalReview.nextSteps}</p>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Record a check-in on an active plan. */
export function PipCheckInDialog({
  pip,
  onOpenChange,
  onSaved,
}: {
  pip: Pip | null;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const [progress, setProgress] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (pip) {
      setProgress('');
      setNotes('');
    }
  }, [pip]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pip || saving || !progress.trim() || !notes.trim()) return;
    setSaving(true);
    try {
      await performanceAPI.addPipCheckIn(pip._id, { progress: progress.trim(), notes: notes.trim() });
      toast({ title: 'Check-in recorded' });
      onOpenChange(false);
      onSaved();
    } catch (error) {
      toast({ title: 'Could not record the check-in', description: describeRequestError(error, 'Save failed'), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!pip} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent>
        <form onSubmit={save}>
          <DialogHeader>
            <DialogTitle>Record a check-in</DialogTitle>
            <DialogDescription>{pip ? `${pip.title} — ${memberName(pip.teamMember)}` : ''}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div>
              <Label htmlFor="pip-checkin-progress">Progress</Label>
              <Input
                id="pip-checkin-progress"
                value={progress}
                onChange={(e) => setProgress(e.target.value)}
                placeholder="e.g. On track, behind on goal 2"
                required
              />
            </div>
            <div>
              <Label htmlFor="pip-checkin-notes">Notes</Label>
              <Textarea id="pip-checkin-notes" rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} required />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
            <SubmitButton pending={saving} disabled={!progress.trim() || !notes.trim()}>Save check-in</SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const CLOSE_OUTCOMES = [
  { value: 'completed', label: 'Completed — the plan succeeded' },
  { value: 'failed', label: 'Failed — the plan did not succeed' },
  { value: 'cancelled', label: 'Cancelled — the plan was withdrawn' },
] as const;

/** Close an active plan with its outcome. */
export function PipCloseDialog({
  pip,
  onOpenChange,
  onSaved,
}: {
  pip: Pip | null;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const [status, setStatus] = React.useState<'completed' | 'failed' | 'cancelled'>('completed');
  const [comments, setComments] = React.useState('');
  const [nextSteps, setNextSteps] = React.useState('');
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (pip) {
      setStatus('completed');
      setComments('');
      setNextSteps('');
    }
  }, [pip]);

  const tooShort = comments.trim().length < 5;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pip || saving || tooShort) return;
    setSaving(true);
    try {
      await performanceAPI.closePip(pip._id, {
        status,
        comments: comments.trim(),
        ...(nextSteps.trim() ? { nextSteps: nextSteps.trim() } : {}),
      });
      toast({ title: 'Plan closed' });
      onOpenChange(false);
      onSaved();
    } catch (error) {
      toast({ title: 'Could not close the plan', description: describeRequestError(error, 'Save failed'), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!pip} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent>
        <form onSubmit={save}>
          <DialogHeader>
            <DialogTitle>Close improvement plan</DialogTitle>
            <DialogDescription>{pip ? `${pip.title} — ${memberName(pip.teamMember)}` : ''}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div>
              <Label htmlFor="pip-close-status">Outcome</Label>
              <Select value={status} onValueChange={(v) => setStatus(v as typeof status)}>
                <SelectTrigger id="pip-close-status"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {CLOSE_OUTCOMES.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="pip-close-comments">Summary of the outcome</Label>
              <Textarea id="pip-close-comments" rows={4} value={comments} onChange={(e) => setComments(e.target.value)} required />
              <p className="mt-1 text-xs text-muted-foreground">At least 5 characters. The team member is told the plan has closed.</p>
            </div>
            <div>
              <Label htmlFor="pip-close-next">Next steps (optional)</Label>
              <Textarea id="pip-close-next" rows={2} value={nextSteps} onChange={(e) => setNextSteps(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
            <SubmitButton pending={saving} disabled={tooShort} variant={status === 'completed' ? 'default' : 'destructive'}>
              Close plan
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
