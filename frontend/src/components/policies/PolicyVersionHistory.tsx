"use client";

import { useState, useEffect, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { History, RotateCcw, Upload, Download } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import api from '@/lib/api';
import { describeRequestError } from '@/lib/api/requestError';
import { formatDateTime } from '@/lib/format';
import { downloadPolicyFile } from './policyClient';

interface PolicyVersion {
  _id: string;
  version: string;
  changeType: 'major' | 'minor' | 'patch';
  changes: string;
  requiresReacknowledgment?: boolean;
  previousVersion?: string;
  fileName?: string;
  createdAt: string;
  createdBy?: { name?: string };
}

interface PolicyVersionHistoryProps {
  policyId: string;
  canAddVersion?: boolean;
  onChanged?: () => void;
}

export default function PolicyVersionHistory({ policyId, canAddVersion = true, onChanged }: PolicyVersionHistoryProps) {
  const [versions, setVersions] = useState<PolicyVersion[]>([]);
  const [loading, setLoading] = useState(true);
  const [isUploadDialogOpen, setIsUploadDialogOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [changes, setChanges] = useState('');
  const [changeType, setChangeType] = useState<PolicyVersion['changeType']>('minor');
  const [requiresReacknowledgment, setRequiresReacknowledgment] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [rollbackTarget, setRollbackTarget] = useState<PolicyVersion | null>(null);
  const [rollbackReack, setRollbackReack] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);
  const { toast } = useToast();

  const fetchVersions = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get(`/policy-versions/${policyId}/versions`);
      setVersions(Array.isArray(response.data) ? response.data : []);
    } catch (error) {
      toast({ title: describeRequestError(error, 'Version history could not be loaded.'), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [policyId, toast]);

  useEffect(() => {
    void fetchVersions();
  }, [fetchVersions]);

  const handleUploadVersion = async () => {
    if (uploading) return;
    if (!selectedFile) {
      toast({ title: 'Choose a file', variant: 'destructive' });
      return;
    }
    if (!changes.trim()) {
      toast({ title: 'Describe what changed', variant: 'destructive' });
      return;
    }

    const formData = new FormData();
    formData.append('file', selectedFile);
    formData.append('changes', changes.trim());
    formData.append('changeType', changeType);
    formData.append('requiresReacknowledgment', String(requiresReacknowledgment));

    setUploading(true);
    try {
      await api.post(`/policy-versions/${policyId}/versions`, formData);
      toast({
        title: 'New version created',
        description: requiresReacknowledgment ? 'Everyone targeted will be asked to sign again.' : undefined,
      });
      setIsUploadDialogOpen(false);
      setSelectedFile(null);
      setChanges('');
      setChangeType('minor');
      setRequiresReacknowledgment(false);
      await fetchVersions();
      onChanged?.();
    } catch (error) {
      toast({ title: describeRequestError(error, 'The version could not be created.'), variant: 'destructive' });
    } finally {
      setUploading(false);
    }
  };

  const handleRollback = async () => {
    if (!rollbackTarget || rollingBack) return;
    setRollingBack(true);
    try {
      await api.post(`/policy-versions/${policyId}/rollback/${rollbackTarget._id}`, { requiresReacknowledgment: rollbackReack });
      toast({ title: `Restored the v${rollbackTarget.version} document as a new version` });
      setRollbackTarget(null);
      await fetchVersions();
      onChanged?.();
    } catch (error) {
      toast({ title: describeRequestError(error, 'The rollback failed.'), variant: 'destructive' });
    } finally {
      setRollingBack(false);
    }
  };

  const handleDownload = async (version: PolicyVersion) => {
    try {
      await downloadPolicyFile(policyId, version.fileName || `policy-v${version.version}`, version._id);
    } catch (error) {
      toast({ title: describeRequestError(error, 'The document could not be downloaded.'), variant: 'destructive' });
    }
  };

  const changeTypeVariant: Record<PolicyVersion['changeType'], 'destructive' | 'default' | 'secondary'> = {
    major: 'destructive',
    minor: 'default',
    patch: 'secondary',
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2">
          <History className="h-5 w-5" />
          Version history
        </CardTitle>
        {canAddVersion && (
          <Button onClick={() => setIsUploadDialogOpen(true)}>
            <Upload className="h-4 w-4 mr-2" />
            New version
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {loading ? (
          <p className="text-center text-muted-foreground py-8">Loading...</p>
        ) : versions.length === 0 ? (
          <p className="text-center text-muted-foreground py-8">No version history yet</p>
        ) : (
          <div className="space-y-4">
            {versions.map((version, index) => (
              <div key={version._id} className="border border-border rounded-lg p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-lg">v{version.version}</span>
                    <Badge variant={changeTypeVariant[version.changeType] ?? 'default'}>{version.changeType.toUpperCase()}</Badge>
                    {index === 0 && <Badge variant="outline">Current</Badge>}
                    {version.requiresReacknowledgment && <Badge variant="destructive">Re-acknowledgment required</Badge>}
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="ghost" aria-label={`Download v${version.version}`} title="Download this version"
                      onClick={() => void handleDownload(version)}>
                      <Download className="h-4 w-4" />
                    </Button>
                    {index !== 0 && canAddVersion && (
                      <Button size="sm" variant="outline" onClick={() => { setRollbackTarget(version); setRollbackReack(false); }}>
                        <RotateCcw className="h-4 w-4 mr-1" />
                        Restore
                      </Button>
                    )}
                  </div>
                </div>
                <div className="text-sm text-muted-foreground space-y-0.5">
                  <p><strong>Changes:</strong> {version.changes}</p>
                  <p><strong>Created:</strong> {formatDateTime(version.createdAt)} by {version.createdBy?.name || 'Unknown'}</p>
                  {version.previousVersion && <p><strong>Previous version:</strong> v{version.previousVersion}</p>}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>

      <Dialog open={isUploadDialogOpen} onOpenChange={(open) => !uploading && setIsUploadDialogOpen(open)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader><DialogTitle>Upload a new version</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="version-change-type">Change type</Label>
              <Select value={changeType} onValueChange={(v) => setChangeType(v as PolicyVersion['changeType'])}>
                <SelectTrigger id="version-change-type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="major">Major - substantive change</SelectItem>
                  <SelectItem value="minor">Minor - significant update</SelectItem>
                  <SelectItem value="patch">Patch - small correction</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="version-changes">Change summary *</Label>
              <Textarea id="version-changes" value={changes} onChange={(e) => setChanges(e.target.value)}
                placeholder="Describe what changed in this version..." rows={4} maxLength={2000} />
            </div>
            <label htmlFor="requires-reack" className="flex items-start gap-2 cursor-pointer">
              <input type="checkbox" id="requires-reack" checked={requiresReacknowledgment}
                onChange={(e) => setRequiresReacknowledgment(e.target.checked)} className="h-4 w-4 mt-0.5" />
              <span className="text-sm">
                Everyone must acknowledge this version again
                <span className="block text-xs text-muted-foreground">
                  Existing signatures stop counting and the grace period restarts from today.
                </span>
              </span>
            </label>
            <div>
              <Label htmlFor="version-file">New document *</Label>
              <Input id="version-file" type="file" accept=".pdf,.doc,.docx,.txt"
                onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)} />
              {selectedFile && <p className="text-sm text-muted-foreground mt-1">{selectedFile.name}</p>}
            </div>
            <Button onClick={handleUploadVersion} className="w-full" disabled={uploading}>
              {uploading ? 'Uploading...' : 'Create new version'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!rollbackTarget} onOpenChange={(open) => !open && !rollingBack && setRollbackTarget(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Restore v{rollbackTarget?.version}?</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              The v{rollbackTarget?.version} document becomes current again as a new patch version. History is kept.
            </p>
            <label htmlFor="rollback-reack" className="flex items-center gap-2 cursor-pointer text-sm">
              <input type="checkbox" id="rollback-reack" className="h-4 w-4" checked={rollbackReack}
                onChange={(e) => setRollbackReack(e.target.checked)} />
              Everyone must acknowledge it again
            </label>
            <div className="flex gap-2">
              <Button onClick={handleRollback} className="flex-1" disabled={rollingBack}>
                {rollingBack ? 'Restoring...' : 'Restore'}
              </Button>
              <Button variant="outline" onClick={() => setRollbackTarget(null)} disabled={rollingBack}>Cancel</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
