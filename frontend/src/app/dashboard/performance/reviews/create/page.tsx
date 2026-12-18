'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, ClipboardCheck, Loader2, Plus, X } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from '@/components/ui/use-toast';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import TeamMemberPicker from '@/components/hr/TeamMemberPicker';
import { useHasPermission } from '@/components/PermissionGuard';
import { describeRequestError } from '@/lib/api/requestError';
import { toDateInputValue } from '@/lib/format';
import performanceAPI, {
  type CompetencyRating,
  type ReviewInput,
  type ReviewType,
} from '@/lib/api/performanceAPI';

const COMPETENCIES = [
  'Communication', 'Teamwork', 'Problem Solving', 'Leadership',
  'Technical Skills', 'Time Management', 'Adaptability', 'Quality of Work',
];

const REVIEW_TYPES: Array<{ value: ReviewType; label: string }> = [
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'annual', label: 'Annual' },
  { value: 'probation', label: 'Probation' },
  { value: 'project', label: 'Project' },
  { value: 'custom', label: 'Custom' },
];

const LIST_FIELDS = [
  { key: 'strengths', label: 'Strengths' },
  { key: 'areasForImprovement', label: 'Areas for improvement' },
  { key: 'achievements', label: 'Achievements' },
  { key: 'goals', label: 'Goals for the next period' },
] as const;

type ListKey = (typeof LIST_FIELDS)[number]['key'];

interface FormState {
  teamMember: string;
  reviewer: string;
  reviewCycle: string;
  reviewType: ReviewType;
  startDate: string;
  endDate: string;
  dueDate: string;
  ratings: CompetencyRating[];
  strengths: string[];
  areasForImprovement: string[];
  achievements: string[];
  goals: string[];
  reviewerComments: string;
}

const emptyForm = (): FormState => ({
  teamMember: '',
  reviewer: '',
  reviewCycle: '',
  reviewType: 'quarterly',
  startDate: '',
  endDate: '',
  dueDate: '',
  ratings: COMPETENCIES.map((competency) => ({ competency, rating: 3, comments: '' })),
  strengths: [''],
  areasForImprovement: [''],
  achievements: [''],
  goals: [''],
  reviewerComments: '',
});

const clean = (items: string[]) => items.map((s) => s.trim()).filter(Boolean);
const orBlank = (items?: string[]) => (items && items.length ? [...items] : ['']);

/**
 * Write a performance review. With `?id=` it edits a review that is still
 * open (draft, pending or in progress); "Save draft" keeps it open and
 * "Complete review" finishes it, after which the team member is notified and
 * can acknowledge it.
 */
function ReviewForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const editingId = searchParams?.get('id') ?? null;
  // Organisation-wide reviewers may name someone else as the reviewer.
  const canAssignReviewer = useHasPermission('view_team_performance');

  const [form, setForm] = useState<FormState>(emptyForm);
  const [loadingReview, setLoadingReview] = useState(!!editingId);
  const [saving, setSaving] = useState<'draft' | 'complete' | null>(null);

  useEffect(() => {
    if (!editingId) return;
    let cancelled = false;
    performanceAPI
      .getReview(editingId)
      .then((review) => {
        if (cancelled) return;
        setForm({
          teamMember: review.teamMember?._id ?? '',
          reviewer: review.reviewer?._id ?? '',
          reviewCycle: review.reviewCycle ?? '',
          reviewType: review.reviewType ?? 'quarterly',
          startDate: toDateInputValue(review.reviewPeriod?.startDate),
          endDate: toDateInputValue(review.reviewPeriod?.endDate),
          dueDate: toDateInputValue(review.dueDate),
          ratings: review.ratings?.length
            ? review.ratings.map((r) => ({ competency: r.competency, rating: r.rating, comments: r.comments ?? '' }))
            : emptyForm().ratings,
          strengths: orBlank(review.strengths),
          areasForImprovement: orBlank(review.areasForImprovement),
          achievements: orBlank(review.achievements),
          goals: orBlank(review.goals),
          reviewerComments: review.reviewerComments ?? '',
        });
      })
      .catch((error) => {
        toast({ title: 'Could not load the review', description: describeRequestError(error, 'Review not found'), variant: 'destructive' });
        router.push('/dashboard/performance');
      })
      .finally(() => !cancelled && setLoadingReview(false));
    return () => {
      cancelled = true;
    };
  }, [editingId, router]);

  const setRating = (idx: number, patch: Partial<CompetencyRating>) =>
    setForm((f) => ({ ...f, ratings: f.ratings.map((r, i) => (i === idx ? { ...r, ...patch } : r)) }));

  const setListItem = (key: ListKey, idx: number, value: string) =>
    setForm((f) => ({ ...f, [key]: f[key].map((v, i) => (i === idx ? value : v)) }));

  const addListItem = (key: ListKey) => setForm((f) => ({ ...f, [key]: [...f[key], ''] }));
  const removeListItem = (key: ListKey, idx: number) =>
    setForm((f) => ({ ...f, [key]: f[key].length > 1 ? f[key].filter((_, i) => i !== idx) : [''] }));

  const validate = (): string | null => {
    if (!editingId && !form.teamMember) return 'Choose the team member being reviewed.';
    if (!form.reviewCycle.trim()) return 'Enter the review cycle, e.g. "Q3 2026".';
    if (!form.startDate || !form.endDate) return 'Enter the start and end of the review period.';
    if (form.endDate < form.startDate) return 'The review period cannot end before it starts.';
    if (!form.dueDate) return 'Enter the due date.';
    if (!form.reviewerComments.trim()) return 'Add your overall comments as reviewer.';
    return null;
  };

  const save = async (submit: boolean) => {
    if (saving) return;
    const problem = validate();
    if (problem) {
      toast({ title: 'Check the review', description: problem, variant: 'destructive' });
      return;
    }
    setSaving(submit ? 'complete' : 'draft');
    const payload: ReviewInput = {
      reviewCycle: form.reviewCycle.trim(),
      reviewType: form.reviewType,
      reviewPeriod: { startDate: form.startDate, endDate: form.endDate },
      ratings: form.ratings.map((r) => ({
        competency: r.competency,
        rating: r.rating,
        ...(r.comments?.trim() ? { comments: r.comments.trim() } : {}),
      })),
      strengths: clean(form.strengths),
      areasForImprovement: clean(form.areasForImprovement),
      achievements: clean(form.achievements),
      goals: clean(form.goals),
      reviewerComments: form.reviewerComments.trim(),
      dueDate: form.dueDate,
      submit,
      ...(canAssignReviewer && form.reviewer ? { reviewer: form.reviewer } : {}),
    };
    try {
      if (editingId) {
        await performanceAPI.updateReview(editingId, payload);
      } else {
        await performanceAPI.createReview({ ...payload, teamMember: form.teamMember });
      }
      toast({
        title: submit ? 'Review completed' : 'Draft saved',
        description: submit
          ? 'The team member has been notified and can now read and acknowledge it.'
          : 'You can finish the review later from the Reviews tab.',
      });
      router.push('/dashboard/performance?tab=reviews');
    } catch (error) {
      toast({ title: 'Could not save the review', description: describeRequestError(error, 'Submission failed'), variant: 'destructive' });
    } finally {
      setSaving(null);
    }
  };

  if (loadingReview) {
    return (
      <div className="flex flex-col items-center gap-4 py-10 text-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        <p className="text-muted-foreground">Loading the review…</p>
      </div>
    );
  }

  const average = form.ratings.length
    ? Math.round((form.ratings.reduce((sum, r) => sum + r.rating, 0) / form.ratings.length) * 10) / 10
    : 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title={editingId ? 'Edit Performance Review' : 'New Performance Review'}
        description="Rate competencies and record your comments as reviewer"
        icon={ClipboardCheck}
        breadcrumb={
          <Button type="button" variant="ghost" size="icon" onClick={() => router.back()} aria-label="Go back">
            <ArrowLeft className="h-4 w-4" />
          </Button>
        }
      />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          save(true);
        }}
        className="space-y-6"
      >
        <Card>
          <CardHeader>
            <CardTitle>Review details</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {!editingId && (
              <div>
                <Label htmlFor="review-member">Team member</Label>
                <TeamMemberPicker
                  id="review-member"
                  value={form.teamMember || null}
                  onChange={(id) => setForm((f) => ({ ...f, teamMember: id ?? '' }))}
                  excludeIds={form.reviewer ? [form.reviewer] : undefined}
                />
                <p className="mt-1 text-xs text-muted-foreground">You can review the people who report to you.</p>
              </div>
            )}
            {canAssignReviewer && (
              <div>
                <Label htmlFor="review-reviewer">Reviewer</Label>
                <TeamMemberPicker
                  id="review-reviewer"
                  value={form.reviewer || null}
                  onChange={(id) => setForm((f) => ({ ...f, reviewer: id ?? '' }))}
                  excludeIds={form.teamMember ? [form.teamMember] : undefined}
                  placeholder="You"
                  clearable
                />
              </div>
            )}
            <div>
              <Label htmlFor="review-cycle">Review cycle</Label>
              <Input
                id="review-cycle"
                value={form.reviewCycle}
                onChange={(e) => setForm((f) => ({ ...f, reviewCycle: e.target.value }))}
                placeholder="e.g. Q3 2026"
                required
              />
            </div>
            <div>
              <Label htmlFor="review-type">Review type</Label>
              <Select value={form.reviewType} onValueChange={(v) => setForm((f) => ({ ...f, reviewType: v as ReviewType }))}>
                <SelectTrigger id="review-type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {REVIEW_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="review-start">Period start</Label>
              <Input id="review-start" type="date" value={form.startDate} onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))} required />
            </div>
            <div>
              <Label htmlFor="review-end">Period end</Label>
              <Input id="review-end" type="date" min={form.startDate || undefined} value={form.endDate} onChange={(e) => setForm((f) => ({ ...f, endDate: e.target.value }))} required />
            </div>
            <div>
              <Label htmlFor="review-due">Due date</Label>
              <Input id="review-due" type="date" value={form.dueDate} onChange={(e) => setForm((f) => ({ ...f, dueDate: e.target.value }))} required />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Competency ratings</CardTitle>
            <CardDescription>1 = needs significant improvement, 5 = outstanding. Average: {average} / 5</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {form.ratings.map((rating, idx) => (
              <div key={rating.competency} className="grid grid-cols-1 gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_8rem]">
                <div className="space-y-2">
                  <Label htmlFor={`rating-comment-${idx}`}>{rating.competency}</Label>
                  <Input
                    id={`rating-comment-${idx}`}
                    value={rating.comments ?? ''}
                    onChange={(e) => setRating(idx, { comments: e.target.value })}
                    placeholder="Comments (optional)"
                  />
                </div>
                <div>
                  <Label htmlFor={`rating-${idx}`} className="sr-only">{rating.competency} rating</Label>
                  <Select value={String(rating.rating)} onValueChange={(v) => setRating(idx, { rating: Number(v) })}>
                    <SelectTrigger id={`rating-${idx}`} className="sm:mt-6"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {[1, 2, 3, 4, 5].map((n) => <SelectItem key={n} value={String(n)}>{n} / 5</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Observations</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-6 md:grid-cols-2">
            {LIST_FIELDS.map(({ key, label }) => (
              <div key={key} className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>{label}</Label>
                  <Button type="button" variant="ghost" size="sm" onClick={() => addListItem(key)}>
                    <Plus className="mr-1 h-3.5 w-3.5" />Add
                  </Button>
                </div>
                {form[key].map((value, idx) => (
                  <div key={idx} className="flex gap-2">
                    <Input
                      value={value}
                      onChange={(e) => setListItem(key, idx, e.target.value)}
                      aria-label={`${label} ${idx + 1}`}
                    />
                    <Button type="button" variant="ghost" size="icon" onClick={() => removeListItem(key, idx)} aria-label={`Remove ${label.toLowerCase()} ${idx + 1}`}>
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Reviewer comments</CardTitle>
          </CardHeader>
          <CardContent>
            <Label htmlFor="review-comments" className="sr-only">Reviewer comments</Label>
            <Textarea
              id="review-comments"
              rows={5}
              value={form.reviewerComments}
              onChange={(e) => setForm((f) => ({ ...f, reviewerComments: e.target.value }))}
              placeholder="Your overall assessment for the period"
              required
            />
          </CardContent>
        </Card>

        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={!!saving}>
            {saving === 'complete' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Complete review
          </Button>
          <Button type="button" variant="outline" disabled={!!saving} onClick={() => save(false)}>
            {saving === 'draft' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Save draft
          </Button>
          <Button type="button" variant="ghost" disabled={!!saving} onClick={() => router.back()}>Cancel</Button>
        </div>
      </form>
    </div>
  );
}

export default function ReviewFormPage() {
  return (
    <PageShell maxWidth="lg">
      <Suspense fallback={null}>
        <ReviewForm />
      </Suspense>
    </PageShell>
  );
}
