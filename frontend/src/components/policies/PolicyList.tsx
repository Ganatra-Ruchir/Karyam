"use client";

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import {
  Upload,
  Eye,
  Trash2,
  CheckCircle,
  Search,
  Calendar,
  History,
  Lock,
  Edit,
  Archive,
  Users,
  Download,
  AlertTriangle,
  ChevronDown,
  Mail,
  RotateCcw,
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import api from '@/lib/api';
import { describeRequestError } from '@/lib/api/requestError';
import { downloadCsv, toCsv } from '@/lib/csvExport';
import { formatDate, formatDateTime, toDateInputValue, zonedInputToDate } from '@/lib/format';
import { ConfirmActionDialog, ReasonActionDialog } from '@/components/shared/ActionDialogs';
import PolicyVersionHistory from './PolicyVersionHistory';
import AudiencePicker from './AudiencePicker';
import {
  PolicySummary,
  TargetAudience,
  audienceIsComplete,
  audiencePayload,
  describeAudience,
  downloadPolicyFile,
  fetchPolicyBlob,
} from './policyClient';

type AckType = PolicySummary['acknowledgmentType'];

type PolicyTemplate = {
  _id: string;
  name: string;
  description?: string;
  category?: string;
  defaultAcknowledgmentType?: AckType;
  defaultGracePeriodDays?: number;
  defaultTargetAudience?: { type: 'all' | 'department' | 'role'; departments?: string[]; roles?: string[] };
};

type PolicyForm = {
  title: string;
  description: string;
  category: string;
  version: string;
  acknowledgmentType: AckType;
  gracePeriodDays: string;
  effectiveDate: string;
  expiryDate: string;
  requiresOtp: boolean;
  isEncrypted: boolean;
  targetAudience: TargetAudience;
};

const emptyForm = (): PolicyForm => ({
  title: '',
  description: '',
  category: '',
  version: '1.0',
  acknowledgmentType: 'optional',
  gracePeriodDays: '',
  effectiveDate: '',
  expiryDate: '',
  requiresOtp: false,
  isEncrypted: false,
  targetAudience: { type: 'all' },
});

// Policy dates are stored as UTC midnight of the day that was picked.
const toDateInput = (value?: string) => toDateInputValue(value, 'UTC');

type Breakdown = {
  acknowledged: Array<{
    _id: string;
    teamMember?: { firstName?: string; lastName?: string; teamMemberId?: string; email?: string };
    acknowledgedAt: string;
    policyVersion?: string;
    verificationMethod?: string;
    signature?: string;
  }>;
  pending: Array<{ _id: string; firstName?: string; lastName?: string; teamMemberId?: string; email?: string }>;
  total: number;
};

type PendingConfirm =
  | { kind: 'publish'; ids: string[] }
  | { kind: 'archive'; ids: string[] }
  | { kind: 'delete'; ids: string[] }
  | { kind: 'unschedule'; ids: string[] };

type DocumentView =
  | { kind: 'loading' }
  | { kind: 'pdf'; url: string }
  | { kind: 'text'; text: string }
  | { kind: 'other' }
  | { kind: 'error'; message: string };

/** Fields shared by the upload and edit forms. */
function PolicyFields({
  form,
  setForm,
  categories,
  versionEditable,
  onAddCategory,
}: {
  form: PolicyForm;
  setForm: (next: PolicyForm) => void;
  categories: Array<{ _id: string; name: string }>;
  versionEditable: boolean;
  onAddCategory?: () => void;
}) {
  return (
    <>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="md:col-span-2">
          <Label htmlFor="policy-title">Policy title *</Label>
          <Input id="policy-title" value={form.title} maxLength={200}
            onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g., Code of Conduct" />
        </div>
        <div className="md:col-span-2">
          <Label htmlFor="policy-description">Description *</Label>
          <Textarea id="policy-description" value={form.description} rows={3} maxLength={5000}
            onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Brief description of the policy" />
        </div>
        <div>
          <Label htmlFor="policy-category">Category *</Label>
          <div className="flex gap-2">
            <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
              <SelectTrigger id="policy-category" className="flex-1">
                <SelectValue placeholder="Select category" />
              </SelectTrigger>
              <SelectContent>
                {categories.map((cat) => (
                  <SelectItem key={cat._id} value={cat.name}>{cat.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {onAddCategory && (
              <Button type="button" variant="outline" onClick={onAddCategory} className="px-3" aria-label="Add category">+</Button>
            )}
          </div>
        </div>
        <div>
          <Label htmlFor="policy-version">Version</Label>
          <Input id="policy-version" value={form.version} disabled={!versionEditable}
            onChange={(e) => setForm({ ...form, version: e.target.value })} />
          {!versionEditable && (
            <p className="text-xs text-muted-foreground mt-1">Upload a new version from Version history to change it.</p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <Label htmlFor="policy-effective">Effective date *</Label>
          <Input id="policy-effective" type="date" value={form.effectiveDate}
            onChange={(e) => setForm({ ...form, effectiveDate: e.target.value })} />
        </div>
        <div>
          <Label htmlFor="policy-expiry">Expiry date (optional)</Label>
          <Input id="policy-expiry" type="date" value={form.expiryDate}
            onChange={(e) => setForm({ ...form, expiryDate: e.target.value })} />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <Label htmlFor="policy-ack-type">Acknowledgment type *</Label>
          <Select value={form.acknowledgmentType} onValueChange={(v) => setForm({ ...form, acknowledgmentType: v as AckType })}>
            <SelectTrigger id="policy-ack-type"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="optional">Optional - no enforcement</SelectItem>
              <SelectItem value="mandatory_grace">Mandatory - grace period</SelectItem>
              <SelectItem value="mandatory_immediate">Mandatory - immediate (blocks access)</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {form.acknowledgmentType === 'mandatory_grace' && (
          <div>
            <Label htmlFor="policy-grace">Grace period (days) *</Label>
            <Input id="policy-grace" type="number" min={1} max={365} value={form.gracePeriodDays}
              onChange={(e) => setForm({ ...form, gracePeriodDays: e.target.value })} placeholder="e.g., 7" />
          </div>
        )}
      </div>

      <AudiencePicker value={form.targetAudience} onChange={(targetAudience) => setForm({ ...form, targetAudience })} />

      <label htmlFor="policy-otp" className="flex items-start gap-2 cursor-pointer">
        <input id="policy-otp" type="checkbox" className="h-4 w-4 mt-0.5" checked={form.requiresOtp}
          onChange={(e) => setForm({ ...form, requiresOtp: e.target.checked })} />
        <span className="text-sm">
          <span className="flex items-center gap-2 font-medium"><Mail className="h-4 w-4" />Require email code to acknowledge</span>
          <span className="block text-xs text-muted-foreground">Signers must enter a one-time code sent to their work email.</span>
        </span>
      </label>
    </>
  );
}

export default function PolicyList({ onDataChange }: { onDataChange?: () => void } = {}) {
  const { toast } = useToast();
  const [policies, setPolicies] = useState<PolicySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [categories, setCategories] = useState<Array<{ _id: string; name: string }>>([]);
  const [templates, setTemplates] = useState<PolicyTemplate[]>([]);
  const [encryptionAvailable, setEncryptionAvailable] = useState(false);

  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [form, setForm] = useState<PolicyForm>(emptyForm);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  const [isCategoryDialogOpen, setIsCategoryDialogOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryDescription, setNewCategoryDescription] = useState('');
  const [creatingCategory, setCreatingCategory] = useState(false);

  const [editingPolicy, setEditingPolicy] = useState<PolicySummary | null>(null);
  const [editForm, setEditForm] = useState<PolicyForm>(emptyForm);
  const [saving, setSaving] = useState(false);

  const [schedulingId, setSchedulingId] = useState<string | null>(null);
  const [scheduledDate, setScheduledDate] = useState('');
  const [scheduling, setScheduling] = useState(false);

  const [historyPolicyId, setHistoryPolicyId] = useState<string | null>(null);

  const [viewingPolicy, setViewingPolicy] = useState<PolicySummary | null>(null);
  const [viewDoc, setViewDoc] = useState<DocumentView>({ kind: 'loading' });

  const [selectedRows, setSelectedRows] = useState<Set<string>>(new Set());
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const [revoking, setRevoking] = useState<{ ackId: string; policyId: string } | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterCategory, setFilterCategory] = useState('all');
  const [filterAckType, setFilterAckType] = useState('all');
  const [policyAckCounts, setPolicyAckCounts] = useState<Record<string, { acknowledged: number; total: number }>>({});

  const [expandedPolicyId, setExpandedPolicyId] = useState<string | null>(null);
  const [expandedBreakdown, setExpandedBreakdown] = useState<Breakdown | null>(null);
  const [expandedBreakdownLoading, setExpandedBreakdownLoading] = useState(false);

  const fail = useCallback((error: unknown, fallback: string) => {
    toast({ title: describeRequestError(error, fallback), variant: 'destructive' });
  }, [toast]);

  const fetchPolicies = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get('/policies');
      setPolicies(Array.isArray(response.data) ? response.data : []);
    } catch (error) {
      fail(error, 'Policies could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [fail]);

  const fetchCategories = useCallback(async () => {
    try {
      const response = await api.get('/policy-categories', { params: { isActive: true } });
      setCategories(Array.isArray(response.data) ? response.data : []);
    } catch (error) {
      setCategories([]);
      toast({
        title: 'Could not load policy categories',
        description: describeRequestError(error, 'You may not have permission to view policy categories.'),
        variant: 'destructive',
      });
    }
  }, [toast]);

  useEffect(() => {
    void fetchPolicies();
    void fetchCategories();
    api.get('/policy-templates', { params: { isActive: true } })
      .then((r) => setTemplates(Array.isArray(r.data) ? r.data : []))
      .catch(() => setTemplates([]));
    api.get('/policies/meta')
      .then((r) => setEncryptionAvailable(!!r.data?.encryptionAvailable))
      .catch(() => setEncryptionAvailable(false));
  }, [fetchPolicies, fetchCategories]);

  const fetchPolicyAckCount = useCallback(async (policyId: string) => {
    try {
      const response = await api.get(`/policy-analytics/${policyId}`);
      setPolicyAckCounts((prev) => ({
        ...prev,
        [policyId]: { acknowledged: response.data.totalAcknowledged, total: response.data.totalTargetedTeamMembers },
      }));
    } catch {
      // Counts are a convenience; the row still shows "—" and the breakdown loads on demand.
    }
  }, []);

  useEffect(() => {
    policies.filter((p) => p.status === 'published').forEach((p) => {
      if (!policyAckCounts[p._id]) void fetchPolicyAckCount(p._id);
    });
  }, [policies, policyAckCounts, fetchPolicyAckCount]);

  const refreshAll = async () => {
    setPolicyAckCounts({});
    await fetchPolicies();
    onDataChange?.();
  };

  const filteredPolicies = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return policies.filter((p) =>
      (!q || `${p.title} ${p.description} ${p.category}`.toLowerCase().includes(q))
      && (filterStatus === 'all' || p.status === filterStatus)
      && (filterCategory === 'all' || p.category === filterCategory)
      && (filterAckType === 'all' || p.acknowledgmentType === filterAckType));
  }, [policies, searchTerm, filterStatus, filterCategory, filterAckType]);

  const validateForm = (f: PolicyForm): string | null => {
    if (!f.title.trim()) return 'Enter a policy title';
    if (!f.description.trim()) return 'Enter a description';
    if (!f.category) return 'Choose a category';
    if (!f.effectiveDate) return 'Choose an effective date';
    if (f.expiryDate && f.expiryDate <= f.effectiveDate) return 'Expiry date must be after the effective date';
    if (f.acknowledgmentType === 'mandatory_grace') {
      const days = Number(f.gracePeriodDays);
      if (!Number.isInteger(days) || days < 1 || days > 365) return 'Grace period must be between 1 and 365 days';
    }
    if (!audienceIsComplete(f.targetAudience)) return 'Finish choosing the target audience';
    return null;
  };

  const handleCreateCategory = async () => {
    if (!newCategoryName.trim()) {
      toast({ title: 'Enter a category name', variant: 'destructive' });
      return;
    }
    setCreatingCategory(true);
    try {
      const response = await api.post('/policy-categories', { name: newCategoryName.trim(), description: newCategoryDescription });
      toast({ title: 'Category created' });
      setIsCategoryDialogOpen(false);
      setNewCategoryName('');
      setNewCategoryDescription('');
      await fetchCategories();
      setForm((f) => ({ ...f, category: response.data.name }));
    } catch (error) {
      fail(error, 'The category could not be created.');
    } finally {
      setCreatingCategory(false);
    }
  };

  const loadTemplate = (template: PolicyTemplate) => {
    const audience = template.defaultTargetAudience;
    setForm((f) => ({
      ...f,
      title: template.name ?? f.title,
      description: template.description ?? f.description,
      category: template.category ?? f.category,
      acknowledgmentType: template.defaultAcknowledgmentType ?? f.acknowledgmentType,
      gracePeriodDays: template.defaultGracePeriodDays?.toString() || '',
      targetAudience: audience?.type
        ? { type: audience.type, departments: audience.departments, roles: audience.roles }
        : f.targetAudience,
    }));
    toast({ title: 'Template loaded' });
  };

  const handleUpload = async () => {
    if (uploading) return;
    if (!selectedFile) {
      toast({ title: 'Choose a file to upload', variant: 'destructive' });
      return;
    }
    const problem = validateForm(form);
    if (problem) {
      toast({ title: problem, variant: 'destructive' });
      return;
    }

    const body = new FormData();
    body.append('file', selectedFile);
    body.append('title', form.title.trim());
    body.append('description', form.description.trim());
    body.append('category', form.category);
    body.append('version', form.version.trim() || '1.0');
    body.append('acknowledgmentType', form.acknowledgmentType);
    body.append('isMandatory', String(form.acknowledgmentType !== 'optional'));
    if (form.acknowledgmentType === 'mandatory_grace') body.append('gracePeriodDays', form.gracePeriodDays);
    body.append('targetAudience', JSON.stringify(audiencePayload(form.targetAudience)));
    body.append('effectiveDate', form.effectiveDate);
    if (form.expiryDate) body.append('expiryDate', form.expiryDate);
    body.append('requiresOtp', String(form.requiresOtp));
    body.append('isEncrypted', String(encryptionAvailable && form.isEncrypted));

    setUploading(true);
    try {
      await api.post('/policies', body);
      toast({ title: 'Policy uploaded as a draft' });
      setIsUploadOpen(false);
      setForm(emptyForm());
      setSelectedFile(null);
      await refreshAll();
    } catch (error) {
      fail(error, 'The policy could not be uploaded.');
    } finally {
      setUploading(false);
    }
  };

  const openEdit = (policy: PolicySummary) => {
    setEditingPolicy(policy);
    setEditForm({
      title: policy.title,
      description: policy.description,
      category: policy.category,
      version: policy.version,
      acknowledgmentType: policy.acknowledgmentType,
      gracePeriodDays: policy.gracePeriodDays?.toString() || '',
      effectiveDate: toDateInput(policy.effectiveDate),
      expiryDate: toDateInput(policy.expiryDate),
      requiresOtp: !!policy.requiresOtp,
      isEncrypted: !!policy.isEncrypted,
      targetAudience: policy.targetAudience ?? { type: 'all' },
    });
  };

  const handleEditSubmit = async () => {
    if (!editingPolicy || saving) return;
    const problem = validateForm(editForm);
    if (problem) {
      toast({ title: problem, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      await api.put(`/policies/${editingPolicy._id}`, {
        title: editForm.title.trim(),
        description: editForm.description.trim(),
        category: editForm.category,
        ...(editingPolicy.status === 'draft' ? { version: editForm.version.trim() } : {}),
        acknowledgmentType: editForm.acknowledgmentType,
        isMandatory: editForm.acknowledgmentType !== 'optional',
        ...(editForm.acknowledgmentType === 'mandatory_grace' ? { gracePeriodDays: Number(editForm.gracePeriodDays) } : {}),
        effectiveDate: editForm.effectiveDate,
        expiryDate: editForm.expiryDate || null,
        requiresOtp: editForm.requiresOtp,
        targetAudience: audiencePayload(editForm.targetAudience),
      });
      toast({ title: 'Policy updated' });
      setEditingPolicy(null);
      await refreshAll();
    } catch (error) {
      fail(error, 'The policy could not be updated.');
    } finally {
      setSaving(false);
    }
  };

  const handleSchedule = async () => {
    if (!schedulingId || scheduling) return;
    if (!scheduledDate) {
      toast({ title: 'Choose a date and time', variant: 'destructive' });
      return;
    }
    // The picker shows wall-clock time in the organisation's zone, not the browser's.
    const [day, time] = scheduledDate.split('T');
    const publishAt = zonedInputToDate(day ?? '', time ?? '');
    if (!publishAt) {
      toast({ title: 'Choose a valid date and time', variant: 'destructive' });
      return;
    }
    setScheduling(true);
    try {
      await api.patch(`/policies/${schedulingId}/schedule`, { scheduledDate: publishAt.toISOString() });
      toast({ title: 'Policy scheduled' });
      setSchedulingId(null);
      setScheduledDate('');
      await refreshAll();
    } catch (error) {
      fail(error, 'The policy could not be scheduled.');
    } finally {
      setScheduling(false);
    }
  };

  /** Runs one request per id; reports how many failed and why (first reason). */
  const runForEach = async (ids: string[], request: (id: string) => Promise<unknown>, done: string, failed: string) => {
    const results = await Promise.allSettled(ids.map(request));
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (rejected.length === 0) {
      toast({ title: done });
    } else {
      toast({
        title: `${failed} (${rejected.length} of ${ids.length})`,
        description: describeRequestError(rejected[0].reason, ''),
        variant: 'destructive',
      });
    }
    setSelectedRows(new Set());
    await refreshAll();
  };

  const confirmCopy = (c: PendingConfirm) => {
    const n = c.ids.length;
    const noun = n === 1 ? 'this policy' : `${n} policies`;
    switch (c.kind) {
      case 'publish':
        return { title: `Publish ${noun}?`, description: 'Targeted team members are notified and asked to acknowledge.', confirmLabel: 'Publish', destructive: false };
      case 'archive':
        return { title: `Archive ${noun}?`, description: 'Archived policies stop counting for compliance and no longer appear to team members. Signatures are kept.', confirmLabel: 'Archive', destructive: false };
      case 'unschedule':
        return { title: 'Cancel the scheduled publish?', description: 'The policy goes back to draft.', confirmLabel: 'Back to draft', destructive: false };
      default:
        return { title: `Delete ${noun}?`, description: 'This cannot be undone. Policies with signatures on record cannot be deleted; archive them instead.', confirmLabel: 'Delete', destructive: true };
    }
  };

  const runConfirmed = async (c: PendingConfirm) => {
    switch (c.kind) {
      case 'publish':
        return runForEach(c.ids, (id) => api.patch(`/policies/${id}/publish`), 'Published', 'Some policies could not be published');
      case 'archive':
        return runForEach(c.ids, (id) => api.put(`/policies/${id}`, { status: 'archived' }), 'Archived', 'Some policies could not be archived');
      case 'unschedule':
        return runForEach(c.ids, (id) => api.put(`/policies/${id}`, { status: 'draft' }), 'Moved back to draft', 'The schedule could not be cancelled');
      default:
        return runForEach(c.ids, (id) => api.delete(`/policies/${id}`), 'Deleted', 'Some policies could not be deleted');
    }
  };

  const selectedOfStatus = (...statuses: PolicySummary['status'][]) =>
    [...selectedRows].filter((id) => statuses.includes(policies.find((p) => p._id === id)?.status as PolicySummary['status']));

  const askBulk = (kind: PendingConfirm['kind'], ids: string[], emptyMessage: string) => {
    if (!ids.length) {
      toast({ title: emptyMessage, variant: 'destructive' });
      return;
    }
    setPendingConfirm({ kind, ids });
  };

  const loadBreakdown = async (policyId: string) => {
    setExpandedBreakdownLoading(true);
    try {
      const response = await api.get(`/policy-acknowledgments/breakdown/${policyId}`);
      setExpandedBreakdown(response.data);
    } catch (error) {
      setExpandedBreakdown(null);
      fail(error, 'Signatures could not be loaded.');
    } finally {
      setExpandedBreakdownLoading(false);
    }
  };

  const toggleExpandPolicy = (policyId: string) => {
    if (expandedPolicyId === policyId) {
      setExpandedPolicyId(null);
      setExpandedBreakdown(null);
      return;
    }
    setExpandedPolicyId(policyId);
    setExpandedBreakdown(null);
    void loadBreakdown(policyId);
  };

  const handleRevoke = async (reason: string) => {
    if (!revoking) return false;
    try {
      await api.patch(`/policy-acknowledgments/${revoking.ackId}/revoke`, { reason });
      toast({ title: 'Signature revoked', description: 'The team member will be asked to sign again.' });
      await loadBreakdown(revoking.policyId);
      setPolicyAckCounts((prev) => {
        const next = { ...prev };
        delete next[revoking.policyId];
        return next;
      });
      return true;
    } catch (error) {
      fail(error, 'The signature could not be revoked.');
      return false;
    }
  };

  const exportBreakdownCsv = (policy: PolicySummary, breakdown: Breakdown) => {
    const rows = [
      ...breakdown.acknowledged.map((a) => ({
        name: `${a.teamMember?.firstName ?? ''} ${a.teamMember?.lastName ?? ''}`.trim(),
        id: a.teamMember?.teamMemberId ?? '',
        email: a.teamMember?.email ?? '',
        status: 'Acknowledged',
        at: formatDateTime(a.acknowledgedAt),
        version: a.policyVersion ?? '',
        method: a.verificationMethod ?? '',
        signature: a.signature ?? '',
      })),
      ...breakdown.pending.map((p) => ({
        name: `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim(),
        id: p.teamMemberId ?? '',
        email: p.email ?? '',
        status: 'Pending',
        at: '',
        version: '',
        method: '',
        signature: '',
      })),
    ];
    downloadCsv(toCsv(rows, [
      ['Name', (r) => r.name],
      ['Team Member ID', (r) => r.id],
      ['Email', (r) => r.email],
      ['Status', (r) => r.status],
      ['Acknowledged At', (r) => r.at],
      ['Version', (r) => r.version],
      ['Verification Method', (r) => r.method],
      ['Signature', (r) => r.signature],
    ]), `acknowledgments-${policy.title.replace(/[^\w-]+/g, '_')}`);
  };

  const openView = async (policy: PolicySummary) => {
    setViewingPolicy(policy);
    if (!policy.fileName) {
      setViewDoc({ kind: 'other' });
      return;
    }
    setViewDoc({ kind: 'loading' });
    try {
      const blob = await fetchPolicyBlob(policy._id);
      if (policy.mimeType === 'application/pdf') setViewDoc({ kind: 'pdf', url: URL.createObjectURL(blob) });
      else if (policy.mimeType === 'text/plain') setViewDoc({ kind: 'text', text: await blob.text() });
      else setViewDoc({ kind: 'other' });
    } catch (error) {
      setViewDoc({ kind: 'error', message: describeRequestError(error, 'The document could not be loaded.') });
    }
  };

  const closeView = () => {
    if (viewDoc.kind === 'pdf') URL.revokeObjectURL(viewDoc.url);
    setViewingPolicy(null);
  };

  const handleDownload = async (policy: PolicySummary) => {
    try {
      await downloadPolicyFile(policy._id, policy.fileName || `${policy.title}.pdf`);
    } catch (error) {
      fail(error, 'The document could not be downloaded.');
    }
  };

  const toggleRow = (id: string) => {
    setSelectedRows((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllRows = () => {
    setSelectedRows(selectedRows.size === filteredPolicies.length ? new Set() : new Set(filteredPolicies.map((p) => p._id)));
  };

  const getStatusBadge = (policy: PolicySummary) => {
    if (policy.status === 'scheduled') return <Badge variant="secondary">Scheduled {formatDate(policy.effectiveDate)}</Badge>;
    const variants: Record<string, 'secondary' | 'default' | 'outline'> = { draft: 'secondary', published: 'default', archived: 'outline' };
    return <Badge variant={variants[policy.status] ?? 'outline'} className="capitalize">{policy.status}</Badge>;
  };

  const getAckTypeBadge = (type: AckType, graceDays?: number) => {
    if (type === 'mandatory_immediate') return <Badge variant="destructive">Immediate</Badge>;
    if (type === 'mandatory_grace') return <Badge variant="default">Grace ({graceDays}d)</Badge>;
    return <Badge variant="outline">Optional</Badge>;
  };

  const thirtyDaysFromNow = new Date();
  thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30);
  const isExpiringSoon = (p: PolicySummary) =>
    p.status === 'published' && !!p.expiryDate && new Date(p.expiryDate) <= thirtyDaysFromNow && new Date(p.expiryDate) >= new Date();
  const expiring = policies.filter(isExpiringSoon);
  const confirmText = pendingConfirm ? confirmCopy(pendingConfirm) : null;

  return (
    <>
      <Card className="mt-4">
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle>Policy Management</CardTitle>
          <Button onClick={() => setIsUploadOpen(true)}>
            <Upload className="h-4 w-4 mr-2" />
            Upload policy
          </Button>
        </CardHeader>

        <CardContent>
          {expiring.length > 0 && (
            <div className="mb-4 p-3 border border-warning bg-warning-subtle rounded-lg flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 text-warning shrink-0 mt-0.5" />
              <p className="text-sm text-warning">
                <span className="font-medium">{expiring.length} polic{expiring.length === 1 ? 'y' : 'ies'} expiring within 30 days: </span>
                {expiring.map((p) => `${p.title} (${formatDate(p.expiryDate)})`).join(', ')}
              </p>
            </div>
          )}

          <div className="mb-6 space-y-4">
            <div>
              <Label htmlFor="policy-search">Search</Label>
              <div className="relative">
                <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input id="policy-search" placeholder="Search by title, description, or category..." value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)} className="pl-8" />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <Label htmlFor="policy-filter-status">Status</Label>
                <Select value={filterStatus} onValueChange={setFilterStatus}>
                  <SelectTrigger id="policy-filter-status"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All statuses</SelectItem>
                    <SelectItem value="draft">Draft</SelectItem>
                    <SelectItem value="scheduled">Scheduled</SelectItem>
                    <SelectItem value="published">Published</SelectItem>
                    <SelectItem value="archived">Archived</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="policy-filter-category">Category</Label>
                <Select value={filterCategory} onValueChange={setFilterCategory}>
                  <SelectTrigger id="policy-filter-category"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All categories</SelectItem>
                    {categories.map((cat) => <SelectItem key={cat._id} value={cat.name}>{cat.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="policy-filter-ack-type">Acknowledgment type</Label>
                <Select value={filterAckType} onValueChange={setFilterAckType}>
                  <SelectTrigger id="policy-filter-ack-type"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All types</SelectItem>
                    <SelectItem value="mandatory_immediate">Mandatory immediate</SelectItem>
                    <SelectItem value="mandatory_grace">Mandatory grace</SelectItem>
                    <SelectItem value="optional">Optional</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex justify-between items-center">
              <p className="text-sm text-muted-foreground">Showing {filteredPolicies.length} of {policies.length} policies</p>
              {(searchTerm || filterStatus !== 'all' || filterCategory !== 'all' || filterAckType !== 'all') && (
                <Button variant="ghost" size="sm" onClick={() => {
                  setSearchTerm(''); setFilterStatus('all'); setFilterCategory('all'); setFilterAckType('all');
                }}>
                  Clear filters
                </Button>
              )}
            </div>
          </div>

          {selectedRows.size > 0 && (
            <div className="flex flex-wrap items-center gap-2 p-3 bg-muted rounded-lg mb-3">
              <span className="text-sm font-medium">{selectedRows.size} selected</span>
              <div className="flex flex-wrap gap-2 ml-auto">
                <Button size="sm" variant="outline" onClick={() => askBulk('publish', selectedOfStatus('draft', 'scheduled'), 'No draft or scheduled policies selected')}>
                  <CheckCircle className="h-3 w-3 mr-1" />Publish drafts
                </Button>
                <Button size="sm" variant="outline" onClick={() => askBulk('archive', selectedOfStatus('published'), 'No published policies selected')}>
                  <Archive className="h-3 w-3 mr-1" />Archive published
                </Button>
                <Button size="sm" variant="destructive" onClick={() => askBulk('delete', [...selectedRows], 'Nothing selected')}>
                  <Trash2 className="h-3 w-3 mr-1" />Delete selected
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSelectedRows(new Set())}>Clear</Button>
              </div>
            </div>
          )}

          <div className="rounded-md border border-border overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    <input type="checkbox" className="h-4 w-4" aria-label="Select all policies"
                      checked={selectedRows.size === filteredPolicies.length && filteredPolicies.length > 0}
                      onChange={toggleAllRows} />
                  </TableHead>
                  <TableHead>Title</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Version</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Acknowledged</TableHead>
                  <TableHead>Effective</TableHead>
                  <TableHead>Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  [...Array(3)].map((_, i) => (
                    <TableRow key={i}>
                      {[...Array(9)].map((__, j) => (
                        <TableCell key={j}><div className="h-4 bg-muted animate-pulse rounded" /></TableCell>
                      ))}
                    </TableRow>
                  ))
                ) : filteredPolicies.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={9} className="text-center py-8 text-muted-foreground">No policies found</TableCell>
                  </TableRow>
                ) : (
                  filteredPolicies.map((policy) => {
                    const ackCount = policyAckCounts[policy._id];
                    return (
                      <React.Fragment key={policy._id}>
                        <TableRow className={selectedRows.has(policy._id) ? 'bg-muted/50' : ''}>
                          <TableCell>
                            <input type="checkbox" className="h-4 w-4" aria-label={`Select ${policy.title}`}
                              checked={selectedRows.has(policy._id)} onChange={() => toggleRow(policy._id)} />
                          </TableCell>
                          <TableCell className="font-medium">
                            <div className="flex items-center gap-2">
                              {policy.isEncrypted && <Lock className="h-3 w-3 text-warning" aria-label="Encrypted" />}
                              {policy.requiresOtp && <Mail className="h-3 w-3 text-info" aria-label="Email code required" />}
                              {isExpiringSoon(policy) && <AlertTriangle className="h-3 w-3 text-warning" aria-label="Expiring soon" />}
                              <span>{policy.title}</span>
                            </div>
                            <p className="text-xs text-muted-foreground font-normal">{describeAudience(policy.targetAudience)}</p>
                          </TableCell>
                          <TableCell>{policy.category}</TableCell>
                          <TableCell>{policy.version}</TableCell>
                          <TableCell>{getAckTypeBadge(policy.acknowledgmentType, policy.gracePeriodDays)}</TableCell>
                          <TableCell>{getStatusBadge(policy)}</TableCell>
                          <TableCell>
                            {policy.status === 'published' ? (
                              <button className="flex items-center gap-1 text-sm hover:underline" onClick={() => toggleExpandPolicy(policy._id)}
                                aria-expanded={expandedPolicyId === policy._id} aria-label="Show signatures">
                                <Users className="h-3 w-3 text-muted-foreground" />
                                {ackCount ? (
                                  <>
                                    <span className="text-success font-medium">{ackCount.acknowledged}</span>
                                    <span className="text-muted-foreground">/ {ackCount.total}</span>
                                  </>
                                ) : <span className="text-muted-foreground">View</span>}
                                <ChevronDown className={`h-3 w-3 transition-transform ${expandedPolicyId === policy._id ? 'rotate-180' : ''}`} />
                              </button>
                            ) : (
                              <span className="text-muted-foreground text-sm">—</span>
                            )}
                          </TableCell>
                          <TableCell>{formatDate(policy.effectiveDate)}</TableCell>
                          <TableCell>
                            <div className="flex flex-wrap gap-1">
                              {policy.status !== 'archived' && (
                                <Button size="sm" variant="outline" aria-label="Edit policy" title="Edit" onClick={() => openEdit(policy)}>
                                  <Edit className="h-3 w-3" />
                                </Button>
                              )}
                              {(policy.status === 'draft' || policy.status === 'scheduled') && (
                                <Button size="sm" variant="outline" onClick={() => setPendingConfirm({ kind: 'publish', ids: [policy._id] })}>
                                  <CheckCircle className="h-3 w-3 mr-1" />{policy.status === 'scheduled' ? 'Publish now' : 'Publish'}
                                </Button>
                              )}
                              {policy.status === 'draft' && (
                                <Button size="sm" variant="outline" aria-label="Schedule publish" title="Schedule publish"
                                  onClick={() => { setSchedulingId(policy._id); setScheduledDate(''); }}>
                                  <Calendar className="h-3 w-3" />
                                </Button>
                              )}
                              {policy.status === 'scheduled' && (
                                <Button size="sm" variant="outline" onClick={() => setPendingConfirm({ kind: 'unschedule', ids: [policy._id] })}>
                                  Unschedule
                                </Button>
                              )}
                              {policy.status === 'published' && (
                                <Button size="sm" variant="outline" aria-label="Archive policy" title="Archive"
                                  onClick={() => setPendingConfirm({ kind: 'archive', ids: [policy._id] })}>
                                  <Archive className="h-3 w-3" />
                                </Button>
                              )}
                              {policy.status === 'archived' && (
                                <Button size="sm" variant="outline" onClick={() => setPendingConfirm({ kind: 'publish', ids: [policy._id] })}>
                                  <RotateCcw className="h-3 w-3 mr-1" />Republish
                                </Button>
                              )}
                              <Button size="sm" variant="ghost" aria-label="Version history" title="Version history" onClick={() => setHistoryPolicyId(policy._id)}>
                                <History className="h-3 w-3" />
                              </Button>
                              <Button size="sm" variant="ghost" aria-label="View document" title="View document" onClick={() => void openView(policy)}>
                                <Eye className="h-3 w-3" />
                              </Button>
                              <Button size="sm" variant="ghost" aria-label="Download document" title="Download document" onClick={() => void handleDownload(policy)}>
                                <Download className="h-3 w-3" />
                              </Button>
                              <Button size="sm" variant="ghost" aria-label="Delete policy" title="Delete"
                                onClick={() => setPendingConfirm({ kind: 'delete', ids: [policy._id] })}>
                                <Trash2 className="h-3 w-3 text-error" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                        {expandedPolicyId === policy._id && (
                          <TableRow>
                            <TableCell colSpan={9} className="bg-muted/30 p-0">
                              <div className="p-4">
                                {expandedBreakdownLoading ? (
                                  <div className="space-y-2">
                                    {[...Array(2)].map((_, i) => <div key={i} className="h-12 bg-muted animate-pulse rounded" />)}
                                  </div>
                                ) : expandedBreakdown ? (
                                  <div className="space-y-3">
                                    <div className="flex flex-wrap items-center gap-4 text-sm">
                                      <span className="text-success font-medium">{expandedBreakdown.acknowledged.length} signed</span>
                                      <span className="text-error font-medium">{expandedBreakdown.pending.length} pending</span>
                                      <span>{expandedBreakdown.total} targeted</span>
                                      <Button size="sm" variant="outline" className="ml-auto" onClick={() => exportBreakdownCsv(policy, expandedBreakdown)}>
                                        <Download className="h-3 w-3 mr-1" />Export CSV
                                      </Button>
                                    </div>
                                    {expandedBreakdown.acknowledged.length > 0 && (
                                      <div className="grid gap-2 md:grid-cols-2">
                                        {expandedBreakdown.acknowledged.map((a) => (
                                          <div key={a._id} className="rounded-lg border border-border bg-card p-3 space-y-1.5 text-sm">
                                            <div className="flex items-start justify-between gap-2">
                                              <div>
                                                <p className="font-medium">
                                                  {a.teamMember?.firstName} {a.teamMember?.lastName}
                                                  <span className="ml-1 text-xs text-muted-foreground font-normal">({a.teamMember?.teamMemberId})</span>
                                                </p>
                                                <p className="text-xs text-muted-foreground">{a.teamMember?.email}</p>
                                              </div>
                                              <Badge variant="outline" className="text-xs shrink-0">
                                                {a.verificationMethod === 'otp' ? 'Email code' : 'Signature'}
                                              </Badge>
                                            </div>
                                            <div className="rounded border border-border bg-muted/30 px-2 py-1.5 text-xs font-medium text-muted-foreground">
                                              &quot;{a.signature}&quot;
                                            </div>
                                            <div className="flex items-center justify-between">
                                              <p className="text-xs text-muted-foreground">
                                                v{a.policyVersion} · {formatDateTime(a.acknowledgedAt)}
                                              </p>
                                              <Button size="sm" variant="destructive" className="h-6 text-xs px-2"
                                                onClick={() => setRevoking({ ackId: a._id, policyId: policy._id })}>
                                                Revoke
                                              </Button>
                                            </div>
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                    {expandedBreakdown.pending.length > 0 && (
                                      <div className="space-y-1">
                                        <p className="text-xs font-semibold text-error uppercase tracking-wide">Not yet signed</p>
                                        <div className="flex flex-wrap gap-2">
                                          {expandedBreakdown.pending.map((e) => (
                                            <span key={e._id} className="text-xs bg-error-subtle text-error border border-error rounded px-2 py-1">
                                              {e.firstName} {e.lastName}
                                            </span>
                                          ))}
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <p className="text-sm text-muted-foreground">Signatures could not be loaded.</p>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Upload */}
      <Dialog open={isUploadOpen} onOpenChange={(open) => !uploading && setIsUploadOpen(open)}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Upload new policy</DialogTitle></DialogHeader>
          <div className="space-y-4">
            {templates.length > 0 && (
              <div>
                <Label htmlFor="policy-template">Load from template (optional)</Label>
                <Select onValueChange={(value) => {
                  const template = templates.find((t) => t._id === value);
                  if (template) loadTemplate(template);
                }}>
                  <SelectTrigger id="policy-template"><SelectValue placeholder="Select a template" /></SelectTrigger>
                  <SelectContent>
                    {templates.map((t) => <SelectItem key={t._id} value={t._id}>{t.name} - {t.category}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}

            <PolicyFields form={form} setForm={setForm} categories={categories} versionEditable
              onAddCategory={() => setIsCategoryDialogOpen(true)} />

            {encryptionAvailable && (
              <label htmlFor="policy-encrypt" className="flex items-start gap-2 cursor-pointer">
                <input id="policy-encrypt" type="checkbox" className="h-4 w-4 mt-0.5" checked={form.isEncrypted}
                  onChange={(e) => setForm({ ...form, isEncrypted: e.target.checked })} />
                <span className="text-sm">
                  <span className="flex items-center gap-2 font-medium"><Lock className="h-4 w-4" />Encrypt the document at rest</span>
                  <span className="block text-xs text-muted-foreground">For sensitive documents. Later versions are encrypted too.</span>
                </span>
              </label>
            )}

            <div>
              <Label htmlFor="policy-file">Document (PDF, DOC, DOCX or TXT, up to 8 MB) *</Label>
              <Input id="policy-file" type="file" accept=".pdf,.doc,.docx,.txt"
                onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)} />
              {selectedFile && <p className="text-sm text-muted-foreground mt-1">{selectedFile.name}</p>}
            </div>

            <Button onClick={handleUpload} className="w-full" disabled={uploading}>
              <Upload className="h-4 w-4 mr-2" />
              {uploading ? 'Uploading...' : 'Upload as draft'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Quick category */}
      <Dialog open={isCategoryDialogOpen} onOpenChange={setIsCategoryDialogOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Create category</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="new-category-name">Category name *</Label>
              <Input id="new-category-name" value={newCategoryName} maxLength={100}
                onChange={(e) => setNewCategoryName(e.target.value)} placeholder="e.g., HR, IT, Security" />
            </div>
            <div>
              <Label htmlFor="new-category-description">Description (optional)</Label>
              <Textarea id="new-category-description" value={newCategoryDescription} rows={3}
                onChange={(e) => setNewCategoryDescription(e.target.value)} />
            </div>
            <div className="flex gap-2">
              <Button onClick={handleCreateCategory} className="flex-1" disabled={creatingCategory}>
                {creatingCategory ? 'Creating...' : 'Create category'}
              </Button>
              <Button variant="outline" onClick={() => setIsCategoryDialogOpen(false)}>Cancel</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Schedule */}
      <Dialog open={!!schedulingId} onOpenChange={(open) => !open && !scheduling && setSchedulingId(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Schedule publishing</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="policy-schedule">Publish on</Label>
              <Input id="policy-schedule" type="datetime-local" value={scheduledDate} onChange={(e) => setScheduledDate(e.target.value)} />
              <p className="text-xs text-muted-foreground mt-1">
                The policy becomes effective and is published automatically at this time (checked hourly).
              </p>
            </div>
            <div className="flex gap-2">
              <Button onClick={handleSchedule} className="flex-1" disabled={scheduling}>{scheduling ? 'Scheduling...' : 'Schedule'}</Button>
              <Button variant="outline" onClick={() => setSchedulingId(null)} disabled={scheduling}>Cancel</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Version history */}
      <Dialog open={!!historyPolicyId} onOpenChange={(open) => !open && setHistoryPolicyId(null)}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Version history</DialogTitle></DialogHeader>
          {historyPolicyId && (
            <PolicyVersionHistory
              policyId={historyPolicyId}
              canAddVersion={policies.find((p) => p._id === historyPolicyId)?.status !== 'archived'}
              onChanged={refreshAll}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Edit */}
      <Dialog open={!!editingPolicy} onOpenChange={(open) => !open && !saving && setEditingPolicy(null)}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Edit policy</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <PolicyFields form={editForm} setForm={setEditForm} categories={categories}
              versionEditable={editingPolicy?.status === 'draft'} />
            {editingPolicy?.status === 'published' && (
              <p className="text-xs text-muted-foreground">
                Changes apply immediately. People newly included in the audience see the policy in My Policies and get the usual reminders if it is mandatory; to change the document, upload a new version.
              </p>
            )}
            <div className="flex gap-2">
              <Button onClick={handleEditSubmit} className="flex-1" disabled={saving}>{saving ? 'Saving...' : 'Save changes'}</Button>
              <Button variant="outline" onClick={() => setEditingPolicy(null)} disabled={saving}>Cancel</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* View */}
      <Dialog open={!!viewingPolicy} onOpenChange={(open) => { if (!open) closeView(); }}>
        <DialogContent className="max-w-4xl h-[90vh] flex flex-col p-0">
          <DialogHeader className="px-6 pt-6 pb-4 border-b border-border shrink-0">
            <DialogTitle>{viewingPolicy?.title}</DialogTitle>
            <div className="flex flex-wrap gap-3 text-sm text-muted-foreground mt-1">
              <span>{viewingPolicy?.category}</span>
              <span>v{viewingPolicy?.version}</span>
              <span>Effective {formatDate(viewingPolicy?.effectiveDate)}</span>
            </div>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
            <div className="bg-muted/40 rounded-lg p-4">
              <p className="text-sm font-medium mb-1">Description</p>
              <p className="text-sm text-muted-foreground whitespace-pre-wrap">{viewingPolicy?.description}</p>
            </div>
            {viewDoc.kind === 'loading' && <p className="text-sm text-muted-foreground">Loading document...</p>}
            {viewDoc.kind === 'error' && <p className="text-sm text-error">{viewDoc.message}</p>}
            {viewDoc.kind === 'pdf' && (
              <iframe src={viewDoc.url} className="w-full rounded border border-border" style={{ height: '65vh' }}
                title={viewingPolicy?.fileName || 'Policy document'} />
            )}
            {viewDoc.kind === 'text' && <pre className="text-sm whitespace-pre-wrap font-sans bg-muted/40 rounded p-4">{viewDoc.text}</pre>}
            {viewDoc.kind === 'other' && viewingPolicy && (
              <div className="bg-info-subtle border border-info rounded-lg p-4 flex flex-col sm:flex-row sm:items-center gap-3">
                <p className="text-sm text-info flex-1">{viewingPolicy.fileName} cannot be previewed here.</p>
                <Button size="sm" variant="outline" onClick={() => void handleDownload(viewingPolicy)}>
                  <Download className="h-4 w-4 mr-2" />Download
                </Button>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {confirmText && pendingConfirm && (
        <ConfirmActionDialog
          open
          onOpenChange={(open) => !open && setPendingConfirm(null)}
          title={confirmText.title}
          description={confirmText.description}
          confirmLabel={confirmText.confirmLabel}
          destructive={confirmText.destructive}
          onConfirm={() => runConfirmed(pendingConfirm)}
        />
      )}

      <ReasonActionDialog
        open={!!revoking}
        onOpenChange={(open) => !open && setRevoking(null)}
        title="Revoke this signature?"
        description="The acknowledgment stays on record as revoked and the team member is asked to sign again."
        reasonLabel="Reason for revoking"
        confirmLabel="Revoke"
        destructive
        onConfirm={handleRevoke}
      />
    </>
  );
}
