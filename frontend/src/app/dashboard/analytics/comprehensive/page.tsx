//path: frontend/src/app/dashboard/analytics/comprehensive/page.tsx

"use client";

import React from "react";
import ComprehensiveAnalytics from "@/components/analytics/ComprehensiveDashboard";
import Breadcrumbs from "@/components/Breadcrumbs";
import { ProtectedPage } from "@/components/ProtectedPage";
import { PageShell } from "@/components/shared/PageShell";
import { PageHeader } from "@/components/shared/PageHeader";
import { BarChart3 } from "lucide-react";

export default function ComprehensiveAnalyticsPage() {
  return (
    <ProtectedPage permission="view_analytics">
      <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="Organizational Analytics"
            description="Real-time insights across Projects, HR, and Performance"
            icon={BarChart3}
            breadcrumb={<Breadcrumbs />}
          />
          <ComprehensiveAnalytics />
        </div>
      </PageShell>
    </ProtectedPage>
  );
}
