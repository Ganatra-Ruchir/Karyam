"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ClipboardCheck, Loader2, Plus, UserPlus } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/use-toast";
import TeamMemberPicker from "@/components/hr/TeamMemberPicker";
import ConfirmActionDialog, { type ConfirmRequest } from "@/components/training/ConfirmActionDialog";
import { useAuth } from "@/contexts/AuthContext";
import { usePermissions } from "@/contexts/PermissionContext";
import { useRealtime } from "@/hooks/useRealtime";
import { describeRequestError } from "@/lib/api/requestError";
import { formatDate } from "@/lib/format";
import onboardingAPI, {
  ONBOARDING_OWNERS,
  type OnboardingItem,
  type OnboardingOwner,
  type OnboardingProgress,
  type OnboardingTemplateItem,
} from "@/lib/api/onboardingAPI";

const MIN_WAIVER_REASON = 5;

const emptyTemplateForm: { title: string; description: string; owner: OnboardingOwner; required: boolean; order: number } = {
  title: "", description: "", owner: "hr", required: true, order: 0,
};

const OWNER_LABEL: Record<string, string> = Object.fromEntries(ONBOARDING_OWNERS.map(o => [o.value, o.label]));

const day = (value?: string) => (value ? formatDate(value) : "");

const nameOf = (v?: { name?: string } | string) => (v && typeof v === "object" ? v.name : undefined);

export default function OnboardingPage() {
  const { user } = useAuth();
  const { hasPermission, loading: permissionsLoading } = usePermissions();
  const canManage = hasPermission("manage_onboarding");
  const canViewAll = hasPermission("view_onboarding");
  const isRoot = user?.role === "root";

  const [progress, setProgress] = useState<OnboardingProgress[]>([]);
  const [template, setTemplate] = useState<OnboardingTemplateItem[]>([]);
  const [mine, setMine] = useState<OnboardingProgress | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<OnboardingTemplateItem | null>(null);
  const [form, setForm] = useState(emptyTemplateForm);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [waiving, setWaiving] = useState<{ record: OnboardingProgress; index: number } | null>(null);
  const [waiverReason, setWaiverReason] = useState("");
  const [startOpen, setStartOpen] = useState(false);
  const [startFor, setStartFor] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);

  const fetchAll = useCallback(async () => {
    try {
      const [templateData, mineData] = await Promise.all([
        onboardingAPI.getTemplate(),
        // A 404 here means no team member record is linked — no checklist, not an error.
        onboardingAPI.getMyProgress().catch(() => null),
      ]);
      setTemplate(templateData);
      setMine(mineData);
      if (canViewAll) setProgress(await onboardingAPI.getAllProgress());
    } catch (error) {
      toast({ title: "Error", description: describeRequestError(error, "Failed to load onboarding"), variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }, [canViewAll]);

  useEffect(() => { void fetchAll(); }, [fetchAll]);

  // Events carry ids only; refetch over REST.
  useRealtime({
    events: {
      "onboarding:templateChanged": () => { void fetchAll(); },
      "onboarding:progressChanged": () => { void fetchAll(); },
    },
    pollingFn: fetchAll,
  });

  const isOwnRecord = (record: OnboardingProgress) => {
    if (mine && record._id === mine._id) return true;
    const member = typeof record.teamMember === "string" ? null : record.teamMember;
    return !!member?.userId && !!user?._id && String(member.userId) === String(user._id);
  };

  /** Mirrors the server: the joiner does their own items; HR does the rest, never on their own record. */
  const mayAct = (record: OnboardingProgress, item: OnboardingItem) =>
    isRoot || (isOwnRecord(record) ? item.owner === "team_member" : canManage);
  const mayWaive = (record: OnboardingProgress) => canManage && (isRoot || !isOwnRecord(record));

  const openCreate = () => { setEditing(null); setForm(emptyTemplateForm); setDialogOpen(true); };

  const openEdit = (item: OnboardingTemplateItem) => {
    setEditing(item);
    setForm({ title: item.title, description: item.description ?? "", owner: item.owner, required: item.required, order: item.order });
    setDialogOpen(true);
  };

  const saveTemplateItem = async () => {
    if (!form.title.trim()) {
      toast({ title: "A title is required", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const body = { ...form, title: form.title.trim(), description: form.description.trim() };
      if (editing) await onboardingAPI.updateTemplateItem(editing._id, body);
      else await onboardingAPI.createTemplateItem(body);
      toast({ title: editing ? "Checklist item updated" : "Checklist item added" });
      setDialogOpen(false);
      setEditing(null);
      await fetchAll();
    } catch (error) {
      toast({ title: "Error", description: describeRequestError(error, "Failed to save the checklist item"), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const requestRetire = (item: OnboardingTemplateItem) =>
    setConfirm({
      title: "Retire this checklist item?",
      description: `"${item.title}" will no longer reach new joiners. Joiners already using it keep theirs.`,
      confirmLabel: "Retire",
      destructive: true,
      action: async () => {
        try {
          await onboardingAPI.retireTemplateItem(item._id);
          toast({ title: "Retired", description: "It will not reach new joiners." });
          await fetchAll();
        } catch (error) {
          toast({ title: "Error", description: describeRequestError(error, "Failed to retire"), variant: "destructive" });
        }
      },
    });

  const setStatus = async (record: OnboardingProgress, index: number, status: "pending" | "done" | "skipped") => {
    const key = `${record._id}-${index}`;
    setBusyKey(key);
    try {
      await onboardingAPI.setItemStatus(record._id, index, status);
      await fetchAll();
    } catch (error) {
      toast({ title: "Could not update", description: describeRequestError(error, "Failed to update the item"), variant: "destructive" });
    } finally {
      setBusyKey(null);
    }
  };

  const submitWaiver = async () => {
    if (!waiving || waiverReason.trim().length < MIN_WAIVER_REASON) return;
    setBusyKey(`${waiving.record._id}-${waiving.index}`);
    try {
      await onboardingAPI.waiveItem(waiving.record._id, waiving.index, waiverReason.trim());
      toast({ title: "Item waived", description: "The reason is recorded on the checklist." });
      setWaiving(null);
      await fetchAll();
    } catch (error) {
      toast({ title: "Could not waive", description: describeRequestError(error, "The item was not waived"), variant: "destructive" });
    } finally {
      setBusyKey(null);
    }
  };

  const submitStart = async () => {
    if (!startFor) return;
    setSaving(true);
    try {
      await onboardingAPI.startFor(startFor);
      toast({ title: "Onboarding started" });
      setStartOpen(false);
      setStartFor(null);
      await fetchAll();
    } catch (error) {
      toast({ title: "Could not start onboarding", description: describeRequestError(error, "Nothing was started"), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const statusLine = (item: OnboardingItem) => {
    if (item.status === "done" && item.completedAt) {
      return `Done ${day(item.completedAt)}${nameOf(item.completedBy) ? ` by ${nameOf(item.completedBy)}` : ""}`;
    }
    if (item.status === "skipped") return `Not applicable${item.completedAt ? ` · ${day(item.completedAt)}` : ""}`;
    if (item.status === "waived") {
      return `Waived ${day(item.waivedAt)}${nameOf(item.waivedBy) ? ` by ${nameOf(item.waivedBy)}` : ""}${item.waiverReason ? `: ${item.waiverReason}` : ""}`;
    }
    return null;
  };

  const renderChecklist = (record: OnboardingProgress) => (
    <div className="space-y-2">
      {record.items.map((item, index) => {
        const key = `${record._id}-${index}`;
        const busy = busyKey === key;
        const actor = mayAct(record, item);
        const line = statusLine(item);
        // A legacy "not applicable" on a required item no longer settles it.
        const legacySkip = item.required && item.status === "skipped";
        return (
          <div key={key} className="flex flex-wrap items-start gap-3 rounded-lg border border-border p-3">
            <Checkbox
              className="mt-0.5"
              checked={item.status === "done"}
              disabled={!actor || busy || item.status === "waived"}
              aria-label={item.title}
              onCheckedChange={(checked) => setStatus(record, index, checked ? "done" : "pending")}
            />
            <div className="min-w-0 flex-1">
              <p className={`text-sm font-medium ${item.status === "skipped" || item.status === "waived" ? "text-muted-foreground line-through" : "text-foreground"}`}>
                {item.title}
                {item.required
                  ? <span className="ml-2 text-xs text-muted-foreground">(required)</span>
                  : <span className="ml-2 text-xs text-muted-foreground">(optional)</span>}
              </p>
              {item.description && <p className="text-xs text-muted-foreground">{item.description}</p>}
              {line && <p className="mt-0.5 text-xs text-muted-foreground">{line}</p>}
              {legacySkip && (
                <p className="mt-0.5 text-xs text-warning">Required items cannot be marked not applicable — complete it or have HR waive it.</p>
              )}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Badge variant="outline">{OWNER_LABEL[item.owner] ?? item.owner}</Badge>
              {busy && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
              {!item.required && actor && item.status !== "skipped" && (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setStatus(record, index, "skipped")}>
                  Not applicable
                </Button>
              )}
              {!item.required && actor && item.status === "skipped" && (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setStatus(record, index, "pending")}>
                  Reopen
                </Button>
              )}
              {item.required && mayWaive(record) && (item.status === "pending" || legacySkip) && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => { setWaiverReason(""); setWaiving({ record, index }); }}
                >
                  Waive
                </Button>
              )}
              {item.status === "waived" && mayWaive(record) && (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setStatus(record, index, "pending")}>
                  Reopen
                </Button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );

  const waivingItem = waiving ? waiving.record.items[waiving.index] : null;

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title="Onboarding"
          description="The checklist around every joiner, and where each has got to."
          icon={ClipboardCheck}
          actions={canManage ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => { setStartFor(null); setStartOpen(true); }}>
                <UserPlus className="mr-2 h-4 w-4" />
                Start onboarding
              </Button>
              <Button onClick={openCreate}>
                <Plus className="mr-2 h-4 w-4" />
                Checklist item
              </Button>
            </div>
          ) : undefined}
        />

        {loading || permissionsLoading ? (
          <Card><CardContent className="py-10 text-center text-muted-foreground">Loading…</CardContent></Card>
        ) : (
          <Tabs defaultValue={canViewAll ? "joiners" : "mine"}>
            <TabsList className="flex-wrap">
              {canViewAll && <TabsTrigger value="joiners">Joiners ({progress.length})</TabsTrigger>}
              <TabsTrigger value="mine">My checklist</TabsTrigger>
              <TabsTrigger value="template">Checklist ({template.length})</TabsTrigger>
            </TabsList>

            {canViewAll && (
              <TabsContent value="joiners" className="space-y-4">
                {progress.length === 0 ? (
                  <Card><CardContent className="py-10 text-center text-muted-foreground">
                    Nobody is onboarding right now. A checklist starts automatically when a team member is created.
                  </CardContent></Card>
                ) : progress.map((record) => {
                  const member = typeof record.teamMember === "string" ? null : record.teamMember;
                  return (
                    <Card key={record._id}>
                      <CardHeader className="pb-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <CardTitle className="text-base">
                            {member ? `${member.firstName ?? ""} ${member.lastName ?? ""}`.trim() || "Unnamed" : "Unknown"}
                            {member?.department && (
                              <span className="ml-2 text-sm font-normal text-muted-foreground">{member.department}</span>
                            )}
                          </CardTitle>
                          <div className="flex items-center gap-3">
                            {record.completedAt
                              ? <Badge className="bg-success-subtle text-success">Complete</Badge>
                              : <Badge variant="outline">{record.requiredSettled}/{record.requiredTotal} required</Badge>}
                            <Progress value={record.percentComplete ?? 0} className="h-2 w-28" />
                          </div>
                        </div>
                      </CardHeader>
                      <CardContent>{renderChecklist(record)}</CardContent>
                    </Card>
                  );
                })}
              </TabsContent>
            )}

            <TabsContent value="mine">
              {mine ? (
                <Card>
                  <CardHeader className="pb-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <CardTitle className="text-base">Your onboarding</CardTitle>
                      <div className="flex items-center gap-3">
                        {mine.completedAt && <Badge className="bg-success-subtle text-success">Complete</Badge>}
                        <Progress value={mine.percentComplete ?? 0} className="h-2 w-28" />
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <p className="text-xs text-muted-foreground">
                      Tick off your own items. HR, your manager and IT complete theirs; required items cannot be marked not applicable.
                    </p>
                    {renderChecklist(mine)}
                  </CardContent>
                </Card>
              ) : (
                <Card><CardContent className="py-10 text-center text-muted-foreground">
                  You have no onboarding checklist.
                </CardContent></Card>
              )}
            </TabsContent>

            <TabsContent value="template" className="space-y-2">
              {template.length === 0 ? (
                <Card><CardContent className="py-10 text-center text-muted-foreground">
                  No checklist items yet.{canManage && " Add one to start."}
                </CardContent></Card>
              ) : template.map((item) => (
                <Card key={item._id}>
                  <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground">
                        {item.title}
                        {!item.required && <span className="ml-2 text-xs text-muted-foreground">(optional)</span>}
                      </p>
                      {item.description && <p className="text-xs text-muted-foreground">{item.description}</p>}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Badge variant="outline">{OWNER_LABEL[item.owner] ?? item.owner}</Badge>
                      {canManage && (
                        <>
                          <Button size="sm" variant="outline" onClick={() => openEdit(item)}>Edit</Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-destructive hover:text-destructive"
                            onClick={() => requestRetire(item)}
                          >
                            Retire
                          </Button>
                        </>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </TabsContent>
          </Tabs>
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={(open) => { if (saving) return; setDialogOpen(open); if (!open) setEditing(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit checklist item" : "New checklist item"}</DialogTitle>
          </DialogHeader>
          <fieldset disabled={saving} className="space-y-4">
            <div>
              <Label htmlFor="title">Title <span className="text-destructive">*</span></Label>
              <Input id="title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </div>
            <div>
              <Label htmlFor="description">Description</Label>
              <Textarea id="description" rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="owner">Owner</Label>
                <Select value={form.owner} onValueChange={(value) => setForm({ ...form, owner: value as OnboardingOwner })}>
                  <SelectTrigger id="owner"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ONBOARDING_OWNERS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="order">Order</Label>
                <Input id="order" type="number" value={form.order} onChange={(e) => setForm({ ...form, order: Number(e.target.value) })} />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm text-foreground">
              <Checkbox checked={form.required} onCheckedChange={(checked) => setForm({ ...form, required: checked === true })} />
              Required — must be completed (or waived by HR) before the checklist is complete
            </label>
          </fieldset>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>Cancel</Button>
            <Button onClick={saveTemplateItem} disabled={saving}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {editing ? "Save" : "Add item"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!waiving} onOpenChange={(open) => { if (!open && !busyKey) setWaiving(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Waive required item</DialogTitle>
            <DialogDescription>
              {waivingItem?.title}. The checklist can complete without it; the reason is kept on the record.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="waiver-reason">Reason</Label>
            <Textarea
              id="waiver-reason"
              rows={3}
              maxLength={1000}
              value={waiverReason}
              disabled={!!busyKey}
              onChange={(e) => setWaiverReason(e.target.value)}
            />
            {waiverReason.trim().length > 0 && waiverReason.trim().length < MIN_WAIVER_REASON && (
              <p className="text-xs text-muted-foreground">At least {MIN_WAIVER_REASON} characters.</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setWaiving(null)} disabled={!!busyKey}>Cancel</Button>
            <Button onClick={submitWaiver} disabled={!!busyKey || waiverReason.trim().length < MIN_WAIVER_REASON}>
              {busyKey && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Waive item
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={startOpen} onOpenChange={(open) => !saving && setStartOpen(open)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Start onboarding</DialogTitle>
            <DialogDescription>Gives an active team member a copy of the current checklist. Starting it again changes nothing.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="start-member">Team member</Label>
            <TeamMemberPicker id="start-member" value={startFor} onChange={(id) => setStartFor(id)} disabled={saving} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setStartOpen(false)} disabled={saving}>Cancel</Button>
            <Button onClick={submitStart} disabled={saving || !startFor}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Start
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmActionDialog request={confirm} onClose={() => setConfirm(null)} />
    </PageShell>
  );
}
