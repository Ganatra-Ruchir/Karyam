"use client";

import React, { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { usePermissions } from "@/contexts/PermissionContext";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ArrowLeft, FileText, Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { describeRequestError } from "@/lib/api/requestError";
import { toDateInputValue } from "@/lib/format";
import { serviceAgreementAPI, ServiceAgreementData } from "@/lib/api/serviceAgreementAPI";
import AgreementForm from "../../_components/AgreementForm";

// Stored as UTC midnight, so the UTC calendar day is the one that was entered.
const dateInput = (value?: string) => toDateInputValue(value, "UTC");

export default function EditServiceAgreementPage() {
  const router = useRouter();
  const params = useParams();
  const agreementId = params?.id as string;
  const { toast } = useToast();
  const { hasPermission, loading: permissionsLoading } = usePermissions();
  const canManage = hasPermission("manage_service_agreements");

  const [initial, setInitial] = useState<ServiceAgreementData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const back = () => router.push("/dashboard/service-agreements");

  useEffect(() => {
    if (!agreementId) return;
    let cancelled = false;
    serviceAgreementAPI.getById(agreementId)
      .then((agreement) => {
        if (cancelled) return;
        setInitial({
          teamMember: typeof agreement.teamMember === "string" ? agreement.teamMember : "",
          teamMemberName: agreement.teamMemberName,
          parentName: agreement.parentName,
          teamMemberAge: agreement.teamMemberAge,
          teamMemberAddress: agreement.teamMemberAddress,
          designation: agreement.designation,
          salary: agreement.salary,
          agreementDay: agreement.agreementDay,
          agreementMonth: agreement.agreementMonth,
          agreementYear: agreement.agreementYear,
          agreementDate: dateInput(agreement.agreementDate),
          startDate: dateInput(agreement.startDate),
          endDate: dateInput(agreement.endDate),
          status: agreement.status,
          renewalStatus: agreement.renewalStatus,
        });
      })
      .catch((error) => {
        if (!cancelled) setLoadError(describeRequestError(error, "The agreement could not be loaded"));
      });
    return () => { cancelled = true; };
  }, [agreementId]);

  const handleSubmit = async (data: ServiceAgreementData) => {
    await serviceAgreementAPI.update(agreementId, data);
    toast({ title: "Agreement updated" });
    back();
  };

  if (!permissionsLoading && !canManage) {
    return (
      <PageShell maxWidth="xl">
          <Card>
            <CardContent className="pt-6 text-center space-y-3">
              <h2 className="text-xl font-semibold">You do not have permission to edit service agreements</h2>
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
            title="Edit service agreement"
            description="Changes apply to the next generated document."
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
              {loadError ? (
                <div className="space-y-3">
                  <p className="text-sm text-error">{loadError}</p>
                  <Button variant="outline" onClick={back}>Back to service agreements</Button>
                </div>
              ) : !initial ? (
                <div className="flex justify-center py-12">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" />
                </div>
              ) : (
                <AgreementForm initial={initial} submitLabel="Save changes" onSubmit={handleSubmit} onCancel={back} />
              )}
            </CardContent>
          </Card>
        </div>
    </PageShell>
  );
}
