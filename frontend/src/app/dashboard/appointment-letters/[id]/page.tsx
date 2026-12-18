"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Ban, CheckCircle2, Download, Edit, FileText, Loader2, Send, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import SkeletonLoader from "@/components/shared/SkeletonLoader";
import EmptyState from "@/components/shared/EmptyState";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { usePermissions } from "@/contexts/PermissionContext";
import { useSocketEvent } from "@/lib/socket";
import { describeRequestError } from "@/lib/api/requestError";
import {
  AppointmentLetter,
  appointmentLetterAPI,
  EMPLOYMENT_TYPE_LABELS,
  formatDay,
  formatPaise,
  letterSubjectName,
} from "@/lib/api/appointmentLetterAPI";
import LetterStatusBadge from "../_components/LetterStatusBadge";

type PendingAction = "issue" | "accept" | "delete" | "revoke" | null;

const ACTION_COPY: Record<Exclude<PendingAction, null | "revoke">, { title: string; description: string; confirm: string }> = {
  issue: {
    title: "Issue this letter?",
    description: "The letter gets its number, can no longer be edited, and the team member is notified and can accept it.",
    confirm: "Issue letter",
  },
  accept: {
    title: "Accept your appointment letter?",
    description: "This records that you have read the letter and accept its terms.",
    confirm: "Accept",
  },
  delete: {
    title: "Delete this draft?",
    description: "The draft is removed permanently. Issued letters are revoked instead and are kept.",
    confirm: "Delete draft",
  },
};

function Detail({ label, value }: { label: string; value?: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm text-foreground">{value || "—"}</p>
    </div>
  );
}

export default function AppointmentLetterPage() {
  const router = useRouter();
  const params = useParams();
  const id = params?.id as string;
  const { user } = useAuth();
  const { hasPermission } = usePermissions();
  const canManage = hasPermission("create_appointment_letter");

  const [letter, setLetter] = useState<AppointmentLetter | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAction>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const [downloading, setDownloading] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      setLetter(await appointmentLetterAPI.get(id));
      setLoadError(null);
    } catch (error) {
      setLoadError(describeRequestError(error, "This letter could not be loaded."));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  useSocketEvent<{ _id?: string }>("appointmentLetter:changed", (payload) => {
    if (!payload?._id || payload._id === id) load();
  }, [id, load]);

  const isOwn = !!letter?.teamMember?.userId && !!user?._id && String(letter.teamMember.userId) === String(user._id);

  const close = () => {
    if (busy) return;
    setPending(null);
    setReason("");
  };

  const run = async () => {
    if (!letter || !pending) return;
    if (pending === "revoke" && reason.trim().length < 5) {
      toast({ title: "Give a reason", description: "Explain in at least 5 characters why the letter is revoked.", variant: "destructive" });
      return;
    }
    setBusy(true);
    try {
      if (pending === "delete") {
        await appointmentLetterAPI.remove(letter._id);
        toast({ title: "Draft deleted" });
        router.push("/dashboard/appointment-letters");
        return;
      }
      const next =
        pending === "issue" ? await appointmentLetterAPI.issue(letter._id)
          : pending === "accept" ? await appointmentLetterAPI.accept(letter._id)
            : await appointmentLetterAPI.revoke(letter._id, reason.trim());
      setLetter(next);
      toast({
        title: pending === "issue" ? "Letter issued" : pending === "accept" ? "Letter accepted" : "Letter revoked",
      });
      setPending(null);
      setReason("");
    } catch (error) {
      toast({ title: "That did not go through", description: describeRequestError(error, "Please try again."), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    if (!letter) return;
    setDownloading(true);
    try {
      await appointmentLetterAPI.downloadPdf(letter);
    } catch (error) {
      toast({ title: "Could not download the letter", description: describeRequestError(error, "Please try again."), variant: "destructive" });
    } finally {
      setDownloading(false);
    }
  };

  const back = (
    <Link href={canManage || hasPermission("view_appointment_letters") ? "/dashboard/appointment-letters" : "/dashboard/profile"}>
      <Button variant="ghost" size="sm" className="-ml-2">
        <ArrowLeft className="mr-1 h-4 w-4" /> Back
      </Button>
    </Link>
  );

  if (loading) {
    return (
      <PageShell>
        <div className="space-y-6">
          <PageHeader title="Appointment Letter" icon={FileText} breadcrumb={back} />
          <SkeletonLoader type="card" count={3} />
        </div>
      </PageShell>
    );
  }

  if (!letter) {
    return (
      <PageShell>
        <div className="space-y-6">
          <PageHeader title="Appointment Letter" icon={FileText} breadcrumb={back} />
          <EmptyState icon={FileText} title="Letter not available" description={loadError ?? "This letter could not be found."} />
        </div>
      </PageShell>
    );
  }

  const ctcBreakup = letter.ctcBreakup ?? [];
  const confirmCopy = pending && pending !== "revoke" ? ACTION_COPY[pending] : null;

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title={letter.letterNumber ? `Appointment Letter ${letter.letterNumber}` : "Appointment Letter (draft)"}
          description={`${letterSubjectName(letter)} · ${letter.designation}`}
          icon={FileText}
          breadcrumb={back}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" onClick={download} disabled={downloading}>
                {downloading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
                Download PDF
              </Button>
              {canManage && letter.status === "draft" && !letter.isLegacy && (
                <>
                  <Button variant="outline" onClick={() => router.push(`/dashboard/appointment-letters/${letter._id}/edit`)}>
                    <Edit className="mr-2 h-4 w-4" /> Edit
                  </Button>
                  <Button variant="outline" onClick={() => setPending("delete")}>
                    <Trash2 className="mr-2 h-4 w-4" /> Delete
                  </Button>
                  <Button onClick={() => setPending("issue")}>
                    <Send className="mr-2 h-4 w-4" /> Issue
                  </Button>
                </>
              )}
              {canManage && !isOwn && !letter.isLegacy && (letter.status === "issued" || letter.status === "accepted") && (
                <Button variant="destructive" onClick={() => setPending("revoke")}>
                  <Ban className="mr-2 h-4 w-4" /> Revoke
                </Button>
              )}
              {isOwn && letter.status === "issued" && (
                <Button onClick={() => setPending("accept")}>
                  <CheckCircle2 className="mr-2 h-4 w-4" /> Accept
                </Button>
              )}
            </div>
          }
        />

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <CardTitle>Summary</CardTitle>
            <LetterStatusBadge status={letter.status} />
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Detail label="Team member" value={letterSubjectName(letter)} />
            <Detail label="Designation" value={letter.designation} />
            <Detail label="Department" value={letter.department} />
            <Detail label="Employment type" value={letter.employmentType ? EMPLOYMENT_TYPE_LABELS[letter.employmentType] : undefined} />
            <Detail label="Joining date" value={formatDay(letter.joiningDate)} />
            <Detail label="Place of work" value={letter.workLocation} />
            <Detail
              label="Reporting to"
              value={
                letter.reportingManagerName
                || `${letter.reportingManager?.firstName ?? ""} ${letter.reportingManager?.lastName ?? ""}`.trim()
              }
            />
            <Detail label="Working hours" value={letter.workingHours} />
            <Detail label="Probation" value={typeof letter.probationMonths === "number" ? `${letter.probationMonths} months` : letter.legacyProbationPeriod} />
            <Detail label="Notice period" value={typeof letter.noticePeriodDays === "number" ? `${letter.noticePeriodDays} days` : undefined} />
            <Detail label="Issued" value={letter.issuedAt ? `${formatDay(letter.issuedAt)}${letter.issuedBy?.name ? ` by ${letter.issuedBy.name}` : ""}` : undefined} />
            <Detail label="Accepted" value={letter.acceptedAt ? formatDay(letter.acceptedAt) : undefined} />
          </CardContent>
        </Card>

        {letter.status === "revoked" && (
          <Card className="border-destructive/40">
            <CardContent className="space-y-1 pt-6 text-sm">
              <p className="font-medium text-destructive">
                Revoked {formatDay(letter.revokedAt)}{letter.revokedBy?.name ? ` by ${letter.revokedBy.name}` : ""}
              </p>
              {letter.revocationReason && <p className="text-muted-foreground">{letter.revocationReason}</p>}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Compensation</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {typeof letter.ctcAnnualPaise === "number" ? (
              <>
                <p className="text-sm">
                  Annual CTC <span className="font-semibold text-foreground">{formatPaise(letter.ctcAnnualPaise)}</span>
                  <span className="text-muted-foreground"> · {formatPaise(Math.round(letter.ctcAnnualPaise / 12))} a month</span>
                </p>
                {ctcBreakup.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border text-left text-muted-foreground">
                          <th className="py-2 font-medium">Component</th>
                          <th className="py-2 text-right font-medium">Annual</th>
                          <th className="py-2 text-right font-medium">Monthly</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ctcBreakup.map((row) => (
                          <tr key={row.label} className="border-b border-border last:border-0">
                            <td className="py-2">{row.label}</td>
                            <td className="py-2 text-right">{formatPaise(row.annualPaise)}</td>
                            <td className="py-2 text-right">{formatPaise(Math.round(row.annualPaise / 12))}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            ) : typeof letter.legacySalaryRupees === "number" ? (
              <p className="text-sm">Salary {formatPaise(Math.round(letter.legacySalaryRupees * 100))}</p>
            ) : (
              <p className="text-sm text-muted-foreground">No CTC recorded yet. It is required before the letter can be issued.</p>
            )}
          </CardContent>
        </Card>

        {(letter.identifiers?.pan || letter.identifiers?.aadhaarLast4 || letter.identifiers?.uan) && (
          <Card>
            <CardHeader>
              <CardTitle>Identifiers</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Detail label="PAN" value={letter.identifiers?.pan} />
              <Detail label="Aadhaar" value={letter.identifiers?.aadhaarLast4 ? `XXXX XXXX ${letter.identifiers.aadhaarLast4}` : undefined} />
              <Detail label="UAN" value={letter.identifiers?.uan} />
            </CardContent>
          </Card>
        )}

        {(letter.terms || letter.signatoryName) && (
          <Card>
            <CardHeader>
              <CardTitle>Terms and signatory</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {letter.terms && <p className="whitespace-pre-wrap text-sm text-foreground">{letter.terms}</p>}
              <Detail
                label="Signatory"
                value={[letter.signatoryName, letter.signatoryDesignation].filter(Boolean).join(", ")}
              />
            </CardContent>
          </Card>
        )}
      </div>

      <Dialog open={pending !== null} onOpenChange={(open) => !open && close()}>
        <DialogContent>
          {pending === "revoke" ? (
            <>
              <DialogHeader>
                <DialogTitle>Revoke this letter?</DialogTitle>
                <DialogDescription>
                  The letter stays on record marked revoked, and the team member is told why.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-2">
                <Label htmlFor="revokeReason">Reason *</Label>
                <Textarea
                  id="revokeReason"
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={1000}
                  placeholder="Why is this letter being revoked?"
                />
              </div>
            </>
          ) : confirmCopy ? (
            <DialogHeader>
              <DialogTitle>{confirmCopy.title}</DialogTitle>
              <DialogDescription>{confirmCopy.description}</DialogDescription>
            </DialogHeader>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant={pending === "revoke" || pending === "delete" ? "destructive" : "default"}
              onClick={run}
              disabled={busy || (pending === "revoke" && reason.trim().length < 5)}
            >
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {pending === "revoke" ? "Revoke letter" : confirmCopy?.confirm}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}
