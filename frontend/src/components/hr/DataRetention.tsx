"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Check, ChevronLeft, ChevronRight, Download, Loader2, Pencil, PlayCircle, Plus, Shield, UserX, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { ConfirmDialog, ReasonDialog } from "@/components/ui/confirm-dialog";
import { SubmitButton } from "@/components/ui/submit-button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ErrorState } from "@/components/ui/error-state";
import { toast } from "@/components/ui/use-toast";
import { TeamMemberPicker } from "@/components/hr/TeamMemberPicker";
import MyDataPrivacy from "@/components/hr/MyDataPrivacy";
import { usePermissions } from "@/contexts/PermissionContext";
import { useAuth } from "@/contexts/AuthContext";
import { useRealtimeRefetch } from "@/hooks/useRealtimeRefetch";
import { describeRequestError } from "@/lib/api/requestError";
import { usePaginatedList } from "@/lib/api/pagination";
import { formatDate, formatNumberIN } from "@/lib/format";
import hrComplianceAPI, {
  type DueForAnonymisation,
  type RetentionAction,
  type RetentionPolicy,
  type RetentionRequest,
  type RetentionRequestType,
} from "@/lib/api/hrComplianceAPI";

const ALL = "all";

const DATA_TYPE_LABELS: Record<string, string> = {
  personal: "Personal details",
  documents: "Stored documents",
  financial: "Pay and financial records",
  attendance: "Attendance and leave",
  performance: "Performance records",
};

const ACTION_LABELS: Record<RetentionAction, string> = {
  anonymise: "Anonymise",
  delete: "Delete files",
  review: "Keep (review only)",
};

const formatPeriod = (days: number) => {
  if (days === 0) return "Immediately after separation";
  if (days % 365 === 0) return `${days / 365} year${days === 365 ? "" : "s"}`;
  return `${formatNumberIN(days)} days`;
};

const memberName = (r: RetentionRequest) =>
  r.teamMember ? `${r.teamMember.firstName ?? ""} ${r.teamMember.lastName ?? ""}`.trim() || "Team member" : "Team member";

const toastError = (title: string, err: unknown, fallback: string) =>
  toast({ title, description: describeRequestError(err, fallback), variant: "destructive" });

// ── Policies ────────────────────────────────────────────────────────────────

function PolicyEditor({
  policy, onClose, onSaved,
}: { policy: RetentionPolicy | null; onClose: () => void; onSaved: (rows: RetentionPolicy[]) => void }) {
  const [days, setDays] = useState("");
  const [action, setAction] = useState<RetentionAction>("review");
  const [legalBasis, setLegalBasis] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!policy) return;
    setDays(String(policy.retentionPeriodDays));
    setAction(policy.action);
    setLegalBasis(policy.legalBasis ?? "");
    setDescription(policy.description ?? "");
  }, [policy]);

  const dayCount = Number(days);
  const daysValid = days.trim() !== "" && Number.isInteger(dayCount) && dayCount >= 0 && dayCount <= 36500;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!policy || !daysValid) return;
    setSaving(true);
    try {
      const rows = await hrComplianceAPI.updatePolicy(policy.dataType, {
        retentionPeriodDays: dayCount,
        action,
        legalBasis: legalBasis.trim() || undefined,
        description: description.trim() || undefined,
      });
      toast({ title: "Retention policy saved", description: DATA_TYPE_LABELS[policy.dataType] });
      onSaved(rows);
      onClose();
    } catch (err) {
      toastError("Could not save the policy", err, "The policy was not saved.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!policy} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-lg">
        <form onSubmit={save} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{policy ? DATA_TYPE_LABELS[policy.dataType] : "Retention policy"}</DialogTitle>
            <DialogDescription>How long this data is kept after a team member leaves, and what happens then.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="retention-days">Keep for (days after separation)</Label>
            <Input
              id="retention-days"
              type="number"
              min={0}
              max={36500}
              step={1}
              value={days}
              onChange={(e) => setDays(e.target.value)}
              aria-invalid={!daysValid}
            />
            <p className="text-xs text-muted-foreground">
              {daysValid ? formatPeriod(dayCount) : "Enter a whole number of days between 0 and 36500."}
            </p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="retention-action">Then</Label>
            <Select value={action} onValueChange={(v) => setAction(v as RetentionAction)}>
              <SelectTrigger id="retention-action"><SelectValue /></SelectTrigger>
              <SelectContent>
                {(policy?.allowedActions ?? []).map((a) => (
                  <SelectItem key={a} value={a}>{ACTION_LABELS[a]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {policy && policy.allowedActions.length === 1 && (
              <p className="text-xs text-muted-foreground">Statutory records are kept; they are never erased automatically.</p>
            )}
          </div>
          <div className="space-y-1">
            <Label htmlFor="retention-basis">Legal basis</Label>
            <Textarea id="retention-basis" rows={2} maxLength={500} value={legalBasis} onChange={(e) => setLegalBasis(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="retention-description">What this covers</Label>
            <Textarea id="retention-description" rows={2} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
            <SubmitButton pending={saving} pendingText="Saving…" disabled={!daysValid}>Save policy</SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PoliciesCard({ canManage }: { canManage: boolean }) {
  const [policies, setPolicies] = useState<RetentionPolicy[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [editing, setEditing] = useState<RetentionPolicy | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setPolicies(await hrComplianceAPI.getPolicies());
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Shield className="h-5 w-5" />Retention policies</CardTitle>
        <CardDescription>
          Periods count from a team member&apos;s last working day. Only separated team members are ever anonymised.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : error ? (
          <ErrorState compact error={error} fallback="Could not load retention policies." onRetry={load} />
        ) : (
          <div className="overflow-x-auto rounded-md border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Data</TableHead>
                  <TableHead>Kept for</TableHead>
                  <TableHead>Then</TableHead>
                  <TableHead>Legal basis</TableHead>
                  {canManage && <TableHead className="w-12"><span className="sr-only">Edit</span></TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {policies.map((p) => (
                  <TableRow key={p.dataType}>
                    <TableCell>
                      <p className="text-sm font-medium text-foreground">{DATA_TYPE_LABELS[p.dataType] ?? p.dataType}</p>
                      <p className="text-xs text-muted-foreground">{p.description}</p>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm">
                      {formatPeriod(p.retentionPeriodDays)}
                      {p.isDefault && <Badge variant="outline" className="ml-2 text-xs">Default</Badge>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm">{ACTION_LABELS[p.action]}</TableCell>
                    <TableCell className="max-w-xs text-xs text-muted-foreground">{p.legalBasis}</TableCell>
                    {canManage && (
                      <TableCell>
                        <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(p)} aria-label={`Edit ${DATA_TYPE_LABELS[p.dataType]}`}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {canManage && <PolicyEditor policy={editing} onClose={() => setEditing(null)} onSaved={setPolicies} />}
      </CardContent>
    </Card>
  );
}

// ── Request queue ───────────────────────────────────────────────────────────

function NewRequestDialog({
  open, onOpenChange, initialMemberId, initialType, onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialMemberId?: string;
  initialType?: RetentionRequestType;
  onCreated: () => void;
}) {
  const [type, setType] = useState<RetentionRequestType>("export");
  const [memberId, setMemberId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setType(initialType ?? "export");
    setMemberId(initialMemberId ?? null);
    setReason(initialType === "anonymise" ? "Retention period after separation has ended" : "");
  }, [open, initialMemberId, initialType]);

  const valid = !!memberId && reason.trim().length >= 5;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || !memberId) return;
    setSaving(true);
    try {
      await hrComplianceAPI.createRequest({ type, reason: reason.trim(), teamMemberId: memberId });
      toast({ title: "Request raised", description: "Another HR approver must decide it." });
      onOpenChange(false);
      onCreated();
    } catch (err) {
      toastError("Could not raise the request", err, "The request was not created.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>New data request</DialogTitle>
            <DialogDescription>
              The request must be approved by someone other than you before it is carried out.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="request-type">Type</Label>
            <Select value={type} onValueChange={(v) => setType(v as RetentionRequestType)}>
              <SelectTrigger id="request-type"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="export">Export their data</SelectItem>
                <SelectItem value="anonymise">Anonymise (separated team members only)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="request-member">Team member</Label>
            <TeamMemberPicker
              id="request-member"
              value={memberId}
              onChange={(id) => setMemberId(id)}
              includeInactive
              placeholder="Choose a team member"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="request-reason">Reason</Label>
            <Textarea id="request-reason" rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
            {reason.trim().length > 0 && reason.trim().length < 5 && (
              <p className="text-xs text-destructive">At least 5 characters.</p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
            <SubmitButton pending={saving} pendingText="Raising…" disabled={!valid}>Raise request</SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RequestsCard() {
  const { user } = useAuth();
  const [status, setStatus] = useState(ALL);
  const [type, setType] = useState(ALL);
  const [newOpen, setNewOpen] = useState(false);
  const [approving, setApproving] = useState<RetentionRequest | null>(null);
  const [rejecting, setRejecting] = useState<RetentionRequest | null>(null);
  const [processOpen, setProcessOpen] = useState(false);
  const [due, setDue] = useState<DueForAnonymisation[]>([]);
  const [dueLoading, setDueLoading] = useState(true);
  const [dueError, setDueError] = useState<unknown>(null);
  const [anonymiseFor, setAnonymiseFor] = useState<string | undefined>(undefined);

  const list = usePaginatedList<RetentionRequest, { status?: string; type?: string }>(
    (params, signal) => hrComplianceAPI.listRequests(params, signal),
    { params: { status: status === ALL ? undefined : status, type: type === ALL ? undefined : type }, pageSize: 20 },
  );

  const loadDue = useCallback(async () => {
    setDueError(null);
    try {
      setDue(await hrComplianceAPI.getDueForAnonymisation());
    } catch (err) {
      setDueError(err);
    } finally {
      setDueLoading(false);
    }
  }, []);
  useEffect(() => { void loadDue(); }, [loadDue]);

  const refresh = useCallback(() => {
    void list.refetch();
    void loadDue();
  }, [list, loadDue]);
  useRealtimeRefetch("retention:requestChanged", refresh);

  const userId = user?._id ?? "";

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle>Data requests</CardTitle>
            <CardDescription>
              Export and erasure requests. Approved anonymisations are carried out nightly, or now with Process now.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setProcessOpen(true)}>
              <PlayCircle className="mr-2 h-4 w-4" />
              Process now
            </Button>
            <Button type="button" onClick={() => { setAnonymiseFor(undefined); setNewOpen(true); }}>
              <Plus className="mr-2 h-4 w-4" />
              New request
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-3">
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="w-44" aria-label="Filter by status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All statuses</SelectItem>
                {["requested", "approved", "processing", "processed", "rejected", "failed"].map((s) => (
                  <SelectItem key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger className="w-44" aria-label="Filter by type"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All types</SelectItem>
                <SelectItem value="export">Export</SelectItem>
                <SelectItem value="anonymise">Anonymise</SelectItem>
              </SelectContent>
            </Select>
            <p className="ml-auto self-center text-sm text-muted-foreground">
              {formatNumberIN(list.total)} request{list.total === 1 ? "" : "s"}
            </p>
          </div>

          {list.error ? (
            <ErrorState error={list.error} fallback="Could not load data requests." onRetry={list.refetch} />
          ) : (
            <div className="overflow-x-auto rounded-md border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Team member</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Reason</TableHead>
                    <TableHead>Raised</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {list.loading && list.items.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="py-8 text-center">
                        <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
                      </TableCell>
                    </TableRow>
                  ) : list.items.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">No data requests.</TableCell>
                    </TableRow>
                  ) : list.items.map((r) => {
                    const raisedByMe = String(r.requestedBy?._id ?? "") === userId;
                    return (
                      <TableRow key={r._id}>
                        <TableCell className="text-sm">
                          <p className="font-medium text-foreground">{memberName(r)}</p>
                          <p className="text-xs text-muted-foreground">{r.teamMember?.teamMemberId}</p>
                        </TableCell>
                        <TableCell className="text-sm">{r.type === "export" ? "Export" : "Anonymise"}</TableCell>
                        <TableCell className="max-w-xs text-xs text-muted-foreground">
                          {r.reason}
                          {r.status === "rejected" && r.rejectionReason && <p className="mt-1">Rejected: {r.rejectionReason}</p>}
                          {r.status === "failed" && r.failureReason && <p className="mt-1">{r.failureReason}</p>}
                          {r.status === "processed" && r.result && (
                            <p className="mt-1">
                              {r.result.fieldsCleared.length} field(s) cleared, {r.result.documentsDeleted} document(s) removed
                            </p>
                          )}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                          {formatDate(r.createdAt)}
                          <br />
                          by {r.requestedBy?.name ?? "Unknown"}
                        </TableCell>
                        <TableCell><StatusBadge status={r.status} /></TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            {r.status === "requested" && !raisedByMe && (
                              <>
                                <Button type="button" size="sm" variant="outline" onClick={() => setApproving(r)}>
                                  <Check className="mr-1 h-4 w-4" />Approve
                                </Button>
                                <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => setRejecting(r)}>
                                  <X className="mr-1 h-4 w-4" />Reject
                                </Button>
                              </>
                            )}
                            {r.status === "requested" && raisedByMe && (
                              <span className="text-xs text-muted-foreground">Awaiting another approver</span>
                            )}
                            {r.type === "export" && raisedByMe && ["approved", "processed"].includes(r.status) && (
                              <SubmitButton
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => hrComplianceAPI.downloadExport(r._id).catch((err) =>
                                  toastError("Download failed", err, "The export could not be downloaded."))}
                              >
                                <Download className="mr-1 h-4 w-4" />Download
                              </SubmitButton>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}

          {list.pages > 1 && (
            <div className="flex items-center justify-end gap-2">
              <span className="text-sm text-muted-foreground">Page {list.page} of {list.pages}</span>
              <Button type="button" variant="outline" size="sm" onClick={list.prevPage} disabled={!list.hasPrev || list.loading} aria-label="Previous page">
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={list.nextPage} disabled={!list.hasNext || list.loading} aria-label="Next page">
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><UserX className="h-5 w-5" />Due for anonymisation</CardTitle>
          <CardDescription>Separated team members whose personal-data retention period has ended.</CardDescription>
        </CardHeader>
        <CardContent>
          {dueLoading ? (
            <div className="flex justify-center py-4"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
          ) : dueError ? (
            <ErrorState compact error={dueError} fallback="Could not load the list." onRetry={loadDue} />
          ) : due.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nobody is due for anonymisation.</p>
          ) : (
            <ul className="divide-y divide-border rounded-md border border-border">
              {due.map((m) => (
                <li key={m._id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                  <div>
                    <p className="text-sm font-medium text-foreground">{m.name}{m.teamMemberId ? ` (${m.teamMemberId})` : ""}</p>
                    <p className="text-xs text-muted-foreground">
                      Left {formatDate(m.separatedOn)} · eligible since {formatDate(m.eligibleFrom)}
                    </p>
                  </div>
                  <Button type="button" size="sm" variant="outline" onClick={() => { setAnonymiseFor(m._id); setNewOpen(true); }}>
                    Raise anonymisation request
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <NewRequestDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        initialMemberId={anonymiseFor}
        initialType={anonymiseFor ? "anonymise" : undefined}
        onCreated={refresh}
      />

      <ConfirmDialog
        open={!!approving}
        onOpenChange={(open) => { if (!open) setApproving(null); }}
        title={approving?.type === "anonymise" ? "Approve anonymisation?" : "Approve data export?"}
        description={approving?.type === "anonymise"
          ? `${approving ? memberName(approving) : ""}'s personal details will be erased at the next retention run. Statutory pay, PF and attendance records are kept. This cannot be undone.`
          : "The person who raised it can download the export for the next 7 days."}
        confirmLabel="Approve"
        destructive={approving?.type === "anonymise"}
        onConfirm={async () => {
          if (!approving) return;
          await hrComplianceAPI.approveRequest(approving._id);
          toast({ title: "Request approved" });
          refresh();
        }}
      />

      <ReasonDialog
        open={!!rejecting}
        onOpenChange={(open) => { if (!open) setRejecting(null); }}
        title="Reject data request"
        description="The person who raised it is told the reason."
        label="Why is it being rejected?"
        minLength={5}
        destructive
        confirmLabel="Reject"
        onSubmit={async (reason) => {
          if (!rejecting) return;
          await hrComplianceAPI.rejectRequest(rejecting._id, reason);
          toast({ title: "Request rejected" });
          refresh();
        }}
      />

      <ConfirmDialog
        open={processOpen}
        onOpenChange={setProcessOpen}
        title="Process approved anonymisations now?"
        description="Every approved anonymisation request is carried out now instead of at tonight's run. This cannot be undone."
        confirmLabel="Process now"
        destructive
        onConfirm={async () => {
          const result = await hrComplianceAPI.processNow();
          toast({
            title: "Retention run finished",
            description: `${result.processed} request${result.processed === 1 ? "" : "s"} processed.`,
          });
          refresh();
        }}
      />
    </>
  );
}

/**
 * Data retention: the organisation's retention policies and the export /
 * erasure request queue (manage_data_retention), policies read-only for
 * view_compliance, and everyone's own data rights.
 */
export default function DataRetention({ showMyData = true }: { showMyData?: boolean } = {}) {
  const { hasPermission } = usePermissions();
  const canManage = hasPermission("manage_data_retention");
  const canViewPolicies = canManage || hasPermission("view_compliance");

  return (
    <div className="space-y-6">
      {canViewPolicies && <PoliciesCard canManage={canManage} />}
      {canManage && <RequestsCard />}
      {showMyData && <MyDataPrivacy />}
    </div>
  );
}
