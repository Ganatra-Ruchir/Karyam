"use client";

import { useEffect, useMemo, useState } from 'react';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Users } from 'lucide-react';
import api from '@/lib/api';
import { describeRequestError } from '@/lib/api/requestError';
import { AudienceType, TargetAudience, audienceIsComplete, audiencePayload } from './policyClient';

type MemberOption = { _id: string; name: string; teamMemberId?: string; department?: string; position?: string };
/** `value` is a Department id (or an original fixed name while no departments exist). */
type DepartmentOption = { value: string; label: string };
type GroupOption = { _id: string; name: string; memberCount?: number; isActive?: boolean };

const AUDIENCE_TYPES: Array<{ value: AudienceType; label: string }> = [
  { value: 'all', label: 'All team members' },
  { value: 'department', label: 'By department' },
  { value: 'role', label: 'By role (position)' },
  { value: 'specific', label: 'Specific team members' },
  { value: 'group', label: 'Target groups' },
];

const idOf = (v: string | { _id: string }) => (typeof v === 'string' ? v : v._id);

function CheckList({
  items,
  selected,
  onToggle,
  emptyText,
}: {
  items: Array<{ value: string; label: string; hint?: string }>;
  selected: string[];
  onToggle: (value: string) => void;
  emptyText: string;
}) {
  if (items.length === 0) return <p className="text-sm text-muted-foreground py-2">{emptyText}</p>;
  return (
    <div className="max-h-56 overflow-y-auto rounded-md border border-border divide-y divide-border">
      {items.map((item) => {
        const id = `aud-${item.value}`;
        return (
          <label key={item.value} htmlFor={id} className="flex items-center gap-2 px-3 py-2 text-sm cursor-pointer hover:bg-muted/50">
            <input
              id={id}
              type="checkbox"
              className="h-4 w-4"
              checked={selected.includes(item.value)}
              onChange={() => onToggle(item.value)}
            />
            <span className="flex-1">{item.label}</span>
            {item.hint && <span className="text-xs text-muted-foreground">{item.hint}</span>}
          </label>
        );
      })}
    </div>
  );
}

/**
 * Chooses who a policy is for. Every non-"all" type needs at least one pick;
 * the live count shows how many active team members the choice reaches.
 */
export default function AudiencePicker({
  value,
  onChange,
}: {
  value: TargetAudience;
  onChange: (next: TargetAudience) => void;
}) {
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [positions, setPositions] = useState<string[]>([]);
  const [members, setMembers] = useState<MemberOption[]>([]);
  const [groups, setGroups] = useState<GroupOption[]>([]);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [memberSearch, setMemberSearch] = useState('');
  const [reach, setReach] = useState<number | null>(null);
  const [reachFailed, setReachFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [options, groupRes] = await Promise.all([
          api.get('/policies/audience-options'),
          api.get('/target-audiences', { params: { isActive: true } }),
        ]);
        if (cancelled) return;
        setDepartments(Array.isArray(options.data?.departmentOptions) ? options.data.departmentOptions : []);
        setPositions(options.data?.positions ?? []);
        setMembers(options.data?.members ?? []);
        setGroups(Array.isArray(groupRes.data) ? groupRes.data : []);
      } catch (error) {
        if (!cancelled) setOptionsError(describeRequestError(error, 'Audience choices could not be loaded.'));
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Policies saved before departments were stored by id hold names. Read each
  // stored value as the option it names so the boxes tick, and so the next
  // change saves ids.
  const departmentValueOf = useMemo(() => {
    const byKey = new Map<string, string>();
    for (const d of departments) {
      byKey.set(d.value, d.value);
      byKey.set(d.label.toLowerCase(), d.value);
    }
    return (stored: string) => byKey.get(stored) ?? byKey.get(stored.toLowerCase()) ?? stored;
  }, [departments]);
  const selectedDepartments = useMemo(
    () => [...new Set((value.departments ?? []).map(departmentValueOf))],
    [value.departments, departmentValueOf],
  );

  const payload = useMemo(() => audiencePayload(value), [value]);
  const complete = audienceIsComplete(value);

  useEffect(() => {
    setReachFailed(false);
    if (!complete) {
      setReach(null);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await api.post('/policies/audience-preview', { targetAudience: payload });
        setReach(typeof res.data?.count === 'number' ? res.data.count : null);
      } catch {
        // The count is a hint only; the server validates the audience on save.
        setReach(null);
        setReachFailed(true);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [payload, complete]);

  const toggle = (key: 'departments' | 'roles' | 'teamMembers' | 'groups', id: string) => {
    const current = key === 'departments'
      ? selectedDepartments
      : ((value[key] ?? []) as Array<string | { _id: string }>).map(idOf);
    const next = current.includes(id) ? current.filter((v) => v !== id) : [...current, id];
    onChange({ ...value, [key]: next });
  };

  const filteredMembers = members.filter((m) => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return true;
    return `${m.name} ${m.teamMemberId ?? ''} ${m.department ?? ''} ${m.position ?? ''}`.toLowerCase().includes(q);
  });

  return (
    <div className="space-y-3">
      <div>
        <Label htmlFor="policy-audience-type">Target audience</Label>
        <Select value={value.type} onValueChange={(v) => onChange({ type: v as AudienceType })}>
          <SelectTrigger id="policy-audience-type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {AUDIENCE_TYPES.map((t) => (
              <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {optionsError && value.type !== 'all' && <p className="text-sm text-error">{optionsError}</p>}

      {value.type === 'department' && (
        <CheckList
          items={departments}
          selected={selectedDepartments}
          onToggle={(d) => toggle('departments', d)}
          emptyText="No departments available."
        />
      )}

      {value.type === 'role' && (
        <CheckList
          items={positions.map((p) => ({ value: p, label: p }))}
          selected={value.roles ?? []}
          onToggle={(p) => toggle('roles', p)}
          emptyText="No positions found on active team members."
        />
      )}

      {value.type === 'specific' && (
        <div className="space-y-2">
          <Input
            placeholder="Search team members..."
            aria-label="Search team members"
            value={memberSearch}
            onChange={(e) => setMemberSearch(e.target.value)}
          />
          <CheckList
            items={filteredMembers.map((m) => ({
              value: m._id,
              label: m.name,
              hint: [m.teamMemberId, m.department].filter(Boolean).join(' · '),
            }))}
            selected={(value.teamMembers ?? []).map(idOf)}
            onToggle={(id) => toggle('teamMembers', id)}
            emptyText="No team members match."
          />
        </div>
      )}

      {value.type === 'group' && (
        <CheckList
          items={groups.map((g) => ({ value: g._id, label: g.name, hint: `${g.memberCount ?? 0} members` }))}
          selected={(value.groups ?? []).map(idOf)}
          onToggle={(id) => toggle('groups', id)}
          emptyText="No active target groups. Create one under Target Groups."
        />
      )}

      <p className="text-xs text-muted-foreground flex items-center gap-1">
        <Users className="h-3 w-3" aria-hidden="true" />
        {!complete
          ? 'Choose at least one option above.'
          : reachFailed
            ? 'Could not count the audience right now.'
            : reach === null
              ? 'Counting active team members…'
              : `Reaches ${reach} active team member${reach === 1 ? '' : 's'}.`}
      </p>
    </div>
  );
}
