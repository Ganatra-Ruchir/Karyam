'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { feedbackAPI } from '@/lib/api/feedbackAPI';
import TeamMemberPicker from '@/components/hr/TeamMemberPicker';
import { teamsAPI } from '@/lib/api/teamMembersAPI';
import { describeRequestError } from '@/lib/api/requestError';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/components/ui/use-toast';
import { Send, ArrowLeft, MessageSquare } from 'lucide-react';
import { SubmitButton } from '@/components/ui/submit-button';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';

const competencies = ['Communication', 'Teamwork', 'Problem Solving', 'Leadership', 'Technical Skills', 'Reliability'];

export default function NewFeedbackPage() {
  const router = useRouter();
  const { user } = useAuth();
  const [loading, setLoading] = useState(false);
  const [formData, setFormData] = useState({
    teamMember: '',
    feedbackType: 'peer',
    ratings: competencies.map(c => ({ competency: c, rating: 5, comments: '' })),
    strengths: [''],
    improvements: [''],
    generalComments: '',
    isAnonymous: false
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    const isSelf = formData.feedbackType === 'self';
    if (!isSelf && !formData.teamMember) {
      toast({ title: "Choose a team member", description: "Select who the feedback is about.", variant: "destructive" });
      return;
    }
    if (!formData.generalComments.trim()) {
      toast({ title: "Add your comments", description: "General comments are required.", variant: "destructive" });
      return;
    }

    setLoading(true);
    try {
      // Self feedback is always about the writer's own record.
      const subject = isSelf ? (await teamsAPI.getMe())?._id : formData.teamMember;
      if (!subject) throw new Error('Your account has no team member record');
      await feedbackAPI.createPerformanceFeedback({
        ...formData,
        teamMember: subject,
        strengths: formData.strengths.filter(s => s.trim()),
        improvements: formData.improvements.filter(i => i.trim()),
      });
      
      toast({ title: "Feedback Submitted", description: "Successfully sent 360° feedback." });
      router.push('/dashboard/performance');
    } catch (error) {
      toast({ 
        title: "Submission Failed", 
        description: describeRequestError(error, "An unexpected error occurred"), 
        variant: "destructive" 
      });
    } finally {
      setLoading(false);
    }
  };

  type FormState = typeof formData;
  const handleFieldChange = <K extends keyof FormState>(field: K, value: FormState[K]) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  type RatingRow = FormState['ratings'][number];
  const handleRatingChange = <K extends keyof RatingRow>(idx: number, field: K, value: RatingRow[K]) => {
    setFormData(prev => ({
      ...prev,
      ratings: prev.ratings.map((r, i) => (i === idx ? { ...r, [field]: value } : r)),
    }));
  };

  return (
    <>
      <PageShell maxWidth="lg">
      <div className="space-y-6">
        <PageHeader
          title="Give 360° Feedback"
          description="Share structured feedback for a colleague"
          icon={MessageSquare}
          breadcrumb={
            <Button variant="ghost" size="icon" onClick={() => router.back()} aria-label="Go back">
              <ArrowLeft className="w-4 h-4" />
            </Button>
          }
        />

        <form onSubmit={handleSubmit} className="space-y-6">
          <Card className="shadow-sm">
            <CardHeader>
              <CardTitle className="text-lg">Feedback Context</CardTitle>
              <CardDescription>Specify who this feedback is for and the nature of your relationship.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <Label htmlFor="feedback-member">Team Member (Recipient)</Label>
                  {formData.feedbackType === 'self' ? (
                    <p id="feedback-member" className="flex h-10 items-center text-sm text-muted-foreground">
                      Yourself{user?.name ? ` (${user.name})` : ''}
                    </p>
                  ) : (
                    <TeamMemberPicker
                      id="feedback-member"
                      value={formData.teamMember || null}
                      onChange={(id) => handleFieldChange('teamMember', id ?? '')}
                    />
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="feedback-type">Relationship Type</Label>
                  <Select value={formData.feedbackType} onValueChange={(v) => handleFieldChange('feedbackType', v)}>
                    <SelectTrigger id="feedback-type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="self">Self Review</SelectItem>
                      <SelectItem value="manager">Manager to Team Member</SelectItem>
                      <SelectItem value="peer">Peer to Peer</SelectItem>
                      <SelectItem value="subordinate">Direct Report to Manager</SelectItem>
                      <SelectItem value="customer">Client/Customer</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="flex items-start space-x-3 p-3 bg-muted/50 rounded-lg">
                <Checkbox 
                  id="anonymous" 
                  checked={formData.isAnonymous}
                  onCheckedChange={(checked) => handleFieldChange('isAnonymous', checked as boolean)}
                  className="mt-1"
                />
                <div className="space-y-1">
                  <Label htmlFor="anonymous" className="cursor-pointer">Submit as Anonymous</Label>
                  <p className="text-xs text-muted-foreground">
                    Your identity will be hidden from the recipient, but administrators will still be able to see the provider.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle className="text-lg">Competency Ratings</CardTitle>
                <CardDescription>Rate the team member&apos;s performance across key metrics (1-5).</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              {formData.ratings.map((rating, idx) => (
                <div key={idx} className="space-y-3 p-4 rounded-xl bg-muted/20 border border-muted/50">
                  <div className="flex justify-between items-center">
                    <Label id={`rating-${idx}-label`} className="text-base font-semibold text-foreground">{rating.competency}</Label>
                    <div className="flex items-center gap-1" role="group" aria-labelledby={`rating-${idx}-label`}>
                      {[1, 2, 3, 4, 5].map(n => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => handleRatingChange(idx, 'rating', n)}
                          aria-label={`${n} of 5`}
                          aria-pressed={rating.rating === n}
                          className={`w-8 h-8 rounded-full flex items-center justify-center transition-all ${
                            rating.rating >= n 
                              ? 'bg-yellow-400 text-yellow-900 shadow-sm' 
                              : 'bg-muted text-muted-foreground hover:bg-muted-foreground/20'
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>
                  <Input 
                    placeholder={`Specific examples for ${rating.competency.toLowerCase()}...`} 
                    value={rating.comments} 
                    onChange={(e) => handleRatingChange(idx, 'comments', e.target.value)}
                    aria-label={`${rating.competency} examples`}
                    className="bg-background"
                  />
                </div>
              ))}
            </CardContent>
          </Card>

          <Card className="shadow-sm">
            <CardHeader>
              <CardTitle className="text-lg">Qualitative Feedback</CardTitle>
              <CardDescription>Provide detailed observations and summary comments.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="feedback-summary">Summary Comments</Label>
                <Textarea
                  id="feedback-summary"
                  placeholder="Overarching thoughts on performance, impact, and growth..."
                  value={formData.generalComments} 
                  onChange={(e) => handleFieldChange('generalComments', e.target.value)} 
                  rows={4}
                  required 
                />
              </div>
            
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="feedback-strengths">Primary Strengths</Label>
                  <Textarea
                    id="feedback-strengths"
                    placeholder="Key areas where this person excels (one per line)..."
                    value={formData.strengths.join('\n')}
                    onChange={(e) => handleFieldChange('strengths', e.target.value.split('\n'))}
                    rows={3}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="feedback-improvements">Areas for Improvement</Label>
                  <Textarea
                    id="feedback-improvements"
                    placeholder="Constructive feedback on skill gaps or behavior..."
                    value={formData.improvements.join('\n')}
                    onChange={(e) => handleFieldChange('improvements', e.target.value.split('\n'))}
                    rows={3}
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          <div className="flex gap-4 items-center justify-end pt-4">
            <Button type="button" variant="outline" onClick={() => router.back()}>Cancel</Button>
            <SubmitButton pending={loading} className="min-w-[150px] gap-2">
              <Send className="w-4 h-4" />
              Submit Feedback
            </SubmitButton>
          </div>
        </form>
      </div>
      </PageShell>
    </>
  );
}
