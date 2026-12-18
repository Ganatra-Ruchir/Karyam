"use client";

import { useState, useEffect } from 'react';
import { useRouter, useParams } from 'next/navigation';
import LeavePolicyForm, { PolicyForm, LeaveType } from '../../LeavePolicyForm';
import { Skeleton } from '@/components/ui/skeleton';
import { Card, CardContent } from '@/components/ui/card';
import { PageShell } from '@/components/shared/PageShell';
import { toast } from '@/components/ui/use-toast';
import api from '@/lib/api/client';

export default function EditLeavePolicyPage() {
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<PolicyForm>({
    department: '',
    isDefault: false,
    validFrom: '',
    validTo: '',
    leaveTypes: [],
    approvalLevels: [],
    annualLeavePool: { enabled: false, totalDays: 12, categories: [], overflowLeaveType: 'unpaid' },
  });

  useEffect(() => {
    const load = async () => {
      try {
        const res = await api.get('/leave-policies');
        const policies = Array.isArray(res.data) ? res.data : (res.data?.data ?? []);
        const policy = policies.find((p: any) => p._id === id);
        if (!policy) throw new Error();
        setForm({
          department: policy.department,
          isDefault: policy.isDefault,
          validFrom: policy.validFrom ? policy.validFrom.slice(0, 10) : '',
          validTo: policy.validTo ? policy.validTo.slice(0, 10) : '',
          leaveTypes: policy.leaveTypes.map((lt: LeaveType) => ({ ...lt })),
          approvalLevels: policy.approvalLevels ? policy.approvalLevels.map((al: any) => ({ ...al })) : [],
          // A policy saved before the shared allowance existed has no pool;
          // it reads as off, which is exactly how it has been behaving.
          annualLeavePool: {
            enabled: policy.annualLeavePool?.enabled ?? false,
            totalDays: policy.annualLeavePool?.totalDays ?? 12,
            categories: policy.annualLeavePool?.categories ?? [],
            overflowLeaveType: policy.annualLeavePool?.overflowLeaveType ?? 'unpaid',
          },
        });
      } catch {
        toast({ title: 'Error', description: 'Failed to load policy', variant: 'destructive' });
        router.push('/dashboard/teams/leave-policy');
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [id]);

  const handleSave = async () => {
    setSaving(true);
    try {
      // Filter out empty approval levels before sending
      const cleanedForm = {
        ...form,
        approvalLevels: form.approvalLevels.filter(al => al.label.trim() && al.role.trim())
      };
      
      // For default policies, don't send department field
      if (cleanedForm.isDefault) {
        delete (cleanedForm as any).department;
      }
      
      await api.put(`/leave-policies/${id}`, cleanedForm);
      toast({ title: 'Success', description: 'Policy updated successfully' });
      router.push('/dashboard/teams/leave-policy');
    } catch (error: any) {
      const errorData = error?.response?.data;
      let errorMsg = 'Failed to update policy';
      
      // Check for duplicate errors
      if (errorData?.error && typeof errorData.error === 'string') {
        if (errorData.error.includes('E11000') && errorData.error.includes('department')) {
          errorMsg = `A policy for department "${form.department}" already exists. Please choose a different department.`;
        } else {
          errorMsg = errorData.error;
        }
      } else if (errorData?.message) {
        errorMsg = errorData.message;
      }
      
      toast({ title: 'Error', description: errorMsg, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <PageShell maxWidth="md">
        <div className="space-y-6">
          <Skeleton className="h-8 w-64" />
          <Card><CardContent className="p-6 space-y-4">
            {[1, 2, 3].map(i => <Skeleton key={i} className="h-10 w-full" />)}
          </CardContent></Card>
          <Card><CardContent className="p-6 space-y-4">
            {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-10 w-full" />)}
          </CardContent></Card>
        </div>
      </PageShell>
    );
  }

  return (
    <LeavePolicyForm
      title="Edit Absence Policy"
      subtitle={form.department}
      form={form}
      setForm={setForm}
      saving={saving}
      onSave={handleSave}
      saveLabel="Save Changes"
    />
  );
}
