"use client";

import { useState, useEffect, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Users, Plus, Trash2, Eye, RefreshCw, Edit } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import api from '@/lib/api';
import { describeRequestError } from '@/lib/api/requestError';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { formatDateTime } from '@/lib/format';
import { ConfirmActionDialog } from '@/components/shared/ActionDialogs';

type RuleField = 'department' | 'position' | 'hireDate' | 'address.city' | 'address.state' | 'address.country' | 'manager';
type RuleOperator = 'equals' | 'notEquals' | 'contains' | 'greaterThan' | 'lessThan' | 'in' | 'notIn';
type Rule = { field: RuleField; operator: RuleOperator; value: string; logicalOperator: 'AND' | 'OR' };
type MemberOption = { _id: string; name: string; teamMemberId?: string; department?: string };
type MemberRow = { _id: string; firstName: string; lastName: string; department?: string; position?: string };

type Group = {
  _id: string;
  name: string;
  description?: string;
  type: 'static' | 'dynamic';
  rules: Array<{ field: RuleField; operator: RuleOperator; value: string | string[]; logicalOperator?: 'AND' | 'OR' }>;
  staticMembers?: Array<string | { _id: string }>;
  excludedMembers?: Array<string | { _id: string }>;
  memberCount?: number;
  isActive: boolean;
  lastCalculated?: string;
};

const FIELDS: Array<{ value: RuleField; label: string }> = [
  { value: 'department', label: 'Department' },
  { value: 'position', label: 'Position' },
  { value: 'hireDate', label: 'Joining date' },
  { value: 'address.city', label: 'City' },
  { value: 'address.state', label: 'State' },
  { value: 'address.country', label: 'Country' },
  { value: 'manager', label: 'Reports to' },
];

const OPERATOR_LABELS: Record<RuleOperator, string> = {
  equals: 'is',
  notEquals: 'is not',
  contains: 'contains',
  greaterThan: 'is after',
  lessThan: 'is before',
  in: 'is one of',
  notIn: 'is none of',
};

const TEXT_FIELDS: RuleField[] = ['department', 'position', 'address.city', 'address.state', 'address.country'];

const operatorsFor = (field: RuleField): RuleOperator[] => {
  if (field === 'hireDate') return ['equals', 'greaterThan', 'lessThan'];
  if (field === 'manager') return ['equals', 'notEquals'];
  return TEXT_FIELDS.includes(field) ? ['equals', 'notEquals', 'contains', 'in', 'notIn'] : ['equals', 'notEquals'];
};

const newRule = (): Rule => ({ field: 'department', operator: 'equals', value: '', logicalOperator: 'AND' });
const idOf = (v: string | { _id: string }) => (typeof v === 'string' ? v : v._id);

type FormState = {
  name: string;
  description: string;
  type: 'static' | 'dynamic';
  rules: Rule[];
  staticMembers: string[];
  excludedMembers: string[];
};

const emptyForm = (): FormState => ({ name: '', description: '', type: 'dynamic', rules: [newRule()], staticMembers: [], excludedMembers: [] });

/** Rules as the API wants them: list operators send arrays. */
const rulesPayload = (rules: Rule[]) => rules.map((r) => ({
  field: r.field,
  operator: r.operator,
  value: r.operator === 'in' || r.operator === 'notIn' ? r.value.split(',').map((v) => v.trim()).filter(Boolean) : r.value.trim(),
  logicalOperator: r.logicalOperator,
}));

function MemberChecklist({ members, selected, onChange, label }: {
  members: MemberOption[];
  selected: string[];
  onChange: (ids: string[]) => void;
  label: string;
}) {
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const shown = members.filter((m) => !q || `${m.name} ${m.teamMemberId ?? ''} ${m.department ?? ''}`.toLowerCase().includes(q));
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium leading-none">{label} ({selected.length} selected)</p>
      <Input placeholder="Search team members..." aria-label={`Search ${label.toLowerCase()}`} value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="max-h-48 overflow-y-auto rounded-md border border-border divide-y divide-border">
        {shown.length === 0 ? (
          <p className="text-sm text-muted-foreground p-3">No team members match.</p>
        ) : shown.map((m) => (
          <label key={m._id} className="flex items-center gap-2 px-3 py-2 text-sm cursor-pointer hover:bg-muted/50">
            <input type="checkbox" className="h-4 w-4" checked={selected.includes(m._id)}
              onChange={() => onChange(selected.includes(m._id) ? selected.filter((id) => id !== m._id) : [...selected, m._id])} />
            <span className="flex-1">{m.name}</span>
            <span className="text-xs text-muted-foreground">{[m.teamMemberId, m.department].filter(Boolean).join(' · ')}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

export default function TargetAudienceManager() {
  const [groups, setGroups] = useState<Group[]>([]);
  const [loading, setLoading] = useState(true);
  const [departments, setDepartments] = useState<string[]>([]);
  const [positions, setPositions] = useState<string[]>([]);
  const [members, setMembers] = useState<MemberOption[]>([]);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<{ count: number; members: MemberRow[] } | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [deleting, setDeleting] = useState<Group | null>(null);
  const [viewing, setViewing] = useState<{ group: Group; members: MemberRow[] | null } | null>(null);
  const [recalculating, setRecalculating] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const { toast } = useToast();
  const confirm = useConfirm();

  const fail = useCallback((error: unknown, fallback: string) => {
    toast({ title: describeRequestError(error, fallback), variant: 'destructive' });
  }, [toast]);

  const fetchGroups = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get('/target-audiences');
      setGroups(Array.isArray(response.data) ? response.data : []);
    } catch (error) {
      fail(error, 'Target groups could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [fail]);

  useEffect(() => {
    void fetchGroups();
    api.get('/policies/audience-options')
      .then((r) => {
        setDepartments(r.data?.departments ?? []);
        setPositions(r.data?.positions ?? []);
        setMembers(r.data?.members ?? []);
      })
      .catch((error) => fail(error, 'Team member choices could not be loaded.'));
  }, [fetchGroups, fail]);

  const openCreate = () => {
    setEditingId(null);
    setForm(emptyForm());
    setPreview(null);
    setEditorOpen(true);
  };

  const openEdit = (group: Group) => {
    setEditingId(group._id);
    setForm({
      name: group.name,
      description: group.description ?? '',
      type: group.type,
      rules: group.rules.length
        ? group.rules.map((r) => ({
          field: r.field,
          operator: r.operator,
          value: Array.isArray(r.value) ? r.value.join(', ') : String(r.value ?? ''),
          logicalOperator: r.logicalOperator ?? 'AND',
        }))
        : [newRule()],
      staticMembers: (group.staticMembers ?? []).map(idOf),
      excludedMembers: (group.excludedMembers ?? []).map(idOf),
    });
    setPreview(null);
    setEditorOpen(true);
  };

  const updateRule = (index: number, patch: Partial<Rule>) => {
    setForm((f) => {
      const rules = [...f.rules];
      const next = { ...rules[index], ...patch };
      if (patch.field && !operatorsFor(patch.field).includes(next.operator)) next.operator = 'equals';
      if (patch.field) next.value = '';
      rules[index] = next;
      return { ...f, rules };
    });
    setPreview(null);
  };

  const draftPayload = () => ({
    type: form.type,
    rules: form.type === 'dynamic' ? rulesPayload(form.rules) : [],
    staticMembers: form.type === 'static' ? form.staticMembers : [],
    excludedMembers: form.excludedMembers,
  });

  const handlePreview = async () => {
    setPreviewing(true);
    try {
      const response = await api.post('/target-audiences/preview', draftPayload());
      setPreview(response.data);
    } catch (error) {
      setPreview(null);
      fail(error, 'The group could not be previewed.');
    } finally {
      setPreviewing(false);
    }
  };

  const handleSave = async () => {
    if (saving) return;
    if (!form.name.trim()) {
      toast({ title: 'Enter a group name', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const body = { name: form.name.trim(), description: form.description.trim(), ...draftPayload() };
      if (editingId) await api.put(`/target-audiences/${editingId}`, body);
      else await api.post('/target-audiences', body);
      toast({ title: editingId ? 'Group updated' : 'Group created' });
      setEditorOpen(false);
      await fetchGroups();
    } catch (error) {
      fail(error, 'The group could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (group: Group) => {
    if (togglingId) return;
    // Deactivating takes the group's members out of every policy aimed at it.
    if (group.isActive && !(await confirm({
      title: `Deactivate "${group.name}"?`,
      description: 'Policies aimed at this group stop reaching its members until it is activated again.',
      confirmLabel: 'Deactivate',
      destructive: true,
    }))) return;
    setTogglingId(group._id);
    try {
      await api.put(`/target-audiences/${group._id}`, { isActive: !group.isActive });
      toast({ title: group.isActive ? 'Group deactivated' : 'Group activated' });
      await fetchGroups();
    } catch (error) {
      fail(error, 'The group could not be updated.');
    } finally {
      setTogglingId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleting) return false;
    try {
      await api.delete(`/target-audiences/${deleting._id}`);
      toast({ title: 'Group deleted' });
      await fetchGroups();
      return true;
    } catch (error) {
      fail(error, 'The group could not be deleted.');
      return false;
    }
  };

  const handleRecalculate = async () => {
    setRecalculating(true);
    try {
      await api.post('/target-audiences/recalculate');
      toast({ title: 'Member counts refreshed' });
      await fetchGroups();
    } catch (error) {
      fail(error, 'Groups could not be recalculated.');
    } finally {
      setRecalculating(false);
    }
  };

  const viewMembers = async (group: Group) => {
    setViewing({ group, members: null });
    try {
      const response = await api.get(`/target-audiences/${group._id}/members`);
      setViewing({ group, members: Array.isArray(response.data) ? response.data : [] });
    } catch (error) {
      setViewing(null);
      fail(error, 'Members could not be loaded.');
    }
  };

  const valueInput = (rule: Rule, index: number) => {
    const isList = rule.operator === 'in' || rule.operator === 'notIn';
    const choose = (options: string[], placeholder: string) => (
      <Select value={rule.value} onValueChange={(v) => updateRule(index, { value: v })}>
        <SelectTrigger aria-label="Rule value"><SelectValue placeholder={placeholder} /></SelectTrigger>
        <SelectContent>
          {options.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
        </SelectContent>
      </Select>
    );
    if (rule.field === 'hireDate') {
      return <Input type="date" aria-label="Joining date" value={rule.value} onChange={(e) => updateRule(index, { value: e.target.value })} />;
    }
    if (rule.field === 'manager') {
      return (
        <Select value={rule.value} onValueChange={(v) => updateRule(index, { value: v })}>
          <SelectTrigger aria-label="Manager"><SelectValue placeholder="Choose a manager" /></SelectTrigger>
          <SelectContent>
            {members.map((m) => <SelectItem key={m._id} value={m._id}>{m.name}</SelectItem>)}
          </SelectContent>
        </Select>
      );
    }
    if (!isList && rule.operator !== 'contains' && rule.field === 'department') return choose(departments, 'Choose a department');
    if (!isList && rule.operator !== 'contains' && rule.field === 'position' && positions.length) return choose(positions, 'Choose a position');
    return (
      <Input aria-label="Rule value" value={rule.value} onChange={(e) => updateRule(index, { value: e.target.value })}
        placeholder={isList ? 'Comma-separated values' : 'Value'} />
    );
  };

  return (
    <div className="p-4 md:p-6 space-y-6">
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <Users className="h-5 w-5" />
            Target audience groups
          </CardTitle>
          <div className="flex gap-2">
            <Button variant="outline" onClick={handleRecalculate} disabled={recalculating}>
              <RefreshCw className={`h-4 w-4 mr-2 ${recalculating ? 'animate-spin' : ''}`} />
              Refresh counts
            </Button>
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4 mr-2" />
              Create group
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-center text-muted-foreground py-8">Loading...</p>
          ) : groups.length === 0 ? (
            <p className="text-center text-muted-foreground py-8">No target groups yet</p>
          ) : (
            <div className="space-y-4">
              {groups.map((group) => (
                <div key={group._id} className="border border-border rounded-lg p-4">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="flex-1">
                      <div className="flex flex-wrap items-center gap-2 mb-2">
                        <h3 className="font-semibold text-lg">{group.name}</h3>
                        <Badge variant={group.type === 'dynamic' ? 'default' : 'secondary'}>{group.type === 'dynamic' ? 'Rule-based' : 'Hand-picked'}</Badge>
                        {!group.isActive && <Badge variant="outline">Inactive</Badge>}
                      </div>
                      {group.description && <p className="text-sm text-muted-foreground mb-2">{group.description}</p>}
                      <div className="flex flex-wrap items-center gap-4 text-sm">
                        <span><strong>Active members:</strong> {group.memberCount ?? 0}</span>
                        {group.type === 'dynamic' && <span><strong>Rules:</strong> {group.rules?.length ?? 0}</span>}
                        {group.lastCalculated && <span><strong>Counted:</strong> {formatDateTime(group.lastCalculated)}</span>}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" aria-label={`View members of ${group.name}`} onClick={() => void viewMembers(group)}>
                        <Eye className="h-4 w-4" />
                      </Button>
                      <Button size="sm" variant="outline" aria-label={`Edit ${group.name}`} onClick={() => openEdit(group)}>
                        <Edit className="h-4 w-4" />
                      </Button>
                      <Button size="sm" variant="outline" disabled={togglingId === group._id} onClick={() => void toggleActive(group)}>
                        {group.isActive ? 'Deactivate' : 'Activate'}
                      </Button>
                      <Button size="sm" variant="ghost" aria-label={`Delete ${group.name}`} onClick={() => setDeleting(group)}>
                        <Trash2 className="h-4 w-4 text-error" />
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={editorOpen} onOpenChange={(open) => !saving && setEditorOpen(open)}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editingId ? 'Edit target group' : 'Create target group'}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="group-name">Group name *</Label>
              <Input id="group-name" value={form.name} maxLength={100} placeholder="e.g., Senior managers"
                onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div>
              <Label htmlFor="group-description">Description</Label>
              <Textarea id="group-description" value={form.description} rows={2} maxLength={1000}
                onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>
            <div>
              <Label htmlFor="group-type">Group type</Label>
              <Select value={form.type} onValueChange={(v) => { setForm({ ...form, type: v as FormState['type'] }); setPreview(null); }}>
                <SelectTrigger id="group-type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="dynamic">Rule-based - membership follows team member data</SelectItem>
                  <SelectItem value="static">Hand-picked - a fixed list of team members</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {form.type === 'dynamic' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium leading-none">Rules</p>
                  <Button type="button" size="sm" variant="outline" onClick={() => setForm({ ...form, rules: [...form.rules, newRule()] })}>
                    <Plus className="h-3 w-3 mr-1" />Add rule
                  </Button>
                </div>
                {form.rules.map((rule, index) => (
                  <div key={index} className="border border-border rounded-lg p-3 space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <div className="sm:col-span-3">
                        <Select value={rule.field} onValueChange={(v) => updateRule(index, { field: v as RuleField })}>
                          <SelectTrigger aria-label="Rule field"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {FIELDS.map((f) => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="sm:col-span-3">
                        <Select value={rule.operator} onValueChange={(v) => updateRule(index, { operator: v as RuleOperator, value: '' })}>
                          <SelectTrigger aria-label="Rule operator"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {operatorsFor(rule.field).map((op) => <SelectItem key={op} value={op}>{OPERATOR_LABELS[op]}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="sm:col-span-5">{valueInput(rule, index)}</div>
                      <div className="sm:col-span-1">
                        <Button type="button" size="sm" variant="ghost" aria-label="Remove rule" disabled={form.rules.length === 1}
                          onClick={() => { setForm({ ...form, rules: form.rules.filter((_, i) => i !== index) }); setPreview(null); }}>
                          <Trash2 className="h-4 w-4 text-error" />
                        </Button>
                      </div>
                    </div>
                    {index < form.rules.length - 1 && (
                      <div className="flex items-center gap-2">
                        <span className="text-sm text-muted-foreground">then</span>
                        <Select value={rule.logicalOperator} onValueChange={(v) => updateRule(index, { logicalOperator: v as Rule['logicalOperator'] })}>
                          <SelectTrigger className="w-24" aria-label="Combine with next rule"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="AND">AND</SelectItem>
                            <SelectItem value="OR">OR</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  </div>
                ))}
                <p className="text-xs text-muted-foreground">Rules combine left to right. Only active team members are ever included.</p>
              </div>
            ) : (
              <MemberChecklist members={members} selected={form.staticMembers} label="Members"
                onChange={(ids) => { setForm({ ...form, staticMembers: ids }); setPreview(null); }} />
            )}

            {form.type === 'dynamic' && (
              <MemberChecklist members={members} selected={form.excludedMembers} label="Always exclude"
                onChange={(ids) => { setForm({ ...form, excludedMembers: ids }); setPreview(null); }} />
            )}

            <div className="rounded-lg border border-border p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">
                  {preview ? `${preview.count} active team member${preview.count === 1 ? '' : 's'}` : 'Check who this group contains'}
                </p>
                <Button type="button" size="sm" variant="outline" onClick={handlePreview} disabled={previewing}>
                  {previewing ? 'Checking...' : 'Preview'}
                </Button>
              </div>
              {preview && preview.members.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  {preview.members.map((m) => `${m.firstName} ${m.lastName}`).join(', ')}
                  {preview.count > preview.members.length ? ` and ${preview.count - preview.members.length} more` : ''}
                </p>
              )}
            </div>

            <Button onClick={handleSave} className="w-full" disabled={saving}>
              {saving ? 'Saving...' : editingId ? 'Save group' : 'Create group'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!viewing} onOpenChange={(open) => !open && setViewing(null)}>
        <DialogContent className="max-w-lg max-h-[80vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{viewing?.group.name}: members</DialogTitle></DialogHeader>
          {!viewing?.members ? (
            <p className="text-sm text-muted-foreground">Loading...</p>
          ) : viewing.members.length === 0 ? (
            <p className="text-sm text-muted-foreground">No active team members match this group.</p>
          ) : (
            <ul className="divide-y divide-border">
              {viewing.members.map((m) => (
                <li key={m._id} className="py-2 text-sm flex justify-between gap-2">
                  <span>{m.firstName} {m.lastName}</span>
                  <span className="text-muted-foreground">{[m.department, m.position].filter(Boolean).join(' · ')}</span>
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmActionDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete "${deleting?.name}"?`}
        description="Groups used by an active policy cannot be deleted; deactivate them or change those policies first."
        confirmLabel="Delete"
        destructive
        onConfirm={handleDelete}
      />
    </div>
  );
}
