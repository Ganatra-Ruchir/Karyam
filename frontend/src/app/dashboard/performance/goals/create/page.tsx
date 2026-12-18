'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Plus, X, ArrowLeft, Target } from 'lucide-react';
import { SubmitButton } from '@/components/ui/submit-button';
import TeamMemberPicker from '@/components/hr/TeamMemberPicker';
import { describeRequestError } from '@/lib/api/requestError';
import api from '@/lib/api/client';
import { toast } from '@/components/ui/use-toast';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';

export default function NewGoalPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [formData, setFormData] = useState({
    teamMember: '',
    title: '',
    description: '',
    type: 'personal',
    category: '',
    priority: 'medium',
    startDate: '',
    dueDate: '',
    targetValue: '',
    unit: '',
    keyResults: [{ description: '', targetValue: 0, unit: '' }],
    milestones: [{ title: '', dueDate: '' }]
  });

  const addKeyResult = () => {
    setFormData({
      ...formData,
      keyResults: [...formData.keyResults, { description: '', targetValue: 0, unit: '' }]
    });
  };

  const removeKeyResult = (idx: number) => {
    setFormData({
      ...formData,
      keyResults: formData.keyResults.filter((_, i) => i !== idx)
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    try {
      // No team member means the goal is the caller's own.
      const { teamMember, ...rest } = formData;
      await api.post('/performance/goals', {
        ...rest,
        ...(teamMember ? { teamMember } : {}),
        keyResults: formData.keyResults.filter(kr => kr.description),
        milestones: formData.milestones.filter(m => m.title)
      });
      toast({ title: 'Goal Created', description: 'Goal created successfully.' });
      router.push('/dashboard/performance');
    } catch (error) {
      toast({ title: 'Could not create the goal', description: describeRequestError(error, 'Submission failed'), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <PageShell maxWidth="lg">
      <div className="space-y-6">
        <PageHeader
          title="New Goal"
          description="Define a goal with key results and milestones"
          icon={Target}
          breadcrumb={
            <button type="button" onClick={() => router.back()} className="p-2 hover:bg-accent rounded-lg" aria-label="Go back"><ArrowLeft className="w-4 h-4" /></button>
          }
        />

        <form onSubmit={handleSubmit} className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Goal Details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="col-span-2">
                  <Label htmlFor="goal-member">Team Member</Label>
                  <TeamMemberPicker
                    id="goal-member"
                    value={formData.teamMember || null}
                    onChange={(id) => setFormData({ ...formData, teamMember: id ?? '' })}
                    placeholder="Yourself"
                    clearable
                  />
                  <p className="mt-1 text-xs text-muted-foreground">
                    Leave empty for your own goal. You can set goals for the people who report to you.
                  </p>
                </div>

                <div className="col-span-2">
                  <Label htmlFor="goal-title">Title</Label>
                  <Input id="goal-title" value={formData.title} onChange={(e) => setFormData({...formData, title: e.target.value})} required />
                </div>

                <div className="col-span-2">
                  <Label htmlFor="goal-description">Description</Label>
                  <Textarea id="goal-description" value={formData.description} onChange={(e) => setFormData({...formData, description: e.target.value})} rows={3} required />
                </div>

                <div>
                  <Label htmlFor="goal-type">Type</Label>
                  <Select value={formData.type} onValueChange={(v) => setFormData({...formData, type: v})}>
                    <SelectTrigger id="goal-type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="OKR">OKR</SelectItem>
                      <SelectItem value="KPI">KPI</SelectItem>
                      <SelectItem value="personal">Personal</SelectItem>
                      <SelectItem value="team">Team</SelectItem>
                      <SelectItem value="company">Company</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div>
                  <Label htmlFor="goal-priority">Priority</Label>
                  <Select value={formData.priority} onValueChange={(v) => setFormData({...formData, priority: v})}>
                    <SelectTrigger id="goal-priority">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="low">Low</SelectItem>
                      <SelectItem value="medium">Medium</SelectItem>
                      <SelectItem value="high">High</SelectItem>
                      <SelectItem value="critical">Critical</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div>
                  <Label htmlFor="goal-category">Category</Label>
                  <Input id="goal-category" value={formData.category} onChange={(e) => setFormData({...formData, category: e.target.value})} required />
                </div>

                <div>
                  <Label htmlFor="goal-start-date">Start Date</Label>
                  <Input id="goal-start-date" type="date" value={formData.startDate} onChange={(e) => setFormData({...formData, startDate: e.target.value})} required />
                </div>

                <div>
                  <Label htmlFor="goal-due-date">Due Date</Label>
                  <Input id="goal-due-date" type="date" value={formData.dueDate} onChange={(e) => setFormData({...formData, dueDate: e.target.value})} required />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Key Results</CardTitle>
              <Button type="button" size="sm" onClick={addKeyResult}>
                <Plus className="h-4 w-4 mr-2" />
                Add Key Result
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              {formData.keyResults.map((kr, idx) => (
                <div key={idx} className="flex gap-4 items-end">
                  <div className="flex-1">
                    <Label htmlFor={`goal-kr-description-${idx}`}>Description</Label>
                    <Input id={`goal-kr-description-${idx}`} value={kr.description} onChange={(e) => {
                      const newKRs = [...formData.keyResults];
                      newKRs[idx].description = e.target.value;
                      setFormData({...formData, keyResults: newKRs});
                    }} />
                  </div>
                  <div className="w-32">
                    <Label htmlFor={`goal-target-${idx}`}>Target</Label>
                    <Input id={`goal-target-${idx}`} type="number" value={kr.targetValue} onChange={(e) => {
                      const newKRs = [...formData.keyResults];
                      newKRs[idx].targetValue = parseFloat(e.target.value);
                      setFormData({...formData, keyResults: newKRs});
                    }} />
                  </div>
                  <div className="w-32">
                    <Label htmlFor={`goal-unit-${idx}`}>Unit</Label>
                    <Input id={`goal-unit-${idx}`} value={kr.unit} onChange={(e) => {
                      const newKRs = [...formData.keyResults];
                      newKRs[idx].unit = e.target.value;
                      setFormData({...formData, keyResults: newKRs});
                    }} />
                  </div>
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove key result ${idx + 1}`} onClick={() => removeKeyResult(idx)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </CardContent>
          </Card>

          <div className="flex gap-4">
            <SubmitButton pending={loading}>Create Goal</SubmitButton>
            <Button type="button" variant="outline" onClick={() => router.back()}>Cancel</Button>
          </div>
        </form>
      </div>
      </PageShell>
    </>
  );
}
