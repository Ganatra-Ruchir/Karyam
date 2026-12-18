"use client";

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import LeavePolicyForm, { emptyLeaveType, PolicyForm } from '../LeavePolicyForm';
import { toast } from '@/components/ui/use-toast';
import api from '@/lib/api/client';

export default function CreateLeavePolicyPage() {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<PolicyForm>({
    department: '',
    isDefault: false,
    validFrom: '',
    validTo: '',
    leaveTypes: [emptyLeaveType()],
    approvalLevels: [],
    annualLeavePool: { enabled: false, totalDays: 12, categories: [], overflowLeaveType: 'unpaid' },
  });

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
      
      await api.post('/leave-policies', cleanedForm);
      toast({ title: 'Success', description: 'Policy created successfully' });
      router.push('/dashboard/teams/leave-policy');
    } catch (error: any) {
      const errorData = error?.response?.data;
      let errorMsg = 'Failed to create policy';
      
      // Check for duplicate errors
      if (errorData?.error && typeof errorData.error === 'string') {
        if (errorData.error.includes('E11000') && errorData.error.includes('department')) {
          errorMsg = `A policy for department "${form.department}" already exists. Please edit the existing policy or choose a different department.`;
        } else {
          errorMsg = errorData.error;
        }
      } else if (errorData?.message) {
        errorMsg = errorData.message;
      } else if (error?.message) {
        errorMsg = error.message;
      }
      
      toast({ title: 'Error', description: errorMsg, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <LeavePolicyForm
      title="Create Absence Policy"
      subtitle="Define absence types and rules for a department"
      form={form}
      setForm={setForm}
      saving={saving}
      onSave={handleSave}
      saveLabel="Save Policy"
    />
  );
}
