"use client";

import React, { useState, useEffect } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { 
  Star, 
  MessageSquare, 
  User,
  Edit2,
  Trash2, 
  Loader2,
  Send
} from 'lucide-react';
import { feedbackAPI, ProjectFeedback } from '@/lib/api/feedbackAPI';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/components/ui/use-toast';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/format';
import { describeRequestError } from '@/lib/api/requestError';
import { IconButton } from '@/components/ui/icon-button';

interface ProjectFeedbackProps {
  projectId: string;
}

export const ProjectFeedbackTab: React.FC<ProjectFeedbackProps> = ({ projectId }) => {
  const { user } = useAuth();
  const [feedbacks, setFeedbacks] = useState<ProjectFeedback[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  
  // Inline form state
  const [rating, setRating] = useState(0);
  const [hoveredRating, setHoveredRating] = useState(0);
  const [comment, setComment] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (projectId) fetchFeedback();
  }, [projectId]);

  const fetchFeedback = async () => {
    setLoading(true);
    try {
      const data = await feedbackAPI.getProjectFeedback(projectId);
      setFeedbacks(Array.isArray(data) ? data : []);
    } catch (error) {
      toast({ title: "Could not load feedback", description: describeRequestError(error, "Failed to load project feedback"), variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const startEdit = (fb: ProjectFeedback) => {
    setEditingId(fb._id);
    setRating(fb.rating);
    setComment(fb.comment);
    setShowForm(true);
  };

  const resetForm = () => {
    setEditingId(null);
    setRating(0);
    setHoveredRating(0);
    setComment('');
    setShowForm(false);
  };

  const handleSubmit = async () => {
    if (rating === 0) {
      toast({ title: "Rating required", description: "Please click a star to rate.", variant: "destructive" });
      return;
    }

    setSubmitting(true);
    try {
      if (editingId) {
        await feedbackAPI.updateProjectFeedback(projectId, editingId, { rating, comment });
        toast({ title: "Updated!", description: "Your feedback has been updated." });
      } else {
        await feedbackAPI.addProjectFeedback(projectId, { rating, comment });
        toast({ title: "Submitted!", description: "Thank you for your feedback!" });
      }
      resetForm();
      fetchFeedback();
    } catch (error: any) {
      toast({ 
        title: "Error", 
        description: error?.response?.data?.message || "Failed to submit feedback", 
        variant: "destructive" 
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = (feedbackId: string) => setPendingDeleteId(feedbackId);

  const confirmDelete = async () => {
    if (!pendingDeleteId || deleting) return;
    setDeleting(true);
    try {
      await feedbackAPI.deleteProjectFeedback(projectId, pendingDeleteId);
      toast({ title: "Deleted", description: "Feedback removed." });
      setPendingDeleteId(null);
      fetchFeedback();
    } catch (error: any) {
      toast({ title: "Error", description: error?.response?.data?.message || "Failed to delete feedback", variant: "destructive" });
    } finally {
      setDeleting(false);
    }
  };

  const userHasFeedback = feedbacks.some(fb => fb.createdBy?._id === user?._id);

  if (loading) return <div className="flex justify-center py-12"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>;

  return (
    <div className="space-y-5">
      {/* Inline Quick Feedback Form */}
      {(!userHasFeedback || showForm) && (
        <Card className="border-primary/20 bg-primary-subtle">
          <CardContent className="p-4 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold">
                {editingId ? "Edit your rating" : "Rate this project"}
              </p>
              {showForm && editingId && (
                <Button variant="ghost" size="sm" onClick={resetForm} className="text-xs h-7">
                  Cancel
                </Button>
              )}
            </div>
            
            {/* Star rating - large, easy to click */}
            <div className="flex gap-1.5">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  className="transition-transform active:scale-90 hover:scale-110 p-1"
                  onMouseEnter={() => setHoveredRating(star)}
                  onMouseLeave={() => setHoveredRating(0)}
                  onClick={() => setRating(star)}
                  aria-label={`Rate ${star} star${star > 1 ? 's' : ''}`}
                >
                  <Star
                    className={cn(
                      "w-9 h-9 transition-colors duration-150",
                      (hoveredRating || rating) >= star
                        ? "fill-yellow-400 text-yellow-400"
                        : "text-muted-foreground/25 hover:text-yellow-300"
                    )}
                  />
                </button>
              ))}
              {rating > 0 && (
                <span className="self-center ml-2 text-sm text-muted-foreground">
                  {rating === 1 && "Poor"}
                  {rating === 2 && "Fair"}
                  {rating === 3 && "Good"}
                  {rating === 4 && "Very Good"}
                  {rating === 5 && "Excellent"}
                </span>
              )}
            </div>

            {/* Comment appears after rating */}
            {rating > 0 && (
              <div className="space-y-2 animate-in fade-in slide-in-from-top-1 duration-200">
                <Textarea
                  placeholder="Any thoughts? (optional)"
                  aria-label="Comment"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  rows={2}
                  className="resize-none bg-card"
                />
                <Button 
                  onClick={handleSubmit} 
                  disabled={submitting}
                  size="sm"
                  className="bg-indigo-600 hover:bg-indigo-700 gap-2"
                >
                  {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  {editingId ? "Update" : "Submit"}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Feedback List */}
      {feedbacks.length > 0 ? (
        <div className="space-y-3">
          {feedbacks.map((fb) => (
            <div key={fb._id} className="flex items-start gap-3 p-3 rounded-lg border hover:bg-muted/30 transition-colors group">
              <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
                <User className="w-4 h-4 text-primary" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-sm font-medium">{fb.createdBy?.name || "Unknown"}</span>
                  <div className="flex gap-0.5">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <Star
                        key={star}
                        className={cn(
                          "w-3 h-3",
                          fb.rating >= star ? "fill-yellow-400 text-yellow-400" : "text-muted-foreground/20"
                        )}
                      />
                    ))}
                  </div>
                  <span className="text-[10px] text-muted-foreground">
                    {formatDate(fb.createdAt)}
                  </span>
                </div>
                {fb.comment && (
                  <p className="text-sm text-muted-foreground">{fb.comment}</p>
                )}
              </div>
              {fb.createdBy?._id === user?._id && (
                <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                  <IconButton label="Edit feedback" icon={<Edit2 className="w-3 h-3" />} className="h-7 w-7" onClick={() => startEdit(fb)} />
                  <IconButton label="Delete feedback" icon={<Trash2 className="w-3 h-3" />} className="h-7 w-7 text-destructive" onClick={() => handleDelete(fb._id)} />
                </div>
              )}
            </div>
          ))}
        </div>
      ) : !userHasFeedback ? null : (
        <div className="py-8 text-center text-muted-foreground">
          <MessageSquare className="w-8 h-8 mx-auto mb-2 opacity-30" />
          <p className="text-sm">No feedback yet. Be the first!</p>
        </div>
      )}
      <AlertDialog open={!!pendingDeleteId} onOpenChange={(open) => { if (!open && !deleting) setPendingDeleteId(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this feedback?</AlertDialogTitle>
            <AlertDialogDescription>Your rating and comment will be removed from the project.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Keep</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); void confirmDelete(); }} disabled={deleting}>
              {deleting ? 'Deleting…' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
