"use client";

import React from "react";
import { useRouter } from "next/navigation";
import ApprovalsManagement from "@/components/ApprovalsManagement";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { ArrowLeft, CheckCircle } from "lucide-react";

const ApprovalsPage = () => {
  const router = useRouter();

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title="Approvals"
          description="Every request waiting on your decision, one queue per kind of request."
          icon={CheckCircle}
          breadcrumb={
            <Button variant="ghost" size="sm" className="-ml-2" onClick={() => router.push("/dashboard/teams")}>
              <ArrowLeft className="h-4 w-4 mr-1" aria-hidden="true" />
              Back to Team
            </Button>
          }
        />
        <ApprovalsManagement />
      </div>
    </PageShell>
  );
};

export default ApprovalsPage;
