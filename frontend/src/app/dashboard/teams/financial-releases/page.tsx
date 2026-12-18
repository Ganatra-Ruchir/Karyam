"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { FileCheck, Plus, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog, ReasonDialog } from "@/components/ui/confirm-dialog";
import { SubmitButton } from "@/components/ui/submit-button";
import { ErrorState } from "@/components/ui/error-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/use-toast";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { usePermissions } from "@/contexts/PermissionContext";
import { useRealtimeRefetch } from "@/hooks/useRealtimeRefetch";
import { formatDate, formatDateTime } from "@/lib/format";
import api from "@/lib/api/client";
import financialDocumentReleaseAPI, {
  type FinancialDocumentRelease,
  type FinancialDocumentType,
  type FinancialReleaseStage,
  type ReleasableRun,
} from "@/lib/api/financialDocumentReleaseAPI";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const PAGE_SIZE = 20;
const MIN_REASON = 10;

const TYPE_LABEL: Record<FinancialDocumentType, string> = {
  payslip_batch: "Payslips for a payroll run",
  payslip: "One payslip",
  salary_receipt: "Salary receipt",
  financial_document: "Other financial document",
};

const STAGE_LABEL: Record<FinancialReleaseStage, string> = {
  manager: "Manager",
  admin: "Admin",
  finance_hr: "Finance / HR",
};

const STATUS_LABEL: Record<string, string> = {
  pending: "Awaiting approval", approved: "Approved, not sent", rejected: "Rejected", sent: "Sent",
};

const runLabel = (r?: { year: number; month: number; type?: string } | null) =>
  r ? `${MONTHS[r.month - 1]} ${r.year}${r.type === "adjustment" ? " (adjustment)" : ""}` : "";

const errorMessage = (error: unknown, fallback: string): string => {
  const e = error as { response?: { data?: { message?: string } }; message?: string } | undefined;
  return e?.response?.data?.message || e?.message || fallback;
};

const subjectOf = (r: FinancialDocumentRelease): string => {
  if (r.documentType === "payslip_batch") return `All payslips — ${runLabel(r.payrollRun)}`;
  const who = [r.teamMember?.firstName, r.teamMember?.lastName].filter(Boolean).join(" ") || r.teamMember?.teamMemberId || "Team member";
  if (r.documentType === "payslip") return `${who} — payslip ${runLabel(r.payslip)}`;
  return `${who} — ${r.documentLabel || TYPE_LABEL[r.documentType]}`;
};

interface MemberOption { _id: string; firstName?: string; lastName?: string; teamMemberId?: string }

const EMPTY_FORM = { documentType: "payslip_batch" as FinancialDocumentType, run: "", payslip: "", teamMember: "", documentLabel: "", reason: "" };

export default function FinancialReleasesPage() {
  const { hasPermission } = usePermissions();
  const canRequest = hasPermission("request_financial_document_release");

  const [statusFilter, setStatusFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<FinancialDocumentRelease[]>([]);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [runs, setRuns] = useState<ReleasableRun[]>([]);
  const [members, setMembers] = useState<MemberOption[]>([]);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [approving, setApproving] = useState<FinancialDocumentRelease | null>(null);
  const [rejecting, setRejecting] = useState<FinancialDocumentRelease | null>(null);
  const [sending, setSending] = useState<FinancialDocumentRelease | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const result = await financialDocumentReleaseAPI.getAll({
        page,
        limit: PAGE_SIZE,
        ...(statusFilter === "all" ? {} : { status: statusFilter }),
      });
      setRows(result.items);
      setPages(Math.max(1, result.pages));
      setTotal(result.total);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter]);

  useEffect(() => { setLoading(true); load(); }, [load]);
  useRealtimeRefetch(["financialDocumentRelease:created", "financialDocumentRelease:actioned", "financialDocumentRelease:sent"], load);

  const openCreate = async () => {
    setForm(EMPTY_FORM);
    setLookupError(null);
    setCreating(true);
    try {
      const [runList, memberRes] = await Promise.all([
        financialDocumentReleaseAPI.releasableRuns(),
        api.get("/team-members", { params: { limit: 500 } }).catch(() => ({ data: [] })),
      ]);
      setRuns(runList);
      const data = memberRes.data;
      setMembers(Array.isArray(data) ? data : (Array.isArray(data?.data) ? data.data : []));
    } catch (e) {
      setLookupError(errorMessage(e, "Could not load payroll runs"));
    }
  };

  const selectedRun = useMemo(() => runs.find((r) => r._id === form.run), [runs, form.run]);
  const isPayslipType = form.documentType === "payslip" || form.documentType === "payslip_batch";
  const reasonOk = form.reason.trim().length >= MIN_REASON;
  const formReady = reasonOk && (
    form.documentType === "payslip_batch" ? !!form.run
      : form.documentType === "payslip" ? !!form.payslip
        : !!form.teamMember
  );

  const submit = async () => {
    if (!formReady) return;
    setSubmitting(true);
    try {
      const slip = selectedRun?.payslips.find((p) => p._id === form.payslip);
      await financialDocumentReleaseAPI.create({
        documentType: form.documentType,
        reason: form.reason.trim(),
        ...(form.documentType === "payslip_batch" ? { payrollRun: form.run } : {}),
        ...(form.documentType === "payslip" ? { payslip: form.payslip, teamMember: slip?.teamMember } : {}),
        ...(!isPayslipType ? { teamMember: form.teamMember, documentLabel: form.documentLabel.trim() || undefined } : {}),
      });
      toast({ title: "Release requested", description: "It now goes to the manager stage." });
      setCreating(false);
      setPage(1);
      load();
    } catch (e) {
      toast({ title: "Could not request the release", description: errorMessage(e, ""), variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  const decide = async (release: FinancialDocumentRelease, decision: "approved" | "rejected", reason?: string) => {
    await financialDocumentReleaseAPI.action(release._id, { decision, reason });
    toast({ title: decision === "approved" ? "Stage approved" : "Release rejected" });
    load();
  };

  const send = async (release: FinancialDocumentRelease) => {
    await financialDocumentReleaseAPI.markSent(release._id);
    toast({ title: "Sent", description: "The team member(s) have been notified." });
    load();
  };

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title="Document releases"
          description="Payslips and financial documents reach team members once manager, admin and finance/HR have approved, in that order"
          icon={FileCheck}
          actions={canRequest ? <Button onClick={openCreate}><Plus className="h-4 w-4 mr-2" />Request release</Button> : undefined}
        />

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-4">
            <CardTitle className="text-base">Requests{total ? ` (${total})` : ""}</CardTitle>
            <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setPage(1); }}>
              <SelectTrigger className="w-48" aria-label="Filter by status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                {Object.entries(STATUS_LABEL).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
              </SelectContent>
            </Select>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="flex justify-center py-10"><Spinner /></div>
            ) : error ? (
              <ErrorState error={error} fallback="Could not load release requests" onRetry={load} />
            ) : rows.length === 0 ? (
              <p className="text-center text-muted-foreground py-10">No release requests</p>
            ) : (
              <ul className="space-y-3">
                {rows.map((release) => (
                  <li key={release._id} className="border border-border rounded-lg p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium">{subjectOf(release)}</p>
                        <p className="text-xs text-muted-foreground">
                          Requested by {release.requestedBy?.name ?? "someone"} on {formatDate(release.createdAt)}
                        </p>
                        <p className="text-sm text-muted-foreground mt-1">{release.reason}</p>
                      </div>
                      <StatusBadge status={release.status} label={STATUS_LABEL[release.status] ?? release.status} />
                    </div>

                    <ol className="flex flex-wrap gap-2" aria-label="Approval stages">
                      {release.approvalChain.map((step) => {
                        const due = release.dueStage === step.stage;
                        const approver = typeof step.approver === "object" ? step.approver?.name : undefined;
                        return (
                          <li
                            key={step.stage}
                            className={`rounded-md border px-3 py-1.5 text-xs ${due ? "border-primary bg-primary/10" : "border-border"}`}
                          >
                            <span className="font-medium">{STAGE_LABEL[step.stage]}</span>
                            <span className="text-muted-foreground"> · {due ? "due now" : step.status}</span>
                            {approver && <span className="text-muted-foreground"> · {approver}</span>}
                            {step.actedAt && <span className="text-muted-foreground"> · {formatDateTime(step.actedAt)}</span>}
                            {step.status === "rejected" && step.reason && <p className="text-destructive mt-1">{step.reason}</p>}
                          </li>
                        );
                      })}
                    </ol>

                    {(release.canAct || release.canSend) && (
                      <div className="flex flex-wrap gap-2">
                        {release.canAct && (
                          <>
                            <Button size="sm" onClick={() => setApproving(release)}>
                              Approve as {release.dueStage ? STAGE_LABEL[release.dueStage] : ""}
                            </Button>
                            <Button size="sm" variant="outline" onClick={() => setRejecting(release)}>Reject</Button>
                          </>
                        )}
                        {release.canSend && (
                          <Button size="sm" onClick={() => setSending(release)}><Send className="h-4 w-4 mr-1" />Send</Button>
                        )}
                      </div>
                    )}
                    {release.sentAt && <p className="text-xs text-muted-foreground">Sent {formatDateTime(release.sentAt)}</p>}
                  </li>
                ))}
              </ul>
            )}
            {pages > 1 && (
              <div className="flex items-center justify-between pt-4">
                <Button variant="outline" size="sm" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>Previous</Button>
                <span className="text-sm text-muted-foreground">Page {page} of {pages}</span>
                <Button variant="outline" size="sm" disabled={page >= pages || loading} onClick={() => setPage((p) => p + 1)}>Next</Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={creating} onOpenChange={(next) => !submitting && setCreating(next)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Request a release</DialogTitle>
            <DialogDescription>Payslips can be released once their payroll run is approved.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="release-what-to-release">What to release</Label>
              <Select value={form.documentType} onValueChange={(v) => setForm({ ...EMPTY_FORM, documentType: v as FinancialDocumentType, reason: form.reason })}>
                <SelectTrigger id="release-what-to-release"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(TYPE_LABEL) as FinancialDocumentType[]).map((t) => <SelectItem key={t} value={t}>{TYPE_LABEL[t]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            {isPayslipType && (
              <div>
                <Label htmlFor="release-payroll-run">Payroll run</Label>
                {lookupError ? (
                  <p className="text-sm text-destructive">{lookupError}</p>
                ) : (
                  <Select value={form.run} onValueChange={(v) => setForm((f) => ({ ...f, run: v, payslip: "" }))}>
                    <SelectTrigger id="release-payroll-run"><SelectValue placeholder={runs.length ? "Choose a run" : "No approved payroll runs"} /></SelectTrigger>
                    <SelectContent>
                      {runs.map((r) => <SelectItem key={r._id} value={r._id}>{runLabel(r)} — {r.memberCount} team member(s)</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
              </div>
            )}

            {form.documentType === "payslip" && selectedRun && (
              <div>
                <Label htmlFor="release-team-member">Team member</Label>
                <Select value={form.payslip} onValueChange={(v) => setForm((f) => ({ ...f, payslip: v }))}>
                  <SelectTrigger id="release-team-member"><SelectValue placeholder="Choose whose payslip" /></SelectTrigger>
                  <SelectContent>
                    {selectedRun.payslips.map((p) => (
                      <SelectItem key={p._id} value={p._id} disabled={["pending", "approved", "sent"].includes(p.releaseStatus)}>
                        {p.name}{p.teamMemberId ? ` (${p.teamMemberId})` : ""}{p.releaseStatus !== "unreleased" ? ` — ${p.releaseStatus}` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {!isPayslipType && (
              <>
                <div>
                  <Label htmlFor="release-team-member-2">Team member</Label>
                  <Select value={form.teamMember} onValueChange={(v) => setForm((f) => ({ ...f, teamMember: v }))}>
                    <SelectTrigger id="release-team-member-2"><SelectValue placeholder="Choose a team member" /></SelectTrigger>
                    <SelectContent>
                      {members.map((m) => (
                        <SelectItem key={m._id} value={m._id}>
                          {[m.firstName, m.lastName].filter(Boolean).join(" ")}{m.teamMemberId ? ` (${m.teamMemberId})` : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="release-label">Document name</Label>
                  <Input id="release-label" value={form.documentLabel} maxLength={200} onChange={(e) => setForm((f) => ({ ...f, documentLabel: e.target.value }))} />
                </div>
              </>
            )}

            <div>
              <Label htmlFor="release-reason">Reason</Label>
              <Textarea id="release-reason" rows={3} value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} />
              <p className={`text-xs mt-1 ${reasonOk ? "text-muted-foreground" : "text-destructive"}`}>
                {form.reason.trim().length}/{MIN_REASON} characters minimum
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreating(false)} disabled={submitting}>Cancel</Button>
            <SubmitButton type="button" pending={submitting} disabled={!formReady} onClick={submit}>Request release</SubmitButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!approving}
        onOpenChange={(next) => !next && setApproving(null)}
        title={`Approve the ${approving?.dueStage ? STAGE_LABEL[approving.dueStage] : ""} stage?`}
        description={approving ? subjectOf(approving) : undefined}
        confirmLabel="Approve"
        onConfirm={() => approving && decide(approving, "approved")}
      />
      <ReasonDialog
        open={!!rejecting}
        onOpenChange={(next) => !next && setRejecting(null)}
        destructive
        title="Reject this release"
        description={rejecting ? subjectOf(rejecting) : undefined}
        label="Why is it being rejected?"
        minLength={MIN_REASON}
        confirmLabel="Reject"
        onSubmit={(reason) => rejecting && decide(rejecting, "rejected", reason)}
      />
      <ConfirmDialog
        open={!!sending}
        onOpenChange={(next) => !next && setSending(null)}
        title="Send to the team member(s)?"
        description="Each team member is notified in Karyam and by email that their document is available."
        confirmLabel="Send"
        onConfirm={() => sending && send(sending)}
      />
    </PageShell>
  );
}
