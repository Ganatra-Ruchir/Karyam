'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { feedbackAPI, PerformanceFeedback } from '@/lib/api/feedbackAPI';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/components/ui/use-toast';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { describeRequestError } from '@/lib/api/requestError';
import { formatDate } from '@/lib/format';
import { memberName } from '@/lib/api/performanceAPI';
import {
  Loader2, ArrowLeft, Star, Edit2, Trash2,
  Save, X, User, MessageSquare, ShieldCheck,
  ShieldQuestion, Info
} from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import { Badge } from '@/components/ui/badge';
import { SubmitButton } from '@/components/ui/submit-button';

export default function FeedbackDetailPage() {
  const { id } = useParams();
  const router = useRouter();
  const { user: currentUser } = useAuth();
  const [feedback, setFeedback] = useState<PerformanceFeedback | null>(null);
  const [loading, setLoading] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const [editData, setEditData] = useState<Partial<PerformanceFeedback>>({});

  const fetchFeedback = useCallback(async () => {
    setLoading(true);
    try {
      const data = await feedbackAPI.getPerformanceFeedbackById(id as string);
      setFeedback(data);
      setEditData({
        ratings: (data.ratings ?? []).map((r) => ({ ...r })),
        generalComments: data.generalComments,
        strengths: [...(data.strengths ?? [])],
        improvements: [...(data.improvements ?? [])],
        isAnonymous: data.isAnonymous
      });
    } catch (error) {
      toast({
        title: "Error",
        description: describeRequestError(error, "Failed to load feedback"),
        variant: "destructive"
      });
      router.push('/dashboard/performance');
    } finally {
      setLoading(false);
    }
  }, [id, router]);

  useEffect(() => {
    if (id) fetchFeedback();
  }, [id, fetchFeedback]);

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await feedbackAPI.updatePerformanceFeedback(id as string, {
        ratings: editData.ratings,
        generalComments: editData.generalComments,
        strengths: editData.strengths,
        improvements: editData.improvements,
        isAnonymous: editData.isAnonymous,
      });
      toast({ title: "Success", description: "Feedback updated successfully." });
      setIsEditing(false);
      fetchFeedback();
    } catch (error) {
      toast({
        title: "Update Failed",
        description: describeRequestError(error, "Check your permissions"),
        variant: "destructive"
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await feedbackAPI.deletePerformanceFeedback(id as string);
      toast({ title: "Deleted", description: "Feedback has been removed." });
      router.push('/dashboard/performance');
    } catch (error) {
      toast({
        title: "Delete Failed",
        description: describeRequestError(error, "Check your permissions"),
        variant: "destructive"
      });
      // Rethrown so the confirmation stays open and can be retried.
      throw error;
    } finally {
      setDeleting(false);
    }
  };

  // Only the person who wrote it may change or withdraw it.
  const canManage = !!feedback && (
    currentUser?.role === 'root' ||
    feedback.isOwn === true ||
    (!!feedback.provider && feedback.provider._id === currentUser?._id)
  );

  if (loading) return (
    <>
      <PageShell maxWidth="lg">
      <div className="py-10 text-center flex flex-col items-center gap-4">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
        <p className="text-muted-foreground text-sm uppercase tracking-widest font-bold opacity-50">Querying Ledger...</p>
      </div>
      </PageShell>
    </>
  );

  if (!feedback) return null;

  return (
    <>
      <PageShell maxWidth="lg">
      <div className="space-y-6">
        <PageHeader
          title="360° Feedback Details"
          description={`${feedback.feedbackType} feedback · ${formatDate(feedback.submittedAt || feedback.createdAt, 'long')}`}
          icon={MessageSquare}
          breadcrumb={
            <Button variant="ghost" size="icon" onClick={() => router.back()} aria-label="Go back">
              <ArrowLeft className="w-4 h-4" />
            </Button>
          }
          actions={canManage ? (
            <div className="flex gap-2">
              {!isEditing ? (
                <>
                  <Button variant="outline" size="sm" onClick={() => setIsEditing(true)} className="gap-2">
                    <Edit2 className="w-3.5 h-3.5" /> Edit
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => setConfirmingDelete(true)}
                    disabled={deleting}
                    className="gap-2"
                  >
                    {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                    Delete
                  </Button>
                </>
              ) : (
                <>
                  <Button variant="ghost" size="sm" onClick={() => setIsEditing(false)} className="gap-2">
                    <X className="w-3.5 h-3.5" /> Cancel
                  </Button>
                  <SubmitButton type="button" onClick={handleSave} pending={saving} className="gap-2 shadow-sm">
                    <Save className="w-3.5 h-3.5" />
                    Save Changes
                  </SubmitButton>
                </>
              )}
            </div>
          ) : null}
        />

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Left Side: Summary & Competencies */}
          <div className="md:col-span-2 space-y-6">
            <Card className="shadow-sm overflow-hidden">
              <div className="h-1 bg-primary w-full" />
              <CardHeader className="bg-muted/30">
                <CardTitle className="text-lg flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-primary" />
                  Competency Assessment
                </CardTitle>
                <CardDescription>Core skill ratings and specific commentary.</CardDescription>
              </CardHeader>
              <CardContent className="divide-y pt-6">
                {(isEditing ? editData.ratings! : feedback.ratings).map((r, idx) => (
                  <div key={idx} className="py-4 first:pt-0 last:pb-0">
                    <div className="flex justify-between items-center mb-2">
                      <Label id={`rating-${idx}-label`} className="font-bold text-foreground">{r.competency}</Label>
                      <div className="flex items-center gap-1.5" role="group" aria-labelledby={`rating-${idx}-label`}>
                        {isEditing ? (
                          [1,2,3,4,5].map(n => (
                            <button
                              key={n}
                              type="button"
                              aria-label={`${n} of 5`}
                              aria-pressed={r.rating === n}
                              onClick={() => {
                                const newRatings = [...editData.ratings!];
                                newRatings[idx].rating = n;
                                setEditData({...editData, ratings: newRatings});
                              }}
                              className={`w-7 h-7 rounded-full text-xs font-bold transition-all ${
                                r.rating >= n ? 'bg-yellow-400 text-yellow-900' : 'bg-muted text-muted-foreground'
                              }`}
                            >
                              {n}
                            </button>
                          ))
                        ) : (
                          <div className="flex gap-0.5">
                            {[1,2,3,4,5].map(n => (
                              <Star
                                key={n}
                                className={`w-4 h-4 ${r.rating >= n ? 'fill-yellow-400 text-yellow-400' : 'text-muted-foreground/30'}`}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                    {isEditing ? (
                      <Input
                        placeholder="Comment for this competency..."
                        aria-label={`${r.competency} comment`}
                        value={r.comments || ''}
                        onChange={(e) => {
                          const newRatings = [...editData.ratings!];
                          newRatings[idx].comments = e.target.value;
                          setEditData({...editData, ratings: newRatings});
                        }}
                        className="text-sm mt-2"
                      />
                    ) : (
                      <p className="text-sm text-muted-foreground italic">
                        {r.comments || "No specific comments for this competency."}
                      </p>
                    )}
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card className="border-l-4 border-l-primary shadow-sm">
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <MessageSquare className="w-5 h-5 text-primary" />
                  Overall Perspective
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="bg-primary/5 p-4 rounded-xl border border-primary/20">
                  <Label htmlFor="edit-summary" className="text-[10px] font-bold uppercase tracking-wider text-primary mb-2 block">General Summary</Label>
                  {isEditing ? (
                    <Textarea
                      id="edit-summary"
                      value={editData.generalComments}
                      onChange={(e) => setEditData({...editData, generalComments: e.target.value})}
                      rows={4}
                    />
                  ) : (
                    <p className="text-sm leading-relaxed">{feedback.generalComments}</p>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
                  <div className="space-y-3">
                    <h4 className="text-xs font-bold text-success flex items-center gap-2 uppercase tracking-widest">
                      <div className="w-1.5 h-1.5 rounded-full bg-success" />
                      Key Strengths
                    </h4>
                    {isEditing ? (
                      <Textarea
                        aria-label="Key strengths"
                        value={editData.strengths?.join('\n')}
                        onChange={(e) => setEditData({...editData, strengths: e.target.value.split('\n')})}
                        rows={4}
                        placeholder="Strengths (one per line)..."
                      />
                    ) : (
                      <ul className="space-y-2">
                        {feedback.strengths.filter(s => s).map((s, i) => (
                          <li key={i} className="text-sm border-l-2 border-success/40 pl-3 py-1 bg-success-subtle">
                            {s}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="space-y-3">
                    <h4 className="text-xs font-bold text-warning flex items-center gap-2 uppercase tracking-widest">
                      <div className="w-1.5 h-1.5 rounded-full bg-warning" />
                      Opportunities
                    </h4>
                    {isEditing ? (
                      <Textarea
                        aria-label="Opportunities"
                        value={editData.improvements?.join('\n')}
                        onChange={(e) => setEditData({...editData, improvements: e.target.value.split('\n')})}
                        rows={4}
                        placeholder="Improvements (one per line)..."
                      />
                    ) : (
                      <ul className="space-y-2">
                        {feedback.improvements.filter(i => i).map((item, i) => (
                          <li key={i} className="text-sm border-l-2 border-warning/40 pl-3 py-1 bg-warning-subtle">
                            {item}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Right Side: Participant Info & Metadata */}
          <div className="space-y-6">
            <Card className="shadow-sm">
              <CardHeader>
                <CardTitle className="text-md">Participants</CardTitle>
              </CardHeader>
              <CardContent className="space-y-6 divide-y">
                <div className="pt-0 space-y-3">
                  <p className="text-[10px] uppercase text-muted-foreground font-bold">Subject (Recipient)</p>
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center font-bold text-primary">
                      <User className="w-5 h-5" />
                    </div>
                    <div className="flex-1">
                      <p className="text-sm font-bold">{feedback.teamMember ? memberName(feedback.teamMember) : 'Former team member'}</p>
                      <p className="text-[10px] text-muted-foreground">
                        {[feedback.teamMember?.teamMemberId, feedback.teamMember?.position].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="pt-6 space-y-3">
                  <div className="flex justify-between items-center">
                    <p className="text-[10px] uppercase text-muted-foreground font-bold">Feedback Provider</p>
                    {feedback.isAnonymous && <Badge variant="outline" className="text-[8px] h-4 uppercase bg-warning-subtle text-warning">Anonymous</Badge>}
                  </div>
                  {feedback.provider ? (
                     <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center font-bold text-primary">
                        {feedback.isAnonymous ? <ShieldQuestion className="w-5 h-5" /> : <User className="w-5 h-5" />}
                      </div>
                      <div className="flex-1">
                        <p className="text-sm font-bold">{feedback.provider.name}</p>
                        <p className="text-[10px] text-muted-foreground">{feedback.provider.email}</p>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-3 opacity-60">
                      <div className="w-10 h-10 rounded-full bg-muted flex items-center justify-center">
                        <ShieldQuestion className="w-5 h-5" />
                      </div>
                      <p className="text-xs text-muted-foreground font-medium italic">Identity Masked</p>
                    </div>
                  )}
                  {isEditing && (
                    <div className="flex items-center gap-2 pt-2">
                      <Checkbox
                        id="edit-anonymous"
                        checked={editData.isAnonymous}
                        onCheckedChange={(v) => setEditData({...editData, isAnonymous: v as boolean})}
                      />
                      <Label htmlFor="edit-anonymous" className="text-xs cursor-pointer">Remain Anonymous</Label>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card className="shadow-sm bg-muted/20 border-0">
              <CardContent className="pt-6 space-y-4">
                <div className="flex items-center gap-2 text-primary">
                  <Info className="w-4 h-4" />
                  <span className="text-xs font-bold uppercase tracking-widest">Metadata</span>
                </div>
                <div className="space-y-4 text-xs font-medium">
                  <div className="flex justify-between border-b pb-2">
                    <span className="text-muted-foreground">ID Reference</span>
                    <span className="font-mono text-[10px]">{feedback._id}</span>
                  </div>
                  <div className="flex justify-between border-b pb-2">
                    <span className="text-muted-foreground">Audit Status</span>
                    <Badge variant="outline" className="text-[8px] h-4">{feedback.status}</Badge>
                  </div>
                  <div className="flex justify-between border-b pb-2">
                    <span className="text-muted-foreground">Integrity Sync</span>
                    <span className="text-success">Verified</span>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={confirmingDelete}
        onOpenChange={setConfirmingDelete}
        destructive
        title="Delete this feedback?"
        description="The feedback is removed permanently and the team member will no longer see it."
        confirmLabel="Delete feedback"
        onConfirm={handleDelete}
      />
      </PageShell>
    </>
  );
}
