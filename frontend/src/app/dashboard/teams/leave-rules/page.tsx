"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarOff, Pencil, Plus } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "@/components/ui/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { describeRequestError } from "@/lib/api/requestError";
import leaveRulesAPI, {
  BlackoutApprovalLevel,
  BlackoutDate,
  BlackoutInput,
  PolicyLeaveType,
  SANDWICH_RULE_TYPES,
  SandwichRule,
  SandwichRuleInput,
  SandwichRuleType,
} from "@/lib/api/leaveRulesAPI";
import { formatDayOnly } from "@/lib/utils/dayKey";

const APPROVAL_LEVELS: Array<{ value: BlackoutApprovalLevel; label: string }> = [
  { value: "manager", label: "The team member's manager" },
  { value: "hr", label: "HR (organisation-wide approver)" },
  { value: "ceo", label: "Director" },
];

const ruleLabel = (type: SandwichRuleType) => SANDWICH_RULE_TYPES.find(t => t.value === type)?.label ?? type;
const splitList = (value: string) => value.split(",").map(s => s.trim()).filter(Boolean);
const dayOnly = (value: string) => value.slice(0, 10);

const EMPTY_BLACKOUT: BlackoutInput = {
  name: "",
  startDate: "",
  endDate: "",
  departments: [],
  reason: "",
  allowExceptions: false,
  exceptionApprovalLevel: "hr",
  isActive: true,
};

const EMPTY_RULE: SandwichRuleInput = {
  name: "",
  department: "",
  leaveTypes: [],
  ruleType: "both",
  isDefault: false,
  isActive: true,
  priority: 0,
};

export default function LeaveRulesPage() {
  const { hasPermission } = useAuth();
  const canManage = hasPermission("update_leave_policy");

  const [blackouts, setBlackouts] = useState<BlackoutDate[]>([]);
  const [rules, setRules] = useState<SandwichRule[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<PolicyLeaveType[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [blackoutForm, setBlackoutForm] = useState<{ id?: string; data: BlackoutInput; departments: string } | null>(null);
  const [ruleForm, setRuleForm] = useState<{ id?: string; data: SandwichRuleInput } | null>(null);
  const [saving, setSaving] = useState(false);
  const [deactivating, setDeactivating] = useState<BlackoutDate | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [b, r, t] = await Promise.all([
        leaveRulesAPI.getBlackouts(),
        leaveRulesAPI.getSandwichRules(),
        leaveRulesAPI.getLeaveTypes(),
      ]);
      setBlackouts(b);
      setRules(r);
      setLeaveTypes(t);
    } catch (error) {
      setLoadError(describeRequestError(error, "Could not load leave rules"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const saveBlackout = async () => {
    if (!blackoutForm) return;
    const { id, data, departments } = blackoutForm;
    if (!data.name.trim() || !data.reason.trim()) {
      toast({ title: "Name and reason are required", variant: "destructive" });
      return;
    }
    if (!data.startDate || !data.endDate || data.endDate < data.startDate) {
      toast({ title: "Check the dates", description: "The period needs a start and an end on or after it.", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const payload = { ...data, name: data.name.trim(), reason: data.reason.trim(), departments: splitList(departments) };
      if (id) await leaveRulesAPI.updateBlackout(id, payload);
      else await leaveRulesAPI.createBlackout(payload);
      toast({ title: id ? "Blackout period updated" : "Blackout period added" });
      setBlackoutForm(null);
      load();
    } catch (error) {
      toast({ title: "Not saved", description: describeRequestError(error, "Could not save the blackout period"), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const confirmDeactivate = async () => {
    if (!deactivating) return;
    setSaving(true);
    try {
      await leaveRulesAPI.deactivateBlackout(deactivating._id);
      toast({ title: "Blackout period deactivated" });
      load();
    } catch (error) {
      toast({ title: "Not deactivated", description: describeRequestError(error, "Could not deactivate the blackout period"), variant: "destructive" });
    } finally {
      setSaving(false);
      setDeactivating(null);
    }
  };

  const saveRule = async () => {
    if (!ruleForm) return;
    const { id, data } = ruleForm;
    if (!data.name.trim()) {
      toast({ title: "A name is required", variant: "destructive" });
      return;
    }
    if (data.leaveTypes.length === 0) {
      toast({ title: "Choose at least one leave type", variant: "destructive" });
      return;
    }
    if (!Number.isInteger(Number(data.priority))) {
      toast({ title: "Priority must be a whole number", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const payload: SandwichRuleInput = { ...data, name: data.name.trim(), department: data.department?.trim() || undefined, priority: Number(data.priority) };
      if (id) await leaveRulesAPI.updateSandwichRule(id, payload);
      else await leaveRulesAPI.createSandwichRule(payload);
      toast({ title: id ? "Sandwich rule updated" : "Sandwich rule added" });
      setRuleForm(null);
      load();
    } catch (error) {
      toast({ title: "Not saved", description: describeRequestError(error, "Could not save the sandwich rule"), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const toggleRuleActive = async (rule: SandwichRule) => {
    try {
      await leaveRulesAPI.updateSandwichRule(rule._id, { isActive: !rule.isActive });
      load();
    } catch (error) {
      toast({ title: "Not changed", description: describeRequestError(error, "Could not change the rule"), variant: "destructive" });
    }
  };

  if (!canManage) {
    return (
      <PageShell>
        <Card>
          <CardHeader>
            <CardTitle>Leave rules</CardTitle>
            <CardDescription>You need permission to change leave policies to manage blackout periods and sandwich rules.</CardDescription>
          </CardHeader>
        </Card>
      </PageShell>
    );
  }

  return (
    <>
      <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="Leave Rules"
            description="Blackout periods when leave cannot be taken, and how weekly offs and holidays between leave days are charged."
            icon={CalendarOff}
          />

          {loadError && (
            <div className="flex items-center justify-between gap-4 rounded-md border border-border p-4">
              <p className="text-sm text-destructive">{loadError}</p>
              <Button variant="outline" size="sm" onClick={load}>Retry</Button>
            </div>
          )}

          <Tabs defaultValue="blackouts">
            <TabsList>
              <TabsTrigger value="blackouts">Blackout periods</TabsTrigger>
              <TabsTrigger value="sandwich">Sandwich rules</TabsTrigger>
            </TabsList>

            <TabsContent value="blackouts">
              <Card>
                <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
                  <div>
                    <CardTitle>Blackout periods</CardTitle>
                    <CardDescription>
                      Leave overlapping an active period is refused, unless the period allows exceptions — then it goes to the approver chosen below.
                      Emergency (SOS) leave is never blocked.
                    </CardDescription>
                  </div>
                  <Button onClick={() => setBlackoutForm({ data: { ...EMPTY_BLACKOUT }, departments: "" })}>
                    <Plus className="mr-2 h-4 w-4" /> Add period
                  </Button>
                </CardHeader>
                <CardContent>
                  {loading ? (
                    <p className="text-sm text-muted-foreground">Loading…</p>
                  ) : blackouts.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No blackout periods yet.</p>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Name</TableHead>
                          <TableHead>Dates</TableHead>
                          <TableHead>Departments</TableHead>
                          <TableHead>Exceptions</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="text-right">Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {blackouts.map(b => (
                          <TableRow key={b._id}>
                            <TableCell>
                              <p className="font-medium text-foreground">{b.name}</p>
                              <p className="max-w-xs truncate text-xs text-muted-foreground" title={b.reason}>{b.reason}</p>
                            </TableCell>
                            <TableCell>{formatDayOnly(b.startDate)} – {formatDayOnly(b.endDate)}</TableCell>
                            <TableCell>{b.departments?.length ? b.departments.join(", ") : "All"}</TableCell>
                            <TableCell>
                              {b.allowExceptions
                                ? `Allowed (${APPROVAL_LEVELS.find(l => l.value === b.exceptionApprovalLevel)?.label ?? b.exceptionApprovalLevel})`
                                : "None"}
                            </TableCell>
                            <TableCell><Badge variant={b.isActive ? "default" : "outline"}>{b.isActive ? "Active" : "Inactive"}</Badge></TableCell>
                            <TableCell className="text-right">
                              <div className="flex justify-end gap-2">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  aria-label={`Edit ${b.name}`}
                                  onClick={() => setBlackoutForm({
                                    id: b._id,
                                    data: {
                                      name: b.name,
                                      startDate: dayOnly(b.startDate),
                                      endDate: dayOnly(b.endDate),
                                      departments: b.departments ?? [],
                                      reason: b.reason,
                                      allowExceptions: b.allowExceptions,
                                      exceptionApprovalLevel: b.exceptionApprovalLevel,
                                      isActive: b.isActive,
                                    },
                                    departments: (b.departments ?? []).join(", "),
                                  })}
                                >
                                  <Pencil className="h-4 w-4" />
                                </Button>
                                {b.isActive && (
                                  <Button variant="outline" size="sm" onClick={() => setDeactivating(b)}>Deactivate</Button>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="sandwich">
              <Card>
                <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
                  <div>
                    <CardTitle>Sandwich rules</CardTitle>
                    <CardDescription>
                      A department&apos;s rule wins over the default rule; without either, the leave policy&apos;s own setting applies.
                      Separate requests on either side of a weekend are counted together.
                    </CardDescription>
                  </div>
                  <Button onClick={() => setRuleForm({ data: { ...EMPTY_RULE } })}>
                    <Plus className="mr-2 h-4 w-4" /> Add rule
                  </Button>
                </CardHeader>
                <CardContent>
                  {loading ? (
                    <p className="text-sm text-muted-foreground">Loading…</p>
                  ) : rules.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No sandwich rules yet.</p>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Name</TableHead>
                          <TableHead>Applies to</TableHead>
                          <TableHead>Leave types</TableHead>
                          <TableHead>Rule</TableHead>
                          <TableHead>Priority</TableHead>
                          <TableHead>Active</TableHead>
                          <TableHead className="text-right">Edit</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {rules.map(r => (
                          <TableRow key={r._id}>
                            <TableCell className="font-medium text-foreground">{r.name}</TableCell>
                            <TableCell>{r.isDefault ? "Default" : r.department || "—"}</TableCell>
                            <TableCell className="capitalize">{r.leaveTypes.join(", ")}</TableCell>
                            <TableCell className="max-w-xs text-sm">{ruleLabel(r.ruleType)}</TableCell>
                            <TableCell>{r.priority}</TableCell>
                            <TableCell>
                              <Switch checked={r.isActive} onCheckedChange={() => toggleRuleActive(r)} aria-label={`${r.name} active`} />
                            </TableCell>
                            <TableCell className="text-right">
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label={`Edit ${r.name}`}
                                onClick={() => setRuleForm({
                                  id: r._id,
                                  data: {
                                    name: r.name,
                                    department: r.department ?? "",
                                    leaveTypes: r.leaveTypes,
                                    ruleType: r.ruleType,
                                    isDefault: r.isDefault,
                                    isActive: r.isActive,
                                    priority: r.priority,
                                  },
                                })}
                              >
                                <Pencil className="h-4 w-4" />
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </div>
      </PageShell>

      <Dialog open={!!blackoutForm} onOpenChange={(open) => { if (!open && !saving) setBlackoutForm(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{blackoutForm?.id ? "Edit blackout period" : "Add blackout period"}</DialogTitle>
            <DialogDescription>Dates are calendar days in the organisation&apos;s time zone.</DialogDescription>
          </DialogHeader>
          {blackoutForm && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="blackout-name">Name</Label>
                <Input id="blackout-name" maxLength={120} value={blackoutForm.data.name}
                  onChange={e => setBlackoutForm({ ...blackoutForm, data: { ...blackoutForm.data, name: e.target.value } })} />
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="blackout-start">From</Label>
                  <Input id="blackout-start" type="date" value={blackoutForm.data.startDate}
                    onChange={e => setBlackoutForm({ ...blackoutForm, data: { ...blackoutForm.data, startDate: e.target.value } })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="blackout-end">To</Label>
                  <Input id="blackout-end" type="date" min={blackoutForm.data.startDate || undefined} value={blackoutForm.data.endDate}
                    onChange={e => setBlackoutForm({ ...blackoutForm, data: { ...blackoutForm.data, endDate: e.target.value } })} />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="blackout-departments">Departments</Label>
                <Input id="blackout-departments" placeholder="Leave empty for everyone; separate with commas" value={blackoutForm.departments}
                  onChange={e => setBlackoutForm({ ...blackoutForm, departments: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="blackout-reason">Reason</Label>
                <Textarea id="blackout-reason" rows={2} maxLength={1000} value={blackoutForm.data.reason}
                  onChange={e => setBlackoutForm({ ...blackoutForm, data: { ...blackoutForm.data, reason: e.target.value } })} />
              </div>
              <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
                <div>
                  <Label htmlFor="blackout-exceptions">Allow exceptions</Label>
                  <p className="text-xs text-muted-foreground">Off: leave in this period is refused. On: it needs the approver below.</p>
                </div>
                <Switch id="blackout-exceptions" checked={blackoutForm.data.allowExceptions}
                  onCheckedChange={checked => setBlackoutForm({ ...blackoutForm, data: { ...blackoutForm.data, allowExceptions: checked } })} />
              </div>
              {blackoutForm.data.allowExceptions && (
                <div className="space-y-1.5">
                  <Label htmlFor="rule-exception-approver">Exceptions approved by</Label>
                  <Select value={blackoutForm.data.exceptionApprovalLevel}
                    onValueChange={v => setBlackoutForm({ ...blackoutForm, data: { ...blackoutForm.data, exceptionApprovalLevel: v as BlackoutApprovalLevel } })}>
                    <SelectTrigger id="rule-exception-approver"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {APPROVAL_LEVELS.map(l => <SelectItem key={l.value} value={l.value}>{l.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={() => setBlackoutForm(null)}>Cancel</Button>
            <Button disabled={saving} onClick={saveBlackout}>{saving ? "Saving…" : "Save"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!ruleForm} onOpenChange={(open) => { if (!open && !saving) setRuleForm(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{ruleForm?.id ? "Edit sandwich rule" : "Add sandwich rule"}</DialogTitle>
            <DialogDescription>Which weekly offs and holidays between leave days are charged as leave.</DialogDescription>
          </DialogHeader>
          {ruleForm && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="rule-name">Name</Label>
                <Input id="rule-name" maxLength={120} value={ruleForm.data.name}
                  onChange={e => setRuleForm({ ...ruleForm, data: { ...ruleForm.data, name: e.target.value } })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rule-rule">Rule</Label>
                <Select value={ruleForm.data.ruleType} onValueChange={v => setRuleForm({ ...ruleForm, data: { ...ruleForm.data, ruleType: v as SandwichRuleType } })}>
                  <SelectTrigger id="rule-rule" aria-label="Rule"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {SANDWICH_RULE_TYPES.map(t => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label id="rule-leave-types">Leave types</Label>
                {leaveTypes.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No leave types found in the leave policy.</p>
                ) : (
                  <div className="grid grid-cols-2 gap-2" role="group" aria-labelledby="rule-leave-types">
                    {leaveTypes.map(t => {
                      const checked = ruleForm.data.leaveTypes.includes(t.type);
                      return (
                        <label key={t.type} className="flex items-center gap-2 text-sm text-foreground">
                          <Checkbox
                            checked={checked}
                            onCheckedChange={value => setRuleForm({
                              ...ruleForm,
                              data: {
                                ...ruleForm.data,
                                leaveTypes: value
                                  ? [...ruleForm.data.leaveTypes, t.type]
                                  : ruleForm.data.leaveTypes.filter(x => x !== t.type),
                              },
                            })}
                          />
                          <span className="capitalize">{t.displayName || t.type}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
                <div>
                  <Label htmlFor="rule-default">Default rule</Label>
                  <p className="text-xs text-muted-foreground">Applies to every department without a rule of its own.</p>
                </div>
                <Switch id="rule-default" checked={ruleForm.data.isDefault}
                  onCheckedChange={checked => setRuleForm({ ...ruleForm, data: { ...ruleForm.data, isDefault: checked } })} />
              </div>
              {!ruleForm.data.isDefault && (
                <div className="space-y-1.5">
                  <Label htmlFor="rule-department">Department</Label>
                  <Input id="rule-department" value={ruleForm.data.department ?? ""}
                    onChange={e => setRuleForm({ ...ruleForm, data: { ...ruleForm.data, department: e.target.value } })} />
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="rule-priority">Priority</Label>
                <Input id="rule-priority" type="number" step={1} value={ruleForm.data.priority}
                  onChange={e => setRuleForm({ ...ruleForm, data: { ...ruleForm.data, priority: Number(e.target.value) } })} />
                <p className="text-xs text-muted-foreground">When several rules match, the highest priority wins.</p>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={() => setRuleForm(null)}>Cancel</Button>
            <Button disabled={saving} onClick={saveRule}>{saving ? "Saving…" : "Save"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deactivating} onOpenChange={(open) => { if (!open && !saving) setDeactivating(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate {deactivating?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Leave in {deactivating ? `${formatDayOnly(deactivating.startDate)} – ${formatDayOnly(deactivating.endDate)}` : "this period"} will no longer be restricted.
              The period stays in the list and can be reactivated by editing it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={saving} onClick={(e) => { e.preventDefault(); confirmDeactivate(); }}>Deactivate</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
