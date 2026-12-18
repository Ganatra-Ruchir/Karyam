'use client';

import React, { useState, useEffect, useCallback } from 'react';
import EmptyState from '@/components/shared/EmptyState';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { SubmitButton } from '@/components/ui/submit-button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Star,
  Send,
  Loader2,
  CheckCircle2,
  FolderKanban,
  ClipboardList,
  AlertCircle,
  RefreshCw
} from 'lucide-react';
import { feedbackAPI } from '@/lib/api/feedbackAPI';
import { tasksAPI, Task } from '@/lib/api/tasksAPI';
import { projectsAPI, Project } from '@/lib/api/projectsAPI';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/components/ui/use-toast';
import { describeRequestError } from '@/lib/api/requestError';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useSocketEvent } from '@/lib/socket';

// ─── Inline Star Rating ─────────────────────────────────────────────────────────

/** Display name for a populated person ref (User has `name`, TeamMember has first/last). */
const personLabel = (ref: unknown): string => {
  const p = ref as { name?: string; firstName?: string; lastName?: string } | null | undefined;
  return p?.name || `${p?.firstName ?? ''} ${p?.lastName ?? ''}`.trim();
};

function InlineStarRating({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const [hovered, setHovered] = useState(0);
  const labels = ['', 'Poor', 'Fair', 'Good', 'Very Good', 'Excellent'];

  return (
    <div className="flex items-center gap-1">
      {[1, 2, 3, 4, 5].map((star) => (
        <button
          key={star}
          type="button"
          className="transition-transform active:scale-90 hover:scale-110 p-0.5"
          onMouseEnter={() => setHovered(star)}
          onMouseLeave={() => setHovered(0)}
          onClick={() => onChange(star)}
          aria-label={`${star} star - ${labels[star]}`}
        >
          <Star
            className={cn(
              'w-8 h-8 transition-colors duration-150',
              (hovered || value) >= star
                ? 'fill-yellow-400 text-yellow-400'
                : 'text-muted-foreground/20 hover:text-yellow-200'
            )}
          />
        </button>
      ))}
      {(hovered || value) > 0 && (
        <span className="text-xs text-muted-foreground ml-1.5 font-medium">
          {labels[hovered || value]}
        </span>
      )}
    </div>
  );
}

/**
 * A task this user may rate, and which side they are rating from.
 *
 * 'reviewer' — the designated reviewer or the assigner. Their rating accepts the
 *              work and closes the task.
 * 'assignee' — the person who did the work, rating how it was given to them.
 *              Recorded alongside the reviewer's, and it changes no status.
 */
type ReviewableTask = Task & { mySide: 'reviewer' | 'assignee' };

// ─── Task Feedback Card ─────────────────────────────────────────────────────────
function TaskFeedbackCard({ task, onSubmitted }: { task: ReviewableTask; onSubmitted: () => void }) {
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = async () => {
    if (rating === 0) return;
    setSubmitting(true);
    try {
      await feedbackAPI.addTaskFeedback(task._id, { rating, comment });
      setSubmitted(true);
      toast({ title: 'Feedback submitted!', description: `Rated "${task.title}"` });
      setTimeout(() => onSubmitted(), 800);
    } catch (error) {
      toast({ title: 'Error', description: describeRequestError(error, 'Failed to submit'), variant: 'destructive' });
    } finally {
      setSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <div className="flex items-center gap-3 p-3 rounded-lg border border-success bg-success-subtle">
        <CheckCircle2 className="w-5 h-5 text-success flex-shrink-0" />
        <span className="text-sm text-success font-medium">Done! Rated &quot;{task.title}&quot;</span>
      </div>
    );
  }

  return (
    <div className="p-4 rounded-lg border hover:border-primary/40 transition-colors space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-info-subtle flex items-center justify-center flex-shrink-0">
            <ClipboardList className="w-4 h-4 text-info" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="text-sm font-medium truncate">{task.title}</p>
              <Badge variant={task.mySide === 'reviewer' ? 'default' : 'secondary'} className="shrink-0 text-[10px]">
                {task.mySide === 'reviewer' ? 'Your review' : 'Your feedback'}
              </Badge>
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {task.mySide === 'reviewer'
                ? 'Rating this accepts the work and closes the task.'
                : 'Rate how this task was assigned to you. This does not change its status.'}
            </p>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5 text-[11px] text-muted-foreground">
              {task.assignedTo && (
                <span>
                  Done by: {task.assignedTo?.name || `${task.assignedTo?.firstName || ''} ${task.assignedTo?.lastName || ''}`.trim()}
                </span>
              )}
              {task.assignedBy && (
                <>
                  <span>•</span>
                  <span>
                    Given by: {personLabel(task.assignedBy)}
                  </span>
                </>
              )}
              {task.project && typeof task.project === 'object' && task.project.name && (
                <>
                  <span>•</span>
                  <span>{task.project.name}</span>
                </>
              )}
            </div>
          </div>
        </div>
        <Badge variant="outline" className="text-[10px] flex-shrink-0 bg-primary/10 text-primary border-primary/20">
          Awaiting Rating
        </Badge>
      </div>

      {/* Star rating - always visible */}
      <InlineStarRating value={rating} onChange={setRating} />

      {/* Comment + Submit - shows after rating */}
      {rating > 0 && (
        <div className="space-y-2 animate-in fade-in slide-in-from-top-1 duration-200">
          <Textarea
            aria-label="Comment (optional)"
            placeholder="Quick comment (optional)"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            rows={2}
            className="resize-none text-sm"
          />
          <SubmitButton
            type="button"
            onClick={handleSubmit}
            pending={submitting}
            size="sm"
            className="gap-1.5"
          >
            <Send className="w-3.5 h-3.5" />
            Submit
          </SubmitButton>
        </div>
      )}
    </div>
  );
}

// ─── Project Feedback Card ──────────────────────────────────────────────────────
function ProjectFeedbackCard({ project, onSubmitted }: { project: Project; onSubmitted: () => void }) {
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = async () => {
    if (rating === 0) return;
    setSubmitting(true);
    try {
      await feedbackAPI.addProjectFeedback(project._id, { rating, comment });
      setSubmitted(true);
      toast({ title: 'Feedback submitted!', description: `Rated "${project.name}"` });
      setTimeout(() => onSubmitted(), 800);
    } catch (error) {
      // If already submitted, mark as done
      if ((error as { response?: { status?: number } })?.response?.status === 409) {
        setSubmitted(true);
        toast({ title: 'Already rated', description: 'You have already submitted feedback for this project.' });
        setTimeout(() => onSubmitted(), 800);
      } else {
        toast({ title: 'Error', description: describeRequestError(error, 'Failed to submit'), variant: 'destructive' });
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <div className="flex items-center gap-3 p-3 rounded-lg border border-success bg-success-subtle">
        <CheckCircle2 className="w-5 h-5 text-success flex-shrink-0" />
        <span className="text-sm text-success font-medium">Done! Rated &quot;{project.name}&quot;</span>
      </div>
    );
  }

  const statusColors: Record<string, string> = {
    planning: 'bg-muted text-muted-foreground border-border',
    active: 'bg-info-subtle text-info border-info',
    'on-hold': 'bg-warning-subtle text-warning border-warning',
    completed: 'bg-success-subtle text-success border-success',
    cancelled: 'bg-error-subtle text-error border-error',
  };

  return (
    <div className="p-4 rounded-lg border hover:border-primary/40 transition-colors space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
            <FolderKanban className="w-4 h-4 text-primary" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-medium truncate">{project.name}</p>
            {project.description && (
              <p className="text-[11px] text-muted-foreground mt-0.5 line-clamp-1">
                {project.description}
              </p>
            )}
          </div>
        </div>
        <Badge variant="outline" className={cn('text-[10px] flex-shrink-0', statusColors[project.status] || '')}>
          {project.status}
        </Badge>
      </div>

      {/* Star rating */}
      <InlineStarRating value={rating} onChange={setRating} />

      {/* Comment + Submit */}
      {rating > 0 && (
        <div className="space-y-2 animate-in fade-in slide-in-from-top-1 duration-200">
          <Textarea
            aria-label="Comment (optional)"
            placeholder="Quick comment (optional)"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            rows={2}
            className="resize-none text-sm"
          />
          <SubmitButton
            type="button"
            onClick={handleSubmit}
            pending={submitting}
            size="sm"
            className="gap-1.5"
          >
            <Send className="w-3.5 h-3.5" />
            Submit
          </SubmitButton>
        </div>
      )}
    </div>
  );
}

// ─── Review Queue Card ──────────────────────────────────────────────────────────
/**
 * One submission waiting on the signed-in reviewer.
 *
 * This is the queue the requirement asked for. The endpoint and the API client
 * method both existed; nothing called them, so work submitted for review reached
 * the reviewer's data and no screen ever showed it. The Feedback tabs below look
 * at tasks in `feedback` status — submitted work sits in `review`, a status this
 * page never asked for.
 *
 * Both outcomes live here because they are the same decision: accepting the work
 * needs a rating (which closes the task), sending it back needs a reason.
 */
function ReviewQueueCard({ task, onActioned }: { task: Task; onActioned: () => void }) {
  const [mode, setMode] = useState<'idle' | 'approve' | 'rework'>('idle');
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [reworkReason, setReworkReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const assignee = task.assignedTo;
  const assigneeName = assignee?.name
    || `${assignee?.firstName || ''} ${assignee?.lastName || ''}`.trim()
    || 'Someone';

  /** The server's message when it has one; a usable fallback when it does not. */
  const reasonFrom = (error: unknown, fallback: string): string => {
    const message = (error as { response?: { data?: { message?: string } } })
      ?.response?.data?.message;
    return message || fallback;
  };

  const approve = async () => {
    if (rating === 0) return;
    setSubmitting(true);
    try {
      await feedbackAPI.addTaskFeedback(task._id, { rating, comment });
      toast({ title: 'Review complete', description: `Accepted "${task.title}"` });
      onActioned();
    } catch (error: unknown) {
      toast({
        title: 'Could not accept the work',
        description: reasonFrom(error, 'Please try again.'),
        variant: 'destructive',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const sendBack = async () => {
    if (!reworkReason.trim()) return;
    setSubmitting(true);
    try {
      await tasksAPI.requestRework(task._id, reworkReason.trim());
      toast({ title: 'Sent back for rework', description: `${assigneeName} has been told why.` });
      onActioned();
    } catch (error: unknown) {
      toast({
        title: 'Could not send it back',
        description: reasonFrom(error, 'Please try again.'),
        variant: 'destructive',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className={cn(
        'p-4 rounded-lg border space-y-3 transition-colors',
        task.reviewOverdue ? 'border-destructive/40 bg-destructive/5' : 'hover:border-primary/40',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
            <ClipboardList className="w-4 h-4 text-primary" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-medium truncate">{task.title}</p>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5 text-[11px] text-muted-foreground">
              <span>Submitted by {assigneeName}</span>
              {task.reviewRequestedAt && (
                <>
                  <span>•</span>
                  <span>{formatDateTime(task.reviewRequestedAt)}</span>
                </>
              )}
              {task.project && typeof task.project === 'object' && task.project.name && (
                <>
                  <span>•</span>
                  <span>{task.project.name}</span>
                </>
              )}
            </div>
          </div>
        </div>
        {task.reviewDueAt && (
          <Badge
            variant={task.reviewOverdue ? 'destructive' : 'outline'}
            className="text-[10px] flex-shrink-0"
          >
            {task.reviewOverdue ? 'Overdue' : `Due ${formatDateTime(task.reviewDueAt)}`}
          </Badge>
        )}
      </div>

      {mode === 'idle' && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setMode('approve')} className="gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" />
            Accept the work
          </Button>
          <Button size="sm" variant="outline" onClick={() => setMode('rework')} className="gap-1.5">
            <RefreshCw className="w-3.5 h-3.5" />
            Send back for rework
          </Button>
        </div>
      )}

      {mode === 'approve' && (
        <div className="space-y-2 animate-in fade-in slide-in-from-top-1 duration-200">
          <p className="text-[11px] text-muted-foreground">
            A rating accepts the work and closes the task.
          </p>
          <InlineStarRating value={rating} onChange={setRating} />
          <Textarea
            aria-label="Comment (optional)"
            placeholder="Comment (optional)"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            rows={2}
            className="resize-none text-sm"
          />
          <div className="flex gap-2">
            <SubmitButton type="button" onClick={approve} pending={submitting} disabled={rating === 0} size="sm" className="gap-1.5">
              <Send className="w-3.5 h-3.5" />
              Accept
            </SubmitButton>
            <Button variant="ghost" size="sm" onClick={() => setMode('idle')} disabled={submitting}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {mode === 'rework' && (
        <div className="space-y-2 animate-in fade-in slide-in-from-top-1 duration-200">
          <Textarea
            aria-label="What needs changing"
            placeholder="What needs changing? This is sent to the person who did the work."
            value={reworkReason}
            onChange={(e) => setReworkReason(e.target.value)}
            rows={3}
            className="resize-none text-sm"
          />
          <div className="flex gap-2">
            <SubmitButton
              type="button"
              onClick={sendBack}
              pending={submitting}
              disabled={!reworkReason.trim()}
              size="sm"
              variant="destructive"
              className="gap-1.5"
            >
              <Send className="w-3.5 h-3.5" />
              Send back
            </SubmitButton>
            <Button variant="ghost" size="sm" onClick={() => setMode('idle')} disabled={submitting}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Main Feedback Page ─────────────────────────────────────────────────────────
export default function FeedbackPage() {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [pendingTasks, setPendingTasks] = useState<ReviewableTask[]>([]);
  const [pendingProjects, setPendingProjects] = useState<Project[]>([]);
  const [reviewQueue, setReviewQueue] = useState<Task[]>([]);
  // The review queue opens first: it is work someone is waiting on, where the
  // other tabs are ratings that close a task already accepted.
  const [activeTab, setActiveTab] = useState('review');

  const fetchData = useCallback(async (showRefresh = false) => {
    if (!user) return;
    if (showRefresh) setRefreshing(true);
    else setLoading(true);

    try {
      // Fetch tasks in 'feedback' status — these are completed tasks waiting for rating
      // AND fetch all projects the user is part of
      // `feedback` status is work already accepted and awaiting a rating;
      // `review` — the queue — is work nobody has decided on yet. The page used
      // to fetch only the first, which is why a submitted task never appeared
      // in front of the reviewer it had been assigned to.
      const [feedbackTasks, allProjects, awaitingReview] = await Promise.all([
        tasksAPI.getAll({ status: 'feedback' }),
        // The server returns only projects the caller manages or is on.
        projectsAPI.getMyProjects(),
        tasksAPI.awaitingMyReview(),
      ]);

      // Who may rate a task, and from which side.
      //
      // Previously only the assigner appeared here, which meant two things were
      // impossible: a reviewer named during assignment had no task to act on
      // (their granted permission looked like it did nothing), and the person
      // who did the work could never leave a review of their own.
      const userId = user?._id;
      const idOf = (v: unknown) => {
        if (typeof v === 'string') return v;
        const ref = v as { _id?: string; userId?: string } | null | undefined;
        return ref?._id || ref?.userId;
      };

      const tasksToRate: ReviewableTask[] = (feedbackTasks || [])
        .map((task: Task): ReviewableTask | null => {
          const isReviewer = idOf(task.reviewer) === userId;
          const isAssigner = idOf(task.assignedBy) === userId;
          const isAssignee = idOf(task.assignedTo) === userId;

          // The reviewer's verdict closes the task, so it wins when someone is
          // both (the assigner is the default reviewer).
          if (isReviewer || isAssigner) return { ...task, mySide: 'reviewer' as const };
          if (isAssignee) return { ...task, mySide: 'assignee' as const };
          return null;
        })
        .filter((t: ReviewableTask | null): t is ReviewableTask => t !== null);

      const userProjects = (allProjects || []).filter(
        (project: Project) => project.status === 'active' || project.status === 'completed',
      );

      setPendingTasks(tasksToRate);
      setPendingProjects(userProjects);
      setReviewQueue(awaitingReview || []);
    } catch (error) {
      toast({ title: 'Error', description: describeRequestError(error, 'Failed to load feedback data'), variant: 'destructive' });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // ─── Real-time: refresh when a task status changes ──────────────────────────
  useSocketEvent<{ status?: string }>('task:status:updated', (data) => {
    // `review` matters as much as `feedback`: it is the moment work lands in the
    // queue, which is exactly when the reviewer should see it appear.
    if (data?.status === 'feedback' || data?.status === 'review') {
      fetchData(true);
    }
  }, [fetchData]);

  // ─── Real-time: remove task from list when feedback is submitted ────────────
  useSocketEvent<{ taskId?: string }>('task:feedback:added', (data) => {
    if (data?.taskId) {
      setPendingTasks(prev => prev.filter(t => t._id !== data.taskId));
    }
  }, []);

  // ─── Real-time: refresh when project feedback is added ──────────────────────
  // The event carries ids only, so the list is refetched rather than patched.
  useSocketEvent<{ projectId?: string }>('project:feedback:added', () => {
    fetchData(true);
  }, [fetchData]);

  // ─── Real-time: catch general task updates that move to feedback ────────────
  useSocketEvent<{ status?: string }>('task:updated', (data) => {
    if (data?.status === 'feedback') {
      fetchData(true);
    }
  }, [fetchData]);

  const handleFeedbackSubmitted = () => {
    fetchData(true);
  };

  const pendingCount = pendingTasks.length;
  const reviewCount = reviewQueue.length;
  const overdueReviewCount = reviewQueue.filter(t => t.reviewOverdue).length;

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title="Feedback"
          description="Rate tasks and projects directly — everything is fetched for you."
          icon={Star}
          actions={
            <>
              {reviewCount > 0 && (
                <Badge
                  variant={overdueReviewCount > 0 ? 'destructive' : 'default'}
                  className="text-sm px-3 py-1"
                >
                  {reviewCount} to review
                  {overdueReviewCount > 0 ? ` — ${overdueReviewCount} overdue` : ''}
                </Badge>
              )}
              {pendingCount > 0 && (
                <Badge variant="secondary" className="text-sm px-3 py-1">
                  {pendingCount} task{pendingCount !== 1 ? 's' : ''} to rate
                </Badge>
              )}
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                onClick={() => fetchData(true)}
                disabled={refreshing}
                aria-label="Refresh"
              >
                <RefreshCw className={cn('w-4 h-4', refreshing && 'animate-spin')} />
              </Button>
            </>
          }
        />

        {loading ? (
          <div className="flex flex-col items-center justify-center py-16 gap-3">
            <Loader2 className="w-8 h-8 animate-spin text-primary" />
            <p className="text-sm text-muted-foreground">Loading your feedback items...</p>
          </div>
        ) : (
          <Tabs value={activeTab} onValueChange={setActiveTab}>
            <TabsList className="grid w-full grid-cols-4">
              <TabsTrigger value="review" className="gap-1.5">
                <ClipboardList className="w-3.5 h-3.5" />
                To review
                {reviewCount > 0 && (
                  <Badge
                    variant={overdueReviewCount > 0 ? 'destructive' : 'secondary'}
                    className="ml-1 text-[10px] px-1.5 py-0 h-4"
                  >
                    {reviewCount}
                  </Badge>
                )}
              </TabsTrigger>
              <TabsTrigger value="pending" className="gap-1.5">
                <AlertCircle className="w-3.5 h-3.5" />
                Pending
                {pendingCount > 0 && (
                  <Badge variant="secondary" className="ml-1 text-[10px] px-1.5 py-0 h-4">
                    {pendingCount}
                  </Badge>
                )}
              </TabsTrigger>
              <TabsTrigger value="tasks" className="gap-1.5">
                <ClipboardList className="w-3.5 h-3.5" />
                Tasks
              </TabsTrigger>
              <TabsTrigger value="projects" className="gap-1.5">
                <FolderKanban className="w-3.5 h-3.5" />
                Projects
              </TabsTrigger>
            </TabsList>

            {/* Review Tab — work submitted and waiting on a decision from you */}
            <TabsContent value="review" className="mt-4 space-y-4">
              {reviewQueue.length === 0 ? (
                <EmptyState
                  icon={CheckCircle2}
                  title="Nothing waiting on you"
                  description="When work you are the reviewer for is submitted, it appears here."
                />
              ) : (
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">
                    Submitted work waiting on your decision, soonest deadline first:
                  </p>
                  {reviewQueue.map((task) => (
                    <ReviewQueueCard key={task._id} task={task} onActioned={() => fetchData(true)} />
                  ))}
                </div>
              )}
            </TabsContent>

            {/* Pending Tab - Tasks that need feedback NOW */}
            <TabsContent value="pending" className="mt-4 space-y-4">
              {pendingTasks.length === 0 ? (
                <EmptyState
                  icon={CheckCircle2}
                  title="All caught up!"
                  description="No tasks waiting for your feedback right now."
                />
              ) : (
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">
                    These tasks are completed and waiting for your rating:
                  </p>
                  {pendingTasks.map((task) => (
                    <TaskFeedbackCard
                      key={task._id}
                      task={task}
                      onSubmitted={handleFeedbackSubmitted}
                    />
                  ))}
                </div>
              )}
            </TabsContent>

            {/* Tasks Tab */}
            <TabsContent value="tasks" className="mt-4 space-y-3">
              {pendingTasks.length === 0 ? (
                <EmptyState
                  icon={ClipboardList}
                  title="No tasks awaiting your feedback."
                  description="When someone completes a task you assigned, it will appear here."
                />
              ) : (
                pendingTasks.map((task) => (
                  <TaskFeedbackCard
                    key={task._id}
                    task={task}
                    onSubmitted={handleFeedbackSubmitted}
                  />
                ))
              )}
            </TabsContent>

            {/* Projects Tab */}
            <TabsContent value="projects" className="mt-4 space-y-3">
              {pendingProjects.length === 0 ? (
                <EmptyState
                  icon={FolderKanban}
                  title="No projects to rate."
                  description="Projects you're part of will appear here for rating."
                />
              ) : (
                pendingProjects.map((project) => (
                  <ProjectFeedbackCard
                    key={project._id}
                    project={project}
                    onSubmitted={handleFeedbackSubmitted}
                  />
                ))
              )}
            </TabsContent>
          </Tabs>
        )}
      </div>
    </PageShell>
  );
}
