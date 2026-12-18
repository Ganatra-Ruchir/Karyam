"use client";

import React from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePermissions } from "@/contexts/PermissionContext";
import DocumentRepository from "@/components/hr/DocumentRepository";
import StatutoryCompliance from "@/components/hr/StatutoryCompliance";
import PolicyAcknowledgment from "@/components/hr/PolicyAcknowledgment";
import AuditTrail from "@/components/hr/AuditTrail";
import DataRetention from "@/components/hr/DataRetention";

interface TeamMember {
  _id: string;
  firstName: string;
  lastName: string;
}

/**
 * The Compliance tab of Team Management. Retention and the audit trail appear
 * only for the permission their APIs require; the full screen is
 * /dashboard/teams/compliance.
 */
// `teamMembers` is accepted for the existing caller; every tab now finds members itself.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export default function ComplianceManagement(_props: { teamMembers?: TeamMember[] } = {}) {
  const { hasPermission } = usePermissions();
  const canSeeRetention = hasPermission("manage_data_retention") || hasPermission("view_compliance");
  const canSeeAudit = hasPermission("view_audit_trail");

  return (
    <div className="space-y-6">
      <Tabs defaultValue="documents">
        <TabsList className="flex h-auto flex-wrap justify-start">
          <TabsTrigger value="documents">Documents</TabsTrigger>
          <TabsTrigger value="statutory">Statutory</TabsTrigger>
          <TabsTrigger value="policies">Policies</TabsTrigger>
          {canSeeRetention && <TabsTrigger value="retention">Data retention</TabsTrigger>}
          {canSeeAudit && <TabsTrigger value="audit">Audit trail</TabsTrigger>}
        </TabsList>
        <TabsContent value="documents" className="mt-4">
          <DocumentRepository />
        </TabsContent>
        <TabsContent value="statutory" className="mt-4">
          <StatutoryCompliance />
        </TabsContent>
        <TabsContent value="policies" className="mt-4">
          <PolicyAcknowledgment />
        </TabsContent>
        {canSeeRetention && (
          <TabsContent value="retention" className="mt-4">
            <DataRetention showMyData={false} />
          </TabsContent>
        )}
        {canSeeAudit && (
          <TabsContent value="audit" className="mt-4">
            <AuditTrail />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
