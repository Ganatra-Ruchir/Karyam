"use client";

import React, { useCallback, useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Star, Loader2, Send, Edit2, Trash2, RotateCcw } from 'lucide-react';
import { cn } from '@/lib/utils';
import { feedbackAPI, TaskFeedback } from '@/lib/api/feedbackAPI';
import tasksAPI, { Task } from '@/lib/api/tasksAPI';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/components/ui/use-toast';
import { formatDate } from '@/lib/format';
import { describeRequestError } from '@/lib/api/requestError';

interface TaskFeedbackModalProps {
  taskId: string;
  taskTitle: string;
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
  required?: boolean;
}

/** The server records which side of the task a rating came from. */
type SidedFeedback = TaskFeedback & { authorRole?: 'reviewer' | 'assignee' };

const AWAITING_DECISION: ReadonlyArray<Task['status']> = ['review', 'feedback'];

const idOf = (value: unknown): string | undefined => {
  if (!value) return undefined;
  if (typeof value === 'string') return value;
  return (value as { _id?: string })._id;
};

export default function TaskFeedbackModal({ taskId, taskTitle, open, onClose, onSuccess, required = false }: TaskFeedbackModalProps) {
  const { user } = useAuth();
  const [rating, setRating] = useState(0);
  const [hoveredRating, setHoveredRating] = useState(0);
  const [comment, setComment] = useState('');
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [task, setTask] = useState<Task | null>(null);
  // Only the caller's own rating. Anyone else's — the assignee's view of how
  // the work was given, say — is theirs to edit, not this person's verdict.
  const [existingFeedback, setExistingFeedback] = useState<SidedFeedback | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // The two review outcomes: approve with a rating, or send back for rework
  // with a mandatory reason.
  const [mode, setMode] = useState<'approve' | 'rework'>('approve');
  const [reworkReason, setReworkReason] = useState('');

  const isAssignee = !!task && !!user?._id && idOf(task.assignedTo) === user._id;
  // Anyone else who opened this from a decision screen is on the reviewer side;
  // the server makes the final call on whether they may decide.
  const isReviewerSide = !!task && !isAssignee;
  const awaitingDecision = !!task && AWAITING_DECISION.includes(task.status);

  const resetForm = useCallback(() => {
    setRating(0);
    setHoveredRating(0);
    setComment('');
    setExistingFeedback(null);
    setIsEditing(false);
    setConfirmDelete(false);
    setMode('approve');
    setReworkReason('');
  }, []);

  const loadState = useCallback(async (): Promise<SidedFeedback | null> => {
    setFetching(true);
    try {
      const [taskData, feedback] = await Promise.all([
        tasksAPI.getById(taskId) as Promise<Task>,
        feedbackAPI.getTaskFeedback(taskId) as Promise<SidedFeedback[]>,
      ]);
      setTask(taskData);
      const assignee = !!user?._id && idOf(taskData?.assignedTo) === user._id;
      const side = assignee ? 'assignee' : 'reviewer';
      const mine = (feedback ?? []).find((f) =>
        idOf(f.userId) === user?._id
        && f.type === 'completion'
        && (f.authorRole ?? 'reviewer') === side) ?? null;
      setExistingFeedback(mine);
      if (mine) {
        setRating(mine.rating);
        setComment(mine.comment ?? '');
      }
      return mine;
    } catch (error) {
      toast({
        title: "Could not load feedback",
        description: describeRequestError(error, "Try opening the task again"),
        variant: "destructive",
      });
      return null;
    } finally {
      setFetching(false);
    }
  }, [taskId, user?._id]);

  useEffect(() => {
    if (open && taskId) {
      resetForm();
      loadState();
    } else {
      resetForm();
      setTask(null);
    }
  }, [open, taskId, loadState, resetForm]);

  const handleRequestRework = async () => {
    const reason = reworkReason.trim();
    if (!reason) {
      toast({ title: "A reason is required to request rework", variant: "destructive" });
      return;
    }

    setLoading(true);
    try {
      await tasksAPI.requestRework(taskId, reason);
      toast({ title: "Sent back", description: "The assignee has been notified." });
      onSuccess();
      onClose();
    } catch (error) {
      toast({
        title: "Error",
        description: describeRequestError(error, "Failed to request rework"),
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async () => {
    if (rating === 0) {
      toast({ title: "Please tap a star to rate", variant: "destructive" });
      return;
    }

    setLoading(true);
    try {
      if (existingFeedback && isEditing) {
        await feedbackAPI.updateTaskFeedback(taskId, existingFeedback._id, { rating, comment });
        toast({ title: "Updated!", description: "Feedback saved." });
      } else {
        await feedbackAPI.addTaskFeedback(taskId, { rating, comment, type: 'completion' });
        toast({
          title: isReviewerSide ? "Approved" : "Thanks!",
          description: isReviewerSide ? "The task is accepted and the assignee has been told." : "Feedback submitted.",
        });
      }
      onSuccess();
      onClose();
    } catch (error) {
      const response = (error as { response?: { status?: number; data?: { existingFeedbackId?: string } } })?.response;
      const existingId = response?.status === 409 ? response.data?.existingFeedbackId : undefined;
      if (existingId) {
        // Already rated (another tab, a double click): open that rating for editing
        // with what was just typed, rather than leaving the person stuck.
        const typedRating = rating;
        const typedComment = comment;
        const mine = await loadState();
        if (mine) {
          setRating(typedRating);
          setComment(typedComment);
          setIsEditing(true);
          toast({ title: "You have already rated this task", description: "Your rating is open to edit." });
          return;
        }
      }
      toast({
        title: "Error",
        description: describeRequestError(error, "Failed to submit feedback"),
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!existingFeedback) return;
    setLoading(true);
    try {
      await feedbackAPI.deleteTaskFeedback(taskId, existingFeedback._id);
      toast({ title: "Deleted", description: "Feedback removed." });
      onSuccess();
      onClose();
    } catch (error) {
      toast({
        title: "Error",
        description: describeRequestError(error, "Failed to delete feedback"),
        variant: "destructive",
      });
    } finally {
      setLoading(false);
      setConfirmDelete(false);
    }
  };

  const ratingLabels = ['', 'Poor', 'Fair', 'Good', 'Very Good', 'Excellent'];
  const showExistingView = Boolean(existingFeedback && !isEditing);
  // A reviewer's verdict on accepted work is withdrawn by rework, not deleted.
  const verdictIsLive = isReviewerSide && task?.status === 'completed'
    && (existingFeedback?.authorRole ?? 'reviewer') === 'reviewer';
  // The reviewer decides only on work waiting for a decision (approve), or
  // withdraws an approval already given (rework).
  const canDecide = isReviewerSide && (awaitingDecision || task?.status === 'completed');
  const canApprove = isReviewerSide && awaitingDecision;
  const reviewerHasNothingYet = isReviewerSide && !existingFeedback && !awaitingDecision && task?.status !== 'completed';
  // Editing an existing rating follows the button that opened it (Edit or Send
  // Back); a fresh decision on accepted work can only be a rework.
  const effectiveMode: 'approve' | 'rework' = existingFeedback && isEditing
    ? mode
    : (isReviewerSide && !canApprove ? 'rework' : mode);

  return (
    <Dialog
      open={open}
      onOpenChange={(isOpen) => {
        if (!isOpen && required && !existingFeedback) {
          toast({ title: "Feedback Required", description: "Please rate this task to continue.", variant: "destructive" });
          return;
        }
        onClose();
      }}
    >
      <DialogContent className="sm:max-w-[380px]">
        {fetching ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-6 h-6 animate-spin text-primary" />
          </div>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="text-lg">
                {showExistingView ? "Your Feedback" : isReviewerSide ? "Review Submission" : "Quick Rating"}
              </DialogTitle>
              <DialogDescription className="text-sm line-clamp-1">
                {taskTitle}
              </DialogDescription>
            </DialogHeader>

            <div className="py-4 space-y-4">
              {reviewerHasNothingYet && (
                <p className="rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">
                  This task has not been submitted for review yet. You can approve it or send it back once the assignee submits it.
                </p>
              )}

              {/* Approve vs rework, for the reviewer only. Hidden while viewing a
                  decision already made. */}
              {canDecide && !showExistingView && canApprove && (
                <div className="grid grid-cols-2 gap-2 rounded-lg bg-muted/40 p-1">
                  <button
                    type="button"
                    onClick={() => setMode('approve')}
                    className={cn(
                      "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                      mode === 'approve' ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"
                    )}
                    aria-pressed={mode === 'approve'}
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('rework')}
                    className={cn(
                      "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                      mode === 'rework' ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"
                    )}
                    aria-pressed={mode === 'rework'}
                  >
                    Request Rework
                  </button>
                </div>
              )}

              {!reviewerHasNothingYet && (effectiveMode === 'rework' && isReviewerSide && !showExistingView ? (
                <div className="space-y-2">
                  <label htmlFor="rework-reason" className="text-sm font-medium">
                    Reason <span className="text-destructive">*</span>
                  </label>
                  <Textarea
                    id="rework-reason"
                    placeholder={task?.status === 'completed'
                      ? "Explain why this accepted work needs to change"
                      : "Explain what needs to change before this can be approved"}
                    value={reworkReason}
                    onChange={(e) => setReworkReason(e.target.value)}
                    className="resize-none h-24"
                    maxLength={2000}
                  />
                  <p className="text-xs text-muted-foreground">
                    The task returns to the assignee&apos;s queue and they are notified.
                  </p>
                </div>
              ) : (
                <>
                  {/* Star Rating - big and easy to tap */}
                  <div className="flex flex-col items-center gap-2">
                    <div className="flex gap-2">
                      {[1, 2, 3, 4, 5].map((star) => (
                        <button
                          key={star}
                          type="button"
                          className={cn(
                            "p-1 transition-transform active:scale-90",
                            !showExistingView && "hover:scale-110"
                          )}
                          onMouseEnter={() => !showExistingView && setHoveredRating(star)}
                          onMouseLeave={() => !showExistingView && setHoveredRating(0)}
                          onClick={() => !showExistingView && setRating(star)}
                          disabled={showExistingView}
                          aria-label={`${star} star${star > 1 ? 's' : ''} - ${ratingLabels[star]}`}
                        >
                          <Star
                            className={cn(
                              "w-10 h-10 transition-colors duration-150",
                              (hoveredRating || rating) >= star
                                ? "fill-yellow-400 text-yellow-400"
                                : "text-muted-foreground/20"
                            )}
                          />
                        </button>
                      ))}
                    </div>
                    {(hoveredRating || rating) > 0 && (
                      <span className="text-sm text-muted-foreground font-medium">
                        {ratingLabels[hoveredRating || rating]}
                      </span>
                    )}
                  </div>

                  {/* Comment section */}
                  {showExistingView ? (
                    <div className="p-3 bg-muted/30 rounded-lg text-sm min-h-[50px]">
                      <p className="italic">{existingFeedback!.comment || "No comments."}</p>
                      <p className="text-[10px] text-muted-foreground mt-2">
                        {formatDate(existingFeedback!.createdAt)}
                      </p>
                    </div>
                  ) : rating > 0 ? (
                    <Textarea
                      placeholder="Quick comment (optional)"
                      aria-label="Comment"
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      className="resize-none h-16"
                      maxLength={2000}
                    />
                  ) : null}
                </>
              ))}
            </div>

            <DialogFooter className="gap-2">
              {showExistingView ? (
                <>
                  {verdictIsLive && (
                    <Button variant="outline" size="sm" className="gap-1.5" onClick={() => { setIsEditing(true); setMode('rework'); }}>
                      <RotateCcw className="w-3.5 h-3.5" /> Send Back
                    </Button>
                  )}
                  <Button variant="outline" size="sm" className="gap-1.5" onClick={() => { setIsEditing(true); setMode('approve'); }}>
                    <Edit2 className="w-3.5 h-3.5" /> Edit
                  </Button>
                  {!verdictIsLive && (
                    <Button variant="destructive" size="sm" className="gap-1.5" onClick={() => setConfirmDelete(true)} disabled={loading}>
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </Button>
                  )}
                </>
              ) : reviewerHasNothingYet ? (
                <Button variant="outline" size="sm" onClick={onClose}>Close</Button>
              ) : (
                <>
                  {!required && (
                    <Button variant="ghost" size="sm" onClick={isEditing ? () => setIsEditing(false) : onClose} disabled={loading}>
                      {isEditing ? "Cancel" : "Skip"}
                    </Button>
                  )}
                  {effectiveMode === 'rework' && isReviewerSide ? (
                    <Button
                      onClick={handleRequestRework}
                      disabled={loading || !reworkReason.trim()}
                      size="sm"
                      variant="destructive"
                      className="gap-1.5 min-w-[100px]"
                    >
                      {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                      Send Back
                    </Button>
                  ) : (
                    <Button
                      onClick={handleSubmit}
                      disabled={loading || rating === 0}
                      size="sm"
                      className="gap-1.5 min-w-[100px]"
                    >
                      {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                      {isEditing ? "Save" : isReviewerSide ? "Approve" : "Submit"}
                    </Button>
                  )}
                </>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>

      <AlertDialog open={confirmDelete} onOpenChange={(next) => { if (!next && !loading) setConfirmDelete(false); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete your feedback?</AlertDialogTitle>
            <AlertDialogDescription>
              Your rating and comment on &ldquo;{taskTitle}&rdquo; will be removed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={loading}>Keep It</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => { event.preventDefault(); handleDelete(); }}
              disabled={loading}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
}
