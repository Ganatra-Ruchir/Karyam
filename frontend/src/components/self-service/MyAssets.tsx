"use client";

import React, { useState, useEffect, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Laptop, Smartphone, Monitor, Keyboard, Mouse, Package, Loader2, Plus, Pencil, Trash2 } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { IconButton } from '@/components/ui/icon-button';
import { SubmitButton } from '@/components/ui/submit-button';
import { TeamMemberPicker } from '@/components/hr/TeamMemberPicker';
import selfServiceAPI from '@/lib/api/selfServiceAPI';
import { usePermissions } from '@/contexts/PermissionContext';
import { describeRequestError } from '@/lib/api/requestError';
import { formatDate, todayInputValue, toDateInputValue } from '@/lib/format';

interface Asset {
  _id: string;
  teamMember?: { _id: string; firstName?: string; lastName?: string } | string;
  assetType: string;
  assetName: string;
  serialNumber?: string;
  assignedDate: string;
  returnDate?: string;
  status: string;
  condition: string;
  notes?: string;
}

// Mirrors the enums on the Asset schema: the form can only offer what the
// server will store.
const ASSET_TYPES = ['laptop', 'phone', 'tablet', 'monitor', 'keyboard', 'mouse', 'other'];
const ASSET_STATUSES = ['assigned', 'returned', 'damaged', 'lost'];
const ASSET_CONDITIONS = ['new', 'good', 'fair', 'poor'];

const assetIcons: Record<string, React.ReactNode> = {
  laptop: <Laptop className="h-5 w-5" />,
  phone: <Smartphone className="h-5 w-5" />,
  monitor: <Monitor className="h-5 w-5" />,
  keyboard: <Keyboard className="h-5 w-5" />,
  mouse: <Mouse className="h-5 w-5" />,
};

const statusColors: Record<string, string> = {
  assigned: 'bg-success-subtle text-success',
  returned: 'bg-muted text-muted-foreground',
  damaged: 'bg-error-subtle text-error',
  lost: 'bg-warning-subtle text-warning',
};

const conditionColors: Record<string, string> = {
  new: 'bg-info-subtle text-info',
  good: 'bg-success-subtle text-success',
  fair: 'bg-warning-subtle text-warning',
  poor: 'bg-error-subtle text-error',
};

const emptyForm = {
  teamMember: '',
  assetType: 'laptop',
  assetName: '',
  serialNumber: '',
  assignedDate: '',
  returnDate: '',
  status: 'assigned',
  condition: 'good',
  notes: '',
};

const memberIdOf = (asset: Asset): string =>
  typeof asset.teamMember === 'string' ? asset.teamMember : asset.teamMember?._id ?? '';

const MyAssets: React.FC = () => {
  const { hasPermission } = usePermissions();
  const confirm = useConfirm();
  // The report limits asset management to Admin, Finance and HR. Those are
  // grants rather than role labels here, so gate on the grant: whoever holds it
  // manages assets, and the server enforces the same three permissions.
  const canCreate = hasPermission('create_asset');
  const canUpdate = hasPermission('update_asset');
  const canDelete = hasPermission('delete_asset');
  const canManage = canCreate || canUpdate || canDelete;

  const [assets, setAssets] = useState<Asset[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Asset | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  const fetchAssets = useCallback(async () => {
    try {
      setLoading(true);
      const data = await selfServiceAPI.getAssets();
      setAssets(Array.isArray(data) ? data : []);
    } catch (error) {
      toast({
        title: 'Error',
        description: describeRequestError(error, 'Failed to load assets'),
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchAssets(); }, [fetchAssets]);

  const openCreate = () => {
    setEditing(null);
    setForm({ ...emptyForm, assignedDate: todayInputValue() });
    setDialogOpen(true);
  };

  const openEdit = (asset: Asset) => {
    setEditing(asset);
    setForm({
      teamMember: memberIdOf(asset),
      assetType: asset.assetType,
      assetName: asset.assetName,
      serialNumber: asset.serialNumber ?? '',
      assignedDate: asset.assignedDate ? toDateInputValue(asset.assignedDate) : '',
      returnDate: asset.returnDate ? toDateInputValue(asset.returnDate) : '',
      status: asset.status,
      condition: asset.condition,
      notes: asset.notes ?? '',
    });
    setDialogOpen(true);
  };

  const save = async () => {
    if (!form.teamMember || !form.assetName.trim() || !form.assignedDate) {
      toast({
        title: 'Incomplete',
        description: 'An asset needs a holder, a name and an assigned date.',
        variant: 'destructive',
      });
      return;
    }
    setSaving(true);
    try {
      // An empty return date means "still held"; send nothing rather than an
      // empty string, which Mongoose would reject as a Date.
      const payload: Record<string, unknown> = {
        teamMember: form.teamMember,
        assetType: form.assetType,
        assetName: form.assetName.trim(),
        serialNumber: form.serialNumber.trim() || undefined,
        assignedDate: form.assignedDate,
        returnDate: form.returnDate || undefined,
        status: form.status,
        condition: form.condition,
        notes: form.notes.trim() || undefined,
      };
      if (editing) {
        await selfServiceAPI.updateAsset(editing._id, payload);
        toast({ title: 'Asset updated', description: form.assetName });
      } else {
        await selfServiceAPI.createAsset(payload);
        toast({ title: 'Asset created', description: form.assetName });
      }
      setDialogOpen(false);
      await fetchAssets();
    } catch (error) {
      toast({
        title: editing ? 'Could not update the asset' : 'Could not create the asset',
        description: describeRequestError(error, 'The asset was not saved'),
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (asset: Asset) => {
    const ok = await confirm({
      title: `Delete "${asset.assetName}"?`,
      description: 'This removes the record permanently.',
      destructive: true,
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    try {
      await selfServiceAPI.deleteAsset(asset._id);
      toast({ title: 'Asset deleted', description: asset.assetName });
      await fetchAssets();
    } catch (error) {
      toast({
        title: 'Could not delete the asset',
        description: describeRequestError(error, 'The asset was not deleted'),
        variant: 'destructive',
      });
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <Laptop className="h-5 w-5" />
            {canManage ? 'Assets' : 'My Assets'}
          </span>
          {canCreate && (
            <Button size="sm" onClick={openCreate}>
              <Plus className="h-4 w-4 mr-2" />
              Add Asset
            </Button>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : assets.length === 0 ? (
          <p className="text-center text-muted-foreground py-8">
            {canManage ? 'No assets recorded yet' : 'No assets assigned to you'}
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {assets.map((asset) => (
              <Card key={asset._id}>
                <CardContent className="p-4">
                  <div className="flex items-start gap-3">
                    <div className="p-2 bg-info-subtle rounded-lg text-info shrink-0">
                      {assetIcons[asset.assetType] ?? <Package className="h-5 w-5" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <h3 className="font-semibold capitalize">{asset.assetType}</h3>
                        <Badge className={statusColors[asset.status] ?? 'bg-muted text-muted-foreground'}>
                          {asset.status}
                        </Badge>
                      </div>
                      <p className="text-sm font-medium mb-1 truncate">{asset.assetName}</p>
                      {asset.serialNumber && (
                        <p className="text-xs text-muted-foreground mb-2">S/N: {asset.serialNumber}</p>
                      )}
                      <Badge variant="outline" className={conditionColors[asset.condition] ?? 'bg-muted text-muted-foreground'}>
                        {asset.condition}
                      </Badge>
                      <div className="text-xs text-muted-foreground mt-2 space-y-0.5">
                        <p>Assigned: {formatDate(asset.assignedDate)}</p>
                        {asset.returnDate && (
                          <p>Returned: {formatDate(asset.returnDate)}</p>
                        )}
                      </div>
                      {asset.notes && (
                        <p className="text-xs text-muted-foreground mt-2 italic">Note: {asset.notes}</p>
                      )}
                    </div>
                    {(canUpdate || canDelete) && (
                      <div className="flex flex-col gap-1 shrink-0">
                        {canUpdate && (
                          <IconButton label="Edit asset" icon={<Pencil className="h-4 w-4" />} onClick={() => openEdit(asset)} />
                        )}
                        {canDelete && (
                          <IconButton label="Delete asset" icon={<Trash2 className="h-4 w-4 text-error" />} onClick={() => remove(asset)} />
                        )}
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </CardContent>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit asset' : 'Add asset'}</DialogTitle>
            <DialogDescription>
              Records a piece of company property and who currently holds it.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="asset-holder">Assigned to</Label>
              <TeamMemberPicker
                id="asset-holder"
                value={form.teamMember || null}
                onChange={(id) => setForm(f => ({ ...f, teamMember: id ?? '' }))}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="asset-type">Type</Label>
                <Select value={form.assetType} onValueChange={v => setForm(f => ({ ...f, assetType: v }))}>
                  <SelectTrigger id="asset-type"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ASSET_TYPES.map(t => (
                      <SelectItem key={t} value={t} className="capitalize">{t}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="asset-name">Name</Label>
                <Input
                  id="asset-name"
                  value={form.assetName}
                  onChange={e => setForm(f => ({ ...f, assetName: e.target.value }))}
                  placeholder="MacBook Pro 14"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="asset-serial">Serial number</Label>
              <Input
                id="asset-serial"
                value={form.serialNumber}
                onChange={e => setForm(f => ({ ...f, serialNumber: e.target.value }))}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="asset-assigned">Assigned date</Label>
                <Input
                  id="asset-assigned"
                  type="date"
                  value={form.assignedDate}
                  onChange={e => setForm(f => ({ ...f, assignedDate: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="asset-returned">Return date</Label>
                <Input
                  id="asset-returned"
                  type="date"
                  value={form.returnDate}
                  onChange={e => setForm(f => ({ ...f, returnDate: e.target.value }))}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="asset-status">Status</Label>
                <Select value={form.status} onValueChange={v => setForm(f => ({ ...f, status: v }))}>
                  <SelectTrigger id="asset-status"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ASSET_STATUSES.map(t => (
                      <SelectItem key={t} value={t} className="capitalize">{t}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="asset-condition">Condition</Label>
                <Select value={form.condition} onValueChange={v => setForm(f => ({ ...f, condition: v }))}>
                  <SelectTrigger id="asset-condition"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ASSET_CONDITIONS.map(t => (
                      <SelectItem key={t} value={t} className="capitalize">{t}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="asset-notes">Notes</Label>
              <Textarea
                id="asset-notes"
                value={form.notes}
                onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                rows={2}
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>Cancel</Button>
            <SubmitButton type="button" pending={saving} onClick={save}>
              {editing ? 'Save changes' : 'Create asset'}
            </SubmitButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
};

export default MyAssets;
