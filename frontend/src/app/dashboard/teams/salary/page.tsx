"use client";

import { IndianRupee } from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import SalaryStructures from '@/components/salary/SalaryStructures';

export default function SalaryManagementPage() {
  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title="Salaries"
          description="Salary structures, their history and revisions"
          icon={IndianRupee}
        />
        <SalaryStructures />
      </div>
    </PageShell>
  );
}
