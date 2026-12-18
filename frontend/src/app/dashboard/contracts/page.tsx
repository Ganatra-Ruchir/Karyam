"use client";

import React, { useCallback, useEffect, useState } from "react";
import { usePermissions } from "@/contexts/PermissionContext";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FileSignature, Loader2, Plus, RotateCcw, XCircle } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { ReasonActionDialog } from "@/components/shared/ActionDialogs";
import { describeRequestError } from "@/lib/api/requestError";
import { formatDate, formatINR } from "@/lib/format";
import {
  CONTRACT_STATUS_OPTIONS,
  CONTRACT_TYPE_OPTIONS,
  Contract,
  ContractFilters,
  ContractInput,
  ContractStatus,
  ContractTeamMemberOption,
  ContractType,
  contractsAPI,
} from "@/lib/api/contractsAPI";

const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground shadow-sm focus:outline-none focus:ring-1 focus:ring-ring";
const EXPIRY_WINDOW_DAYS = 30;

// Date-only values are stored as UTC midnight; show them in UTC to keep the calendar day.
const showDate = (value?: string) => formatDate(value, "medium", "UTC");
const typeLabel = (value: ContractType) => CONTRACT_TYPE_OPTIONS.find((o) => o.value === value)?.label ?? value;
const memberName = (c: Contract) =>
  c.teamMember ? `${c.teamMember.firstName} ${c.teamMember.lastName}`.trim() : "Unknown team member";

const statusVariant: Record<ContractStatus, "success" | "info" | "outline" | "destructive"> = {
  active: "success",
  renewed: "info",
  expired: "outline",
  terminated: "destructive",
};

type CreateForm = { teamMember: string; contractType: ContractType; startDate: string; endDate: string; salary: string; terms: string };
const emptyCreate = (): CreateForm => ({ teamMember: "", contractType: "contract", startDate: "", endDate: "", salary: "", terms: "" });

export default function ContractsPage() {
  const { toast } = useToast();
  const { hasPermission, loading: permissionsLoading } = usePermissions();
  const canView = hasPermission("view_salaries");
  const canManage = hasPermission("update_salary");

  const [contracts, setContracts] = useState<Contract[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<ContractStatus | "">("");
  const [expiringOnly, setExpiringOnly] = useState(false);

  const [members, setMembers] = useState<ContractTeamMemberOption[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState<CreateForm>(emptyCreate);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [renewing, setRenewing] = useState<Contract | null>(null);
  const [renewEnd, setRenewEnd] = useState("");
  const [renewChange, setRenewChange] = useState("");
  const [renewBusy, setRenewBusy] = useState(false);
  const [renewError, setRenewError] = useState<string | null>(null);

  const [terminating, setTerminating] = useState<Contract | null>(null);

  const fetchContracts = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const filters: ContractFilters = {};
    if (statusFilter) filters.status = statusFilter;
    if (expiringOnly) filters.expiringWithinDays = EXPIRY_WINDOW_DAYS;
    try {
      setContracts(await contractsAPI.getAll(filters));
    } catch (error) {
      setLoadError(describeRequestError(error, "Contracts could not be loaded"));
    } finally {
      setLoading(false);
    }
  }, [statusFilter, expiringOnly]);

  useEffect(() => {
    if (!permissionsLoading && canView) void fetchContracts();
  }, [fetchContracts, permissionsLoading, canView]);

  const openCreate = async () => {
    setCreateForm(emptyCreate());
    setCreateError(null);
    setCreateOpen(true);
    if (members.length === 0) {
      try {
        setMembers(await contractsAPI.teamMemberOptions());
      } catch (error) {
        setCreateError(describeRequestError(error, "Team members could not be loaded"));
      }
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    const salary = Number(createForm.salary);
    if (!createForm.teamMember) return setCreateError("Choose a team member.");
    if (!createForm.startDate) return setCreateError("Choose a start date.");
    if (createForm.endDate && createForm.endDate < createForm.startDate) return setCreateError("The end date cannot be before the start date.");
    if (createForm.salary === "" || !Number.isFinite(salary) || salary < 0) return setCreateError("Enter a monthly salary of 0 or more.");

    const body: ContractInput = {
      teamMember: createForm.teamMember,
      contractType: createForm.contractType,
      startDate: createForm.startDate,
      endDate: createForm.endDate || undefined,
      salary,
      terms: createForm.terms.trim() || undefined,
    };
    setCreating(true);
    setCreateError(null);
    try {
      await contractsAPI.create(body);
      toast({ title: "Contract created" });
      setCreateOpen(false);
      await fetchContracts();
    } catch (error) {
      setCreateError(describeRequestError(error, "The contract could not be created"));
    } finally {
      setCreating(false);
    }
  };

  const openRenew = (contract: Contract) => {
    setRenewing(contract);
    setRenewEnd("");
    setRenewChange("");
    setRenewError(null);
  };

  const handleRenew = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renewing || renewBusy) return;
    if (!renewEnd) return setRenewError("Choose the new end date.");
    const currentEnd = renewing.endDate?.split("T")[0];
    if (currentEnd && renewEnd <= currentEnd) return setRenewError("The new end date must be after the current end date.");
    const change = renewChange === "" ? 0 : Number(renewChange);
    if (!Number.isFinite(change)) return setRenewError("The salary change must be a number.");
    if (renewing.salary + change < 0) return setRenewError("The salary cannot go below zero.");

    setRenewBusy(true);
    setRenewError(null);
    try {
      await contractsAPI.renew(renewing._id, renewEnd, change || undefined);
      toast({ title: "Contract renewed", description: `${memberName(renewing)} now runs to ${showDate(renewEnd)}.` });
      setRenewing(null);
      await fetchContracts();
    } catch (error) {
      setRenewError(describeRequestError(error, "The contract could not be renewed"));
    } finally {
      setRenewBusy(false);
    }
  };

  const handleTerminate = async (reason: string) => {
    if (!terminating) return false;
    try {
      await contractsAPI.terminate(terminating._id, reason);
      toast({ title: "Contract terminated" });
      await fetchContracts();
      return true;
    } catch (error) {
      toast({ title: describeRequestError(error, "The contract could not be terminated"), variant: "destructive" });
      return false;
    }
  };

  if (!permissionsLoading && !canView) {
    return (
      <PageShell>
          <Card>
            <CardContent className="py-12 text-center">
              <FileSignature className="h-10 w-10 mx-auto mb-3 text-muted-foreground" aria-hidden="true" />
              <p className="text-muted-foreground">Contracts include salary, so viewing them needs the view salaries permission.</p>
            </CardContent>
          </Card>
      </PageShell>
    );
  }

  const changeNumber = renewChange === "" ? 0 : Number(renewChange);

  return (
    <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="Contracts"
            description="Employment terms for team members, with renewals and expiry tracking."
            icon={FileSignature}
            actions={canManage && (
              <Button size="sm" onClick={() => void openCreate()}>
                <Plus className="h-4 w-4 mr-1.5" /> New contract
              </Button>
            )}
          />

          <Card>
            <CardContent className="pt-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
                <div className="space-y-1.5">
                  <Label htmlFor="contract-status-filter" className="text-xs">Status</Label>
                  <select id="contract-status-filter" className={SELECT_CLASS} value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as ContractStatus | "")}>
                    <option value="">All statuses</option>
                    {CONTRACT_STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </div>
                <label htmlFor="contract-expiring" className="flex items-center gap-2 text-sm cursor-pointer h-9">
                  <input id="contract-expiring" type="checkbox" className="h-4 w-4" checked={expiringOnly}
                    onChange={(e) => setExpiringOnly(e.target.checked)} />
                  Ending within {EXPIRY_WINDOW_DAYS} days
                </label>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold">
                {loading ? "Contracts" : `${contracts.length} contract${contracts.length === 1 ? "" : "s"}`}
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
                  <Button variant="outline" size="sm" onClick={() => void fetchContracts()}>Try again</Button>
                </div>
              ) : contracts.length === 0 ? (
                <p className="py-16 text-center text-sm text-muted-foreground">No contracts found</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border text-xs text-muted-foreground">
                        <th className="px-4 py-3 text-left font-medium">Team member</th>
                        <th className="px-4 py-3 text-left font-medium">Type</th>
                        <th className="px-4 py-3 text-left font-medium">Term</th>
                        <th className="px-4 py-3 text-left font-medium">Status</th>
                        <th className="px-4 py-3 text-right font-medium">Monthly salary</th>
                        {canManage && <th className="px-4 py-3 text-right font-medium">Actions</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {contracts.map((contract) => {
                        const live = contract.status === "active" || contract.status === "renewed";
                        return (
                          <tr key={contract._id} className="border-b border-border last:border-0 hover:bg-muted/30 align-top">
                            <td className="px-4 py-3">
                              <div className="font-medium">{memberName(contract)}</div>
                              <div className="text-xs text-muted-foreground">{contract.teamMember?.teamMemberId}</div>
                            </td>
                            <td className="px-4 py-3">{typeLabel(contract.contractType)}</td>
                            <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">
                              {showDate(contract.startDate)} to {contract.endDate ? showDate(contract.endDate) : "open-ended"}
                              {contract.renewalHistory?.length > 0 && (
                                <div>Renewed {contract.renewalHistory.length} time{contract.renewalHistory.length === 1 ? "" : "s"}</div>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap gap-1">
                                <Badge variant={statusVariant[contract.status]} size="sm" className="capitalize">{contract.status}</Badge>
                                {live && contract.renewalDue && <Badge variant="warning" size="sm">Renewal due</Badge>}
                              </div>
                              {contract.status === "terminated" && contract.terminationReason && (
                                <p className="text-xs text-muted-foreground mt-1 max-w-xs">{contract.terminationReason}</p>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right font-medium">{formatINR(contract.salary, { decimals: 2 })}</td>
                            {canManage && (
                              <td className="px-4 py-3">
                                <div className="flex justify-end gap-1">
                                  {contract.status !== "terminated" && (
                                    <Button size="sm" variant="outline" onClick={() => openRenew(contract)}
                                      aria-label={`Renew contract for ${memberName(contract)}`}>
                                      <RotateCcw className="h-3.5 w-3.5 mr-1" /> Renew
                                    </Button>
                                  )}
                                  {live && (
                                    <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive"
                                      onClick={() => setTerminating(contract)}
                                      aria-label={`Terminate contract for ${memberName(contract)}`}>
                                      <XCircle className="h-3.5 w-3.5 mr-1" /> Terminate
                                    </Button>
                                  )}
                                </div>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <Dialog open={createOpen} onOpenChange={(open) => !creating && setCreateOpen(open)}>
          <DialogContent className="max-w-lg">
            <DialogHeader><DialogTitle>New contract</DialogTitle></DialogHeader>
            <form onSubmit={handleCreate} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="contract-member">Team member *</Label>
                <select id="contract-member" className={SELECT_CLASS} value={createForm.teamMember}
                  onChange={(e) => setCreateForm({ ...createForm, teamMember: e.target.value })}>
                  <option value="">Choose a team member</option>
                  {members.map((m) => (
                    <option key={m._id} value={m._id}>{m.name}{m.teamMemberId ? ` (${m.teamMemberId})` : ""}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="contract-type">Contract type *</Label>
                <select id="contract-type" className={SELECT_CLASS} value={createForm.contractType}
                  onChange={(e) => setCreateForm({ ...createForm, contractType: e.target.value as ContractType })}>
                  {CONTRACT_TYPE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="contract-start">Start date *</Label>
                  <Input id="contract-start" type="date" value={createForm.startDate}
                    onChange={(e) => setCreateForm({ ...createForm, startDate: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="contract-end">End date</Label>
                  <Input id="contract-end" type="date" value={createForm.endDate}
                    onChange={(e) => setCreateForm({ ...createForm, endDate: e.target.value })} />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="contract-salary">Monthly salary (INR) *</Label>
                <Input id="contract-salary" type="number" min={0} step="0.01" value={createForm.salary}
                  onChange={(e) => setCreateForm({ ...createForm, salary: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="contract-terms">Terms</Label>
                <Textarea id="contract-terms" rows={3} maxLength={5000} value={createForm.terms}
                  onChange={(e) => setCreateForm({ ...createForm, terms: e.target.value })} />
              </div>
              {createError && <p className="text-sm text-error" role="alert">{createError}</p>}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setCreateOpen(false)} disabled={creating}>Cancel</Button>
                <Button type="submit" disabled={creating}>
                  {creating && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                  Create contract
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>

        <Dialog open={!!renewing} onOpenChange={(open) => !open && !renewBusy && setRenewing(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader><DialogTitle>Renew contract</DialogTitle></DialogHeader>
            {renewing && (
              <form onSubmit={handleRenew} className="space-y-4">
                <p className="text-sm text-muted-foreground">
                  {memberName(renewing)} · currently ends {renewing.endDate ? showDate(renewing.endDate) : "open-ended"} ·{" "}
                  {formatINR(renewing.salary, { decimals: 2 })} a month
                </p>
                <div className="space-y-1.5">
                  <Label htmlFor="renew-end">New end date *</Label>
                  <Input id="renew-end" type="date" value={renewEnd} onChange={(e) => setRenewEnd(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="renew-change">Monthly salary change (INR)</Label>
                  <Input id="renew-change" type="number" step="0.01" value={renewChange} placeholder="0"
                    onChange={(e) => setRenewChange(e.target.value)} />
                  {Number.isFinite(changeNumber) && changeNumber !== 0 && (
                    <p className="text-xs text-muted-foreground">New salary: {formatINR(renewing.salary + changeNumber, { decimals: 2 })}</p>
                  )}
                </div>
                {renewError && <p className="text-sm text-error" role="alert">{renewError}</p>}
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="outline" onClick={() => setRenewing(null)} disabled={renewBusy}>Cancel</Button>
                  <Button type="submit" disabled={renewBusy}>
                    {renewBusy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                    Renew
                  </Button>
                </div>
              </form>
            )}
          </DialogContent>
        </Dialog>

        <ReasonActionDialog
          open={!!terminating}
          onOpenChange={(open) => !open && setTerminating(null)}
          title={`Terminate the contract for ${terminating ? memberName(terminating) : ""}?`}
          description="The contract stops being live. The reason is kept on the record."
          reasonLabel="Reason for termination"
          confirmLabel="Terminate"
          destructive
          onConfirm={handleTerminate}
        />
    </PageShell>
  );
}
