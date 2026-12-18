'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Plus, X, ArrowLeft, TrendingUp } from 'lucide-react';
import { SubmitButton } from '@/components/ui/submit-button';
import TeamMemberPicker from '@/components/hr/TeamMemberPicker';
import { useHasPermission } from '@/components/PermissionGuard';
import { describeRequestError } from '@/lib/api/requestError';
import { todayInputValue } from '@/lib/format';
import api from '@/lib/api/client';
import { toast } from '@/components/ui/use-toast';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';

export default function NewPIPPage() {
  const router = useRouter();
  // Only organisation-wide reviewers may name someone else as the plan's manager.
  const canAssignManager = useHasPermission('view_team_performance');
  const [loading, setLoading] = useState(false);
  const [formData, setFormData] = useState({
    teamMember: '',
    manager: '',
    title: '',
    reason: '',
    startDate: todayInputValue(),
    endDate: '',
    areasOfConcern: [{ area: '', description: '', severity: 'medium' }],
    goals: [{ description: '', targetDate: '' }],
    supportProvided: ['']
  });

  const addConcern = () => {
    setFormData({
      ...formData,
      areasOfConcern: [...formData.areasOfConcern, { area: '', description: '', severity: 'medium' }]
    });
  };

  const removeConcern = (idx: number) => {
    setFormData({
      ...formData,
      areasOfConcern: formData.areasOfConcern.filter((_, i) => i !== idx)
    });
  };

  const addGoal = () => {
    setFormData({
      ...formData,
      goals: [...formData.goals, { description: '', targetDate: '' }]
    });
  };

  const removeGoal = (idx: number) => {
    setFormData({
      ...formData,
      goals: formData.goals.filter((_, i) => i !== idx)
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    if (!formData.teamMember) {
      toast({ title: 'Choose a team member', description: 'Select who the plan is for.', variant: 'destructive' });
      return;
    }
    if (!formData.startDate || !formData.endDate || formData.endDate <= formData.startDate) {
      toast({ title: 'Check the dates', description: 'The plan needs a start date and a later end date.', variant: 'destructive' });
      return;
    }
    setLoading(true);
    try {
      const { manager, ...rest } = formData;
      await api.post('/performance/pips', {
        ...rest,
        ...(canAssignManager && manager ? { manager } : {}),
        areasOfConcern: formData.areasOfConcern.filter(a => a.area),
        goals: formData.goals.filter(g => g.description),
        supportProvided: formData.supportProvided.filter(s => s),
      });
      toast({ title: 'PIP Created', description: 'Performance improvement plan created successfully.' });
      router.push('/dashboard/performance');
    } catch (error) {
      toast({ title: 'Could not create the plan', description: describeRequestError(error, 'Submission failed'), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <PageShell maxWidth="lg">
      <div className="space-y-6">
        <PageHeader
          title="New Performance Improvement Plan"
          description="Set improvement objectives, checkpoints and review dates"
          icon={TrendingUp}
          breadcrumb={
            <button type="button" onClick={() => router.back()} className="p-2 hover:bg-accent rounded-lg" aria-label="Go back"><ArrowLeft className="w-4 h-4" /></button>
          }
        />

        <form onSubmit={handleSubmit} className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>PIP Details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="col-span-2 sm:col-span-1">
                  <Label htmlFor="pip-member">Team Member</Label>
                  <TeamMemberPicker
                    id="pip-member"
                    value={formData.teamMember || null}
                    onChange={(id) => setFormData({ ...formData, teamMember: id ?? '' })}
                    excludeIds={formData.manager ? [formData.manager] : undefined}
                  />
                </div>

                <div className="col-span-2 sm:col-span-1">
                  <Label htmlFor="pip-manager">Plan manager</Label>
                  {canAssignManager ? (
                    <TeamMemberPicker
                      id="pip-manager"
                      value={formData.manager || null}
                      onChange={(id) => setFormData({ ...formData, manager: id ?? '' })}
                      placeholder="You"
                      excludeIds={formData.teamMember ? [formData.teamMember] : undefined}
                      clearable
                    />
                  ) : (
                    <p id="pip-manager" className="flex h-10 items-center text-sm text-muted-foreground">You manage this plan.</p>
                  )}
                </div>

                <div className="col-span-2">
                  <Label htmlFor="pip-title">Title</Label>
                  <Input id="pip-title" value={formData.title} onChange={(e) => setFormData({ ...formData, title: e.target.value })} required />
                </div>

                <div className="col-span-2">
                  <Label htmlFor="pip-reason">Reason for PIP</Label>
                  <Textarea id="pip-reason" value={formData.reason} onChange={(e) => setFormData({ ...formData, reason: e.target.value })} rows={3} required />
                </div>

                <div className="col-span-2 sm:col-span-1">
                  <Label htmlFor="pip-start">Start Date</Label>
                  <Input id="pip-start" type="date" value={formData.startDate} onChange={(e) => setFormData({ ...formData, startDate: e.target.value })} required />
                </div>

                <div className="col-span-2 sm:col-span-1">
                  <Label htmlFor="pip-end">End Date</Label>
                  <Input id="pip-end" type="date" min={formData.startDate || undefined} value={formData.endDate} onChange={(e) => setFormData({ ...formData, endDate: e.target.value })} required />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Areas of Concern</CardTitle>
              <Button type="button" size="sm" onClick={addConcern}>
                <Plus className="h-4 w-4 mr-2" />
                Add Concern
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              {formData.areasOfConcern.map((concern, idx) => (
                <div key={idx} className="space-y-2 p-4 border rounded">
                  <div className="flex justify-between items-start">
                    <div className="flex-1 space-y-2">
                      <div>
                        <Label htmlFor={`pip-area-${idx}`}>Area</Label>
                        <Input id={`pip-area-${idx}`} value={concern.area} onChange={(e) => {
                          const newConcerns = [...formData.areasOfConcern];
                          newConcerns[idx].area = e.target.value;
                          setFormData({ ...formData, areasOfConcern: newConcerns });
                        }} />
                      </div>
                      <div>
                        <Label htmlFor={`pip-concern-description-${idx}`}>Description</Label>
                        <Textarea id={`pip-concern-description-${idx}`} value={concern.description} onChange={(e) => {
                          const newConcerns = [...formData.areasOfConcern];
                          newConcerns[idx].description = e.target.value;
                          setFormData({ ...formData, areasOfConcern: newConcerns });
                        }} rows={2} />
                      </div>
                      <div>
                        <Label htmlFor={`pip-severity-${idx}`}>Severity</Label>
                        <Select value={concern.severity} onValueChange={(v) => {
                          const newConcerns = [...formData.areasOfConcern];
                          newConcerns[idx].severity = v;
                          setFormData({ ...formData, areasOfConcern: newConcerns });
                        }}>
                          <SelectTrigger id={`pip-severity-${idx}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="low">Low</SelectItem>
                            <SelectItem value="medium">Medium</SelectItem>
                            <SelectItem value="high">High</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <Button type="button" variant="ghost" size="icon" aria-label="Remove concern" onClick={() => removeConcern(idx)}>
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Improvement Goals</CardTitle>
              <Button type="button" size="sm" onClick={addGoal}>
                <Plus className="h-4 w-4 mr-2" />
                Add Goal
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              {formData.goals.map((goal, idx) => (
                <div key={idx} className="flex gap-4 items-end">
                  <div className="flex-1">
                    <Label htmlFor={`pip-goal-description-${idx}`}>Description</Label>
                    <Input id={`pip-goal-description-${idx}`} value={goal.description} onChange={(e) => {
                      const newGoals = [...formData.goals];
                      newGoals[idx].description = e.target.value;
                      setFormData({ ...formData, goals: newGoals });
                    }} />
                  </div>
                  <div className="w-48">
                    <Label htmlFor={`pip-target-date-${idx}`}>Target Date</Label>
                    <Input id={`pip-target-date-${idx}`} type="date" value={goal.targetDate} onChange={(e) => {
                      const newGoals = [...formData.goals];
                      newGoals[idx].targetDate = e.target.value;
                      setFormData({ ...formData, goals: newGoals });
                    }} />
                  </div>
                  <Button type="button" variant="ghost" size="icon" aria-label="Remove goal" onClick={() => removeGoal(idx)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </CardContent>
          </Card>

          <div className="flex gap-4">
            <SubmitButton pending={loading}>Create PIP</SubmitButton>
            <Button type="button" variant="outline" onClick={() => router.back()}>Cancel</Button>
          </div>
        </form>
      </div>
      </PageShell>
    </>
  );
}
