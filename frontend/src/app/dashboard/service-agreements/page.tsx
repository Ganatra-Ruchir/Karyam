"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { usePermissions } from "@/contexts/PermissionContext";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Download, Edit, FileText, Loader2, Plus, Trash2, Upload, FileCheck } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { ConfirmActionDialog } from "@/components/shared/ActionDialogs";
import { describeRequestError } from "@/lib/api/requestError";
import { formatDate, formatINR, todayInputValue } from "@/lib/format";
import {
  AGREEMENT_STATUSES,
  AgreementStatus,
  RENEWAL_STATUSES,
  RenewalStatus,
  ServiceAgreement,
  ServiceAgreementFilters,
  serviceAgreementAPI,
} from "@/lib/api/serviceAgreementAPI";

const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground shadow-sm focus:outline-none focus:ring-1 focus:ring-ring";
const EXPIRY_WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

// Date-only values are stored as UTC midnight, so they are shown in UTC to keep the calendar day.
const showDate = (value?: string) => formatDate(value, "medium", "UTC");

/** Download errors may be plain Errors carrying the server's message (blob responses). */
const errorText = (error: unknown, fallback: string) =>
  error instanceof Error && !(error as { isAxiosError?: boolean }).isAxiosError
    ? error.message
    : describeRequestError(error, fallback);

const statusVariant: Record<AgreementStatus, "secondary" | "success" | "outline" | "destructive"> = {
  draft: "secondary",
  active: "success",
  expired: "outline",
  terminated: "destructive",
};

const daysUntil = (value?: string): number | null => {
  if (!value) return null;
  const end = new Date(value).getTime();
  // "Today" is the organisation's calendar day, not the browser's.
  const [y, m, d] = todayInputValue().split("-").map(Number);
  const today = Date.UTC(y, m - 1, d);
  return Math.round((end - today) / DAY_MS);
};

export default function ServiceAgreementsPage() {
  const router = useRouter();
  const { toast } = useToast();
  const { hasPermission, loading: permissionsLoading } = usePermissions();
  const canViewAll = hasPermission("view_service_agreements");
  const canManage = hasPermission("manage_service_agreements");

  const [agreements, setAgreements] = useState<ServiceAgreement[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<AgreementStatus | "">("");
  const [renewalFilter, setRenewalFilter] = useState<RenewalStatus | "">("");
  const [expiringOnly, setExpiringOnly] = useState(false);
  const [deleting, setDeleting] = useState<ServiceAgreement | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [uploadTarget, setUploadTarget] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const fetchAgreements = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const filters: ServiceAgreementFilters = {};
    if (statusFilter) filters.status = statusFilter;
    if (renewalFilter) filters.renewalStatus = renewalFilter;
    if (expiringOnly) filters.expiringWithinDays = EXPIRY_WINDOW_DAYS;
    try {
      setAgreements(await serviceAgreementAPI.getAll(filters));
    } catch (error) {
      setLoadError(describeRequestError(error, "Service agreements could not be loaded"));
    } finally {
      setLoading(false);
    }
  }, [statusFilter, renewalFilter, expiringOnly]);

  useEffect(() => {
    if (!permissionsLoading) void fetchAgreements();
  }, [fetchAgreements, permissionsLoading]);

  const handleDelete = async () => {
    if (!deleting) return false;
    try {
      await serviceAgreementAPI.delete(deleting._id);
      toast({ title: "Agreement deleted" });
      await fetchAgreements();
      return true;
    } catch (error) {
      toast({ title: describeRequestError(error, "The agreement could not be deleted"), variant: "destructive" });
      return false;
    }
  };

  const handleGenerated = async (agreement: ServiceAgreement) => {
    setBusyId(agreement._id);
    try {
      await serviceAgreementAPI.downloadDOCX(agreement._id, agreement.teamMemberName);
    } catch (error) {
      toast({ title: errorText(error, "The document could not be generated"), variant: "destructive" });
    } finally {
      setBusyId(null);
    }
  };

  const handleSignedCopy = async (agreement: ServiceAgreement) => {
    if (!agreement.file) return;
    setBusyId(agreement._id);
    try {
      await serviceAgreementAPI.downloadFile(agreement._id, agreement.file.name);
    } catch (error) {
      toast({ title: errorText(error, "The signed copy could not be downloaded"), variant: "destructive" });
    } finally {
      setBusyId(null);
    }
  };

  const startUpload = (id: string) => {
    setUploadTarget(id);
    fileInputRef.current?.click();
  };

  const handleFileChosen = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Cleared straight away so choosing the same file twice still fires.
    event.target.value = "";
    const id = uploadTarget;
    setUploadTarget(null);
    if (!file || !id) return;
    setBusyId(id);
    try {
      await serviceAgreementAPI.uploadFile(id, file);
      toast({ title: "Signed copy attached", description: file.name });
      await fetchAgreements();
    } catch (error) {
      toast({ title: describeRequestError(error, "The document could not be attached"), variant: "destructive" });
    } finally {
      setBusyId(null);
    }
  };

  const renewalBadge = (agreement: ServiceAgreement) => {
    if (agreement.status !== "active") return null;
    if (agreement.renewalStatus === "due") return <Badge variant="warning" size="sm">Renewal due</Badge>;
    const days = daysUntil(agreement.endDate);
    if (days !== null && days >= 0 && days <= EXPIRY_WINDOW_DAYS) {
      return <Badge variant="warning" size="sm">Ends in {days} day{days === 1 ? "" : "s"}</Badge>;
    }
    return null;
  };

  return (
    <PageShell>
        <div className="space-y-6">
          <PageHeader
            title={canViewAll ? "Service Agreements" : "My Service Agreements"}
            description={canViewAll
              ? "Generate, track and renew service agreements."
              : "Agreements linked to your team member record."}
            icon={FileText}
            actions={canManage && (
              <Button onClick={() => router.push("/dashboard/service-agreements/create")} size="sm">
                <Plus className="h-4 w-4 mr-1.5" /> New agreement
              </Button>
            )}
          />

          {canViewAll && (
            <Card>
              <CardContent className="pt-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
                  <div className="space-y-1.5">
                    <Label htmlFor="filter-status" className="text-xs">Status</Label>
                    <select id="filter-status" className={SELECT_CLASS} value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value as AgreementStatus | "")}>
                      <option value="">All statuses</option>
                      {AGREEMENT_STATUSES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="filter-renewal" className="text-xs">Renewal</Label>
                    <select id="filter-renewal" className={SELECT_CLASS} value={renewalFilter}
                      onChange={(e) => setRenewalFilter(e.target.value as RenewalStatus | "")}>
                      <option value="">Any renewal state</option>
                      {RENEWAL_STATUSES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </div>
                  <label htmlFor="filter-expiring" className="flex items-center gap-2 text-sm cursor-pointer h-9">
                    <input id="filter-expiring" type="checkbox" className="h-4 w-4" checked={expiringOnly}
                      onChange={(e) => setExpiringOnly(e.target.checked)} />
                    Ending within {EXPIRY_WINDOW_DAYS} days
                  </label>
                </div>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold">
                {loading ? "Agreements" : `${agreements.length} agreement${agreements.length === 1 ? "" : "s"}`}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {loading ? (
                <div className="flex items-center justify-center py-16">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" />
                </div>
              ) : loadError ? (
                <div className="py-12 text-center space-y-3">
                  <p className="text-sm text-error">{loadError}</p>
                  <Button variant="outline" size="sm" onClick={() => void fetchAgreements()}>Try again</Button>
                </div>
              ) : agreements.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-center space-y-2">
                  <FileText className="h-10 w-10 text-muted-foreground" />
                  <p className="font-medium text-sm">No service agreements found</p>
                  {!canViewAll && (
                    <p className="text-xs text-muted-foreground">
                      An agreement appears here once HR links it to your team member record.
                    </p>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border text-xs text-muted-foreground">
                        <th className="px-4 py-3 text-left font-medium">Team member</th>
                        <th className="px-4 py-3 text-left font-medium">Designation</th>
                        <th className="px-4 py-3 text-left font-medium">Signed</th>
                        <th className="px-4 py-3 text-left font-medium">Term</th>
                        <th className="px-4 py-3 text-left font-medium">Status</th>
                        <th className="px-4 py-3 text-right font-medium">Monthly salary</th>
                        <th className="px-4 py-3 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {agreements.map((agreement) => (
                        <tr key={agreement._id} className="border-b border-border last:border-0 hover:bg-muted/30">
                          <td className="px-4 py-3">
                            <div className="font-medium">{agreement.teamMemberName}</div>
                            <div className="text-xs text-muted-foreground">
                              {agreement.teamMember ? "Linked to team member record" : "Not linked"}
                            </div>
                          </td>
                          <td className="px-4 py-3">{agreement.designation}</td>
                          <td className="px-4 py-3 text-muted-foreground">{showDate(agreement.agreementDate)}</td>
                          <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">
                            {agreement.startDate || agreement.endDate
                              ? `${showDate(agreement.startDate)} to ${showDate(agreement.endDate)}`
                              : "—"}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap gap-1">
                              <Badge variant={statusVariant[agreement.status] ?? "secondary"} size="sm" className="capitalize">
                                {agreement.status}
                              </Badge>
                              {renewalBadge(agreement)}
                              {agreement.renewalStatus === "renewed" && <Badge variant="info" size="sm">Renewed</Badge>}
                              {agreement.renewalStatus === "not_renewing" && <Badge variant="outline" size="sm">Not renewing</Badge>}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right font-medium">{formatINR(Number(agreement.salary) || 0, { decimals: 2 })}</td>
                          <td className="px-4 py-3">
                            <div className="flex justify-end gap-1">
                              <Button size="sm" variant="ghost" className="h-7 w-7 p-0"
                                aria-label={`Download generated agreement for ${agreement.teamMemberName}`}
                                title="Download generated agreement (Word)"
                                disabled={busyId === agreement._id}
                                onClick={() => void handleGenerated(agreement)}>
                                {busyId === agreement._id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                              </Button>
                              {agreement.file?.path && (
                                <Button size="sm" variant="ghost" className="h-7 w-7 p-0"
                                  aria-label={`Download signed copy for ${agreement.teamMemberName}`}
                                  title={`Signed copy: ${agreement.file.name}`}
                                  disabled={busyId === agreement._id}
                                  onClick={() => void handleSignedCopy(agreement)}>
                                  <FileCheck className="h-3.5 w-3.5" />
                                </Button>
                              )}
                              {canManage && (
                                <>
                                  <Button size="sm" variant="ghost" className="h-7 w-7 p-0"
                                    aria-label={agreement.file?.path ? "Replace signed copy" : "Upload signed copy"}
                                    title={agreement.file?.path ? "Replace signed copy" : "Upload signed copy"}
                                    disabled={busyId === agreement._id}
                                    onClick={() => startUpload(agreement._id)}>
                                    <Upload className="h-3.5 w-3.5" />
                                  </Button>
                                  <Button size="sm" variant="ghost" className="h-7 w-7 p-0"
                                    aria-label={`Edit agreement for ${agreement.teamMemberName}`} title="Edit"
                                    onClick={() => router.push(`/dashboard/service-agreements/${agreement._id}/edit`)}>
                                    <Edit className="h-3.5 w-3.5" />
                                  </Button>
                                  <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-destructive hover:text-destructive"
                                    aria-label={`Delete agreement for ${agreement.teamMemberName}`} title="Delete"
                                    onClick={() => setDeleting(agreement)}>
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </Button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <ConfirmActionDialog
            open={!!deleting}
            onOpenChange={(open) => !open && setDeleting(null)}
            title={`Delete the agreement for ${deleting?.teamMemberName ?? ""}?`}
            description="The record and any uploaded signed copy are removed permanently."
            confirmLabel="Delete"
            destructive
            onConfirm={handleDelete}
          />

          {/* One input for the whole list; `uploadTarget` says which row it is for. */}
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            aria-label="Choose the signed copy to upload"
            accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
            onChange={handleFileChosen}
          />
        </div>
    </PageShell>
  );
}
