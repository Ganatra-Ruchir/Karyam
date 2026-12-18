"use client";

import { ShieldCheck } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { EmptyState } from "@/components/ui/empty-state";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePermissions } from "@/contexts/PermissionContext";
import DataRetention from "@/components/hr/DataRetention";
import AuditTrail from "@/components/hr/AuditTrail";
import ComplianceReports from "./ComplianceReports";

/**
 * HR compliance: data retention, the HR audit trail and the policy compliance
 * reports. Each tab appears only for the permission its API requires.
 */
export default function CompliancePage() {
  const { hasPermission, loading } = usePermissions();
  const tabs = [
    {
      value: "retention",
      label: "Data retention",
      show: hasPermission("manage_data_retention") || hasPermission("view_compliance"),
      render: () => <DataRetention showMyData={false} />,
    },
    { value: "audit", label: "Audit trail", show: hasPermission("view_audit_trail"), render: () => <AuditTrail /> },
    { value: "reports", label: "Reports", show: hasPermission("generate_compliance_reports"), render: () => <ComplianceReports /> },
  ].filter((t) => t.show);

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title="HR Compliance"
          description="Data retention, the HR audit trail and policy compliance reports"
          icon={ShieldCheck}
        />
        {loading ? null : tabs.length === 0 ? (
          <EmptyState
            card
            icon={ShieldCheck}
            title="Nothing to show"
            description="You do not have access to data retention, the audit trail or compliance reports."
          />
        ) : (
          <Tabs defaultValue={tabs[0].value} className="space-y-4">
            <TabsList>
              {tabs.map((t) => <TabsTrigger key={t.value} value={t.value}>{t.label}</TabsTrigger>)}
            </TabsList>
            {tabs.map((t) => (
              <TabsContent key={t.value} value={t.value}>{t.render()}</TabsContent>
            ))}
          </Tabs>
        )}
      </div>
    </PageShell>
  );
}
