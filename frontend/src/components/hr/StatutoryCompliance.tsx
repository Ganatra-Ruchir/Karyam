"use client";

import { useState, useEffect, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { Loader2, Shield } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { usePermissions } from '@/contexts/PermissionContext';
import api from '@/lib/api';

type FormState = {
  pfNumber: string; pfJoinDate: string; pfNominee: string; pfApplicable: boolean;
  esiNumber: string; esiJoinDate: string; esiNominee: string; esiApplicable: boolean;
  panNumber: string; aadharNumber: string; uanNumber: string;
  ptApplicable: boolean; ptState: string; taxRegime: 'old' | 'new';
  bankName: string; bankAccountNumber: string; bankIfsc: string;
};

const EMPTY: FormState = {
  pfNumber: '', pfJoinDate: '', pfNominee: '', pfApplicable: true,
  esiNumber: '', esiJoinDate: '', esiNominee: '', esiApplicable: true,
  panNumber: '', aadharNumber: '', uanNumber: '',
  ptApplicable: false, ptState: '', taxRegime: 'new',
  bankName: '', bankAccountNumber: '', bankIfsc: '',
};

interface MemberSummary { _id: string; firstName?: string; lastName?: string; teamMemberId?: string }
type ComplianceRecord = Partial<Record<keyof FormState, unknown>> & { _id: string; teamMemberId?: MemberSummary };

const toDateInput = (value: unknown) => (value ? String(value).slice(0, 10) : '');

const fromRecord = (record: ComplianceRecord | undefined): FormState => {
  const next = { ...EMPTY } as Record<keyof FormState, unknown>;
  (Object.keys(EMPTY) as (keyof FormState)[]).forEach((key) => {
    if (record?.[key] !== undefined && record?.[key] !== null) next[key] = record[key];
  });
  next.pfJoinDate = toDateInput(record?.pfJoinDate);
  next.esiJoinDate = toDateInput(record?.esiJoinDate);
  return next as FormState;
};

const errorMessage = (error: unknown, fallback: string): string => {
  const e = error as { response?: { data?: { message?: string } }; message?: string } | undefined;
  return e?.response?.data?.message || e?.message || fallback;
};

export default function StatutoryCompliance({ teamMemberId }: { teamMemberId?: string }) {
  const { hasPermission } = usePermissions();
  const canManage = hasPermission('manage_statutory');
  const [complianceData, setComplianceData] = useState<ComplianceRecord[]>([]);
  const [teamMembers, setTeamMembers] = useState<MemberSummary[]>([]);
  const [open, setOpen] = useState(false);
  const [selectedTeamMember, setSelectedTeamMember] = useState(teamMemberId || '');
  const [formData, setFormData] = useState<FormState>(EMPTY);
  // What the server returned, so only fields the user actually changed are sent
  // (masked identifiers are never echoed back as the new value).
  const [loaded, setLoaded] = useState<FormState>(EMPTY);
  const [loadingRecord, setLoadingRecord] = useState(false);
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setFormData((prev) => ({ ...prev, [key]: value }));

  const fetchAllCompliance = useCallback(async () => {
    try {
      const response = await api.get('/statutory-compliance');
      setComplianceData(Array.isArray(response.data) ? response.data : []);
    } catch (error) {
      toast({ title: 'Error fetching compliance data', description: errorMessage(error, ''), variant: 'destructive' });
    }
  }, [toast]);

  useEffect(() => {
    (async () => {
      try {
        const response = await api.get('/team-members', { params: { limit: 500 } });
        const data = response.data;
        setTeamMembers(Array.isArray(data) ? data : (data?.data ?? []));
      } catch (error) {
        toast({ title: 'Error fetching team members', description: errorMessage(error, ''), variant: 'destructive' });
      }
    })();
    fetchAllCompliance();
  }, [fetchAllCompliance, toast]);

  useEffect(() => {
    if (!open || !selectedTeamMember) return;
    let cancelled = false;
    setLoadingRecord(true);
    api.get(`/statutory-compliance/${selectedTeamMember}`)
      .then((response) => {
        if (cancelled) return;
        const next = fromRecord(response.data);
        setFormData(next);
        setLoaded(next);
      })
      .catch((error) => {
        if (cancelled) return;
        if (error?.response?.status === 404) {
          setFormData(EMPTY);
          setLoaded(EMPTY);
        } else {
          toast({ title: 'Could not load compliance details', description: errorMessage(error, ''), variant: 'destructive' });
        }
      })
      .finally(() => { if (!cancelled) setLoadingRecord(false); });
    return () => { cancelled = true; };
  }, [open, selectedTeamMember, toast]);

  const openFor = (memberId: string) => {
    setSelectedTeamMember(memberId);
    setOpen(true);
  };

  const handleSubmit = async () => {
    if (!selectedTeamMember) {
      toast({ title: 'Please select a team member', variant: 'destructive' });
      return;
    }
    const changes = Object.fromEntries(
      (Object.keys(formData) as (keyof FormState)[])
        .filter((key) => formData[key] !== loaded[key])
        .map((key) => [key, formData[key]]),
    );
    if (Object.keys(changes).length === 0) {
      toast({ title: 'Nothing has changed' });
      return;
    }
    setSaving(true);
    try {
      await api.put(`/statutory-compliance/${selectedTeamMember}`, changes);
      toast({ title: 'Compliance details saved' });
      setOpen(false);
      fetchAllCompliance();
    } catch (error) {
      toast({ title: 'Could not save compliance details', description: errorMessage(error, ''), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const memberName = (id: string) => {
    const member = teamMembers.find((m) => m._id === id);
    return member ? `${member.firstName} ${member.lastName}` : '';
  };

  type TextKey = { [K in keyof FormState]: FormState[K] extends string ? K : never }[keyof FormState];
  const text = (key: TextKey, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div>
      <Label htmlFor={`sc-${key}`}>{label}</Label>
      <Input
        id={`sc-${key}`}
        value={formData[key]}
        onChange={(e) => set(key, e.target.value)}
        disabled={loadingRecord}
        {...props}
      />
    </div>
  );

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-4">
        <CardTitle>Statutory Compliance (PF, ESI, PT, TDS)</CardTitle>
        {canManage && (
          <Button onClick={() => { setSelectedTeamMember(teamMemberId || ''); setFormData(EMPTY); setLoaded(EMPTY); setOpen(true); }}>
            <Shield className="h-4 w-4 mr-2" />
            Add / Update
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        <Dialog open={open} onOpenChange={(next) => !saving && setOpen(next)}>
          <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Statutory and payroll details</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div>
                <Label htmlFor="sc-member">Team member</Label>
                <Select value={selectedTeamMember} onValueChange={setSelectedTeamMember}>
                  <SelectTrigger id="sc-member">
                    <SelectValue placeholder="Select team member">
                      {selectedTeamMember && memberName(selectedTeamMember)}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {teamMembers.map((member) => (
                      <SelectItem key={member._id} value={member._id}>
                        {member.firstName} {member.lastName} ({member.teamMemberId})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {loadingRecord && (
                  <p className="mt-2 text-xs text-muted-foreground flex items-center gap-1">
                    <Loader2 className="h-3 w-3 animate-spin" /> Loading saved details…
                  </p>
                )}
              </div>

              <section className="border-t border-border pt-4">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="font-semibold">Provident fund</h3>
                  <div className="flex items-center gap-2">
                    <Switch id="sc-pfApplicable" checked={formData.pfApplicable} onCheckedChange={(v) => set('pfApplicable', v)} />
                    <Label htmlFor="sc-pfApplicable">Deduct PF</Label>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {text('pfNumber', 'PF number')}
                  {text('pfJoinDate', 'PF join date', { type: 'date' })}
                  {text('pfNominee', 'PF nominee')}
                  {text('uanNumber', 'UAN (12 digits)', { inputMode: 'numeric' })}
                </div>
              </section>

              <section className="border-t border-border pt-4">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="font-semibold">Employees&apos; State Insurance</h3>
                  <div className="flex items-center gap-2">
                    <Switch id="sc-esiApplicable" checked={formData.esiApplicable} onCheckedChange={(v) => set('esiApplicable', v)} />
                    <Label htmlFor="sc-esiApplicable">Deduct ESI</Label>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {text('esiNumber', 'ESI number')}
                  {text('esiJoinDate', 'ESI join date', { type: 'date' })}
                  {text('esiNominee', 'ESI nominee')}
                </div>
              </section>

              <section className="border-t border-border pt-4">
                <h3 className="font-semibold mb-2">Tax</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {text('panNumber', 'PAN')}
                  {text('aadharNumber', 'Aadhaar (12 digits)', { inputMode: 'numeric' })}
                  <div>
                    <Label htmlFor="sc-taxRegime">Tax regime</Label>
                    <Select value={formData.taxRegime} onValueChange={(v) => set('taxRegime', v as FormState['taxRegime'])}>
                      <SelectTrigger id="sc-taxRegime"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="new">New regime</SelectItem>
                        <SelectItem value="old">Old regime</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex items-center gap-2 pt-6">
                    <Switch id="sc-ptApplicable" checked={formData.ptApplicable} onCheckedChange={(v) => set('ptApplicable', v)} />
                    <Label htmlFor="sc-ptApplicable">Professional tax applies</Label>
                  </div>
                  {formData.ptApplicable && text('ptState', 'PT state (e.g. Maharashtra)')}
                </div>
              </section>

              <section className="border-t border-border pt-4">
                <h3 className="font-semibold mb-2">Salary account</h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  {text('bankName', 'Bank')}
                  {text('bankAccountNumber', 'Account number', { inputMode: 'numeric' })}
                  {text('bankIfsc', 'IFSC')}
                </div>
              </section>

              <p className="text-xs text-muted-foreground">
                Identifiers are stored encrypted and shown masked. Leave a masked value as it is to keep it; clear a field to remove it.
              </p>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>Cancel</Button>
              <Button onClick={handleSubmit} disabled={saving || loadingRecord || !selectedTeamMember}>
                {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                Save
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Team member</TableHead>
              <TableHead>PF</TableHead>
              <TableHead>ESI</TableHead>
              <TableHead>PAN</TableHead>
              <TableHead>UAN</TableHead>
              <TableHead>Tax regime</TableHead>
              {canManage && <TableHead className="text-right">Edit</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {complianceData.length === 0 ? (
              <TableRow>
                <TableCell colSpan={canManage ? 7 : 6} className="text-center text-muted-foreground py-6">
                  No statutory details recorded yet
                </TableCell>
              </TableRow>
            ) : complianceData.map((comp) => (
              <TableRow key={comp._id}>
                <TableCell>{comp.teamMemberId?.firstName} {comp.teamMemberId?.lastName}</TableCell>
                <TableCell>{comp.pfApplicable === false ? 'Not deducted' : String(comp.pfNumber || '-')}</TableCell>
                <TableCell>{comp.esiApplicable === false ? 'Not deducted' : String(comp.esiNumber || '-')}</TableCell>
                <TableCell>{String(comp.panNumber || '-')}</TableCell>
                <TableCell>{String(comp.uanNumber || '-')}</TableCell>
                <TableCell className="capitalize">{String(comp.taxRegime ?? 'new')}</TableCell>
                {canManage && (
                  <TableCell className="text-right">
                    <Button size="sm" variant="outline" onClick={() => comp.teamMemberId?._id && openFor(comp.teamMemberId._id)}>Edit</Button>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
