"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { usePermissions } from "@/contexts/PermissionContext";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ArrowLeft, FileText } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { serviceAgreementAPI, ServiceAgreementData } from "@/lib/api/serviceAgreementAPI";
import AgreementForm, { emptyAgreement } from "../_components/AgreementForm";

export default function CreateServiceAgreementPage() {
  const router = useRouter();
  const { toast } = useToast();
  const { hasPermission, loading } = usePermissions();
  const canManage = hasPermission("manage_service_agreements");
  const [initial] = useState<ServiceAgreementData>(emptyAgreement);

  const back = () => router.push("/dashboard/service-agreements");

  const handleSubmit = async (data: ServiceAgreementData) => {
    await serviceAgreementAPI.create(data);
    toast({ title: "Agreement created", description: `Service agreement for ${data.teamMemberName} saved.` });
    back();
  };

  if (!loading && !canManage) {
    return (
      <PageShell maxWidth="xl">
          <Card>
            <CardContent className="pt-6 text-center space-y-3">
              <h2 className="text-xl font-semibold">You do not have permission to create service agreements</h2>
              <Button onClick={back}>Back to service agreements</Button>
            </CardContent>
          </Card>
      </PageShell>
    );
  }

  return (
    <PageShell maxWidth="xl">
        <div className="space-y-6">
          <PageHeader
            title="New service agreement"
            description="Fill in the details; the Word document is generated from them."
            icon={FileText}
            actions={
              <Button variant="ghost" size="sm" onClick={back}>
                <ArrowLeft className="h-4 w-4 mr-1" aria-hidden="true" /> Back
              </Button>
            }
          />
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold">Agreement details</CardTitle>
            </CardHeader>
            <CardContent>
              <AgreementForm initial={initial} submitLabel="Create agreement" onSubmit={handleSubmit} onCancel={back} />
            </CardContent>
          </Card>
        </div>
    </PageShell>
  );
}
