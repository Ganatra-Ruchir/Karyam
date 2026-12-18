"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Textarea } from '@/components/ui/textarea';
import { FileText, Upload, X, Ban, CalendarDays, Loader2, ChevronDown, ChevronUp } from 'lucide-react';
import { IconButton } from '@/components/ui/icon-button';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import { toast } from '@/components/ui/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { useRealtime } from '@/hooks/useRealtime';
import leaveAPI, { Leave, PersonRef, leaveDocumentProblem, leaveStatusLabel } from '@/lib/api/leaveAPI';
import { teamMembersAPI } from '@/lib/api/teamMembersAPI';
import { describeRequestError } from '@/lib/api/requestError';
import { formatDay } from '@/lib/leaveDates';
import { storedDayKey, todayKey } from '@/lib/utils/orgTime';
import { LeaveComments } from '@/components/LeaveComments';
import { HandoverTasks } from '@/components/HandoverTasks';
import { OutOfOfficeSetup } from '@/components/OutOfOfficeSetup';

const STATUS_COLORS: Record<string, string> = {
  approved: 'bg-success-subtle text-success',
  pending: 'bg-warning-subtle text-warning',
  rejected: 'bg-error-subtle text-error',
  cancelled: 'bg-muted text-muted-foreground',
};

export default function LeavesManagementPage() {
  const { hasPermission } = useAuth();
  const isLeaveAdmin = hasPermission('adjust_leave_balance');
  const [leaves, setLeaves] = useState<Leave[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [viewerMemberId, setViewerMemberId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const [cancelling, setCancelling] = useState<Leave | null>(null);
  const [cancellationReason, setCancellationReason] = useState('');
  const [uploadFor, setUploadFor] = useState<Leave | null>(null);
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docName, setDocName] = useState('');
  const [removing, setRemoving] = useState<{ leave: Leave; index: number } | null>(null);
  const [busy, setBusy] = useState(false);

  const fetchLeaves = useCallback(async () => {
    setLoadError(null);
    try {
      const data = await leaveAPI.getAll(statusFilter === 'all' ? undefined : { status: statusFilter });
      setLeaves(Array.isArray(data) ? data : (data?.data ?? []));
    } catch (error) {
      setLoadError(describeRequestError(error, 'Failed to load leave requests'));
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => { fetchLeaves(); }, [fetchLeaves]);

  useEffect(() => {
    teamMembersAPI.getMe()
      .then(me => setViewerMemberId(me?._id ?? null))
      .catch(error => {
        // Without a linked record nothing here is the viewer's own; actions stay hidden.
        if ((error as { response?: { status?: number } })?.response?.status !== 404) {
          toast({ title: 'Profile unavailable', description: describeRequestError(error, 'Could not load your team member profile'), variant: 'destructive' });
        }
      });
  }, []);

  const refetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleRefetch = useCallback(() => {
    if (refetchTimer.current) clearTimeout(refetchTimer.current);
    refetchTimer.current = setTimeout(() => { fetchLeaves(); }, 600);
  }, [fetchLeaves]);
  useEffect(() => () => { if (refetchTimer.current) clearTimeout(refetchTimer.current); }, []);

  useRealtime({
    events: {
      'leave:created': scheduleRefetch,
      'leave:updated': scheduleRefetch,
      'leave:cancelled': scheduleRefetch,
      'leave:comment': scheduleRefetch,
      'leave:task_updated': scheduleRefetch,
    },
    pollingFn: fetchLeaves,
  });

  const isOwn = (leave: Leave) => !!viewerMemberId && leave.teamMember?._id === viewerMemberId;
  const mayChangeDocuments = (leave: Leave) => isOwn(leave) || isLeaveAdmin;
  const today = todayKey();
  const mayCancel = (leave: Leave) => {
    if (leave.status !== 'pending' && leave.status !== 'approved') return false;
    // An owner cannot cancel leave already under way; HR can, with a reason.
    if (isOwn(leave)) return leave.status === 'pending' || storedDayKey(leave.startDate) > today;
    return isLeaveAdmin;
  };

  const toggleExpanded = (leave: Leave) => {
    setExpanded(expanded === leave._id ? null : leave._id);
  };

  const handleCancel = async () => {
    if (!cancelling) return;
    const reason = cancellationReason.trim();
    if (cancelling.status === 'approved' && !reason) return;
    setBusy(true);
    try {
      await leaveAPI.cancel(cancelling._id, reason);
      toast({ title: 'Leave cancelled', description: cancelling.status === 'approved' ? 'The days have been returned to the balance.' : 'The request was withdrawn.' });
      setCancelling(null);
      setCancellationReason('');
      await fetchLeaves();
    } catch (error) {
      toast({ title: 'Not cancelled', description: describeRequestError(error, 'Failed to cancel the leave'), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const handleUpload = async () => {
    if (!uploadFor || !docFile) return;
    const problem = leaveDocumentProblem(docFile);
    if (problem) {
      toast({ title: 'File not accepted', description: problem, variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      await leaveAPI.uploadDocument(uploadFor._id, docFile, docName.trim() || undefined);
      toast({ title: 'Document uploaded' });
      setUploadFor(null);
      setDocFile(null);
      setDocName('');
      await fetchLeaves();
    } catch (error) {
      toast({ title: 'Upload failed', description: describeRequestError(error, 'Failed to upload the document'), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveDocument = async () => {
    if (!removing) return;
    setBusy(true);
    try {
      await leaveAPI.removeDocument(removing.leave._id, removing.index);
      toast({ title: 'Document removed' });
      setRemoving(null);
      await fetchLeaves();
    } catch (error) {
      toast({ title: 'Not removed', description: describeRequestError(error, 'Failed to remove the document'), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const download = async (leave: Leave, fileId: string, name: string) => {
    try {
      await leaveAPI.downloadDocument(leave._id, fileId, name);
    } catch (error) {
      toast({ title: 'Download failed', description: describeRequestError(error, 'Could not download the document'), variant: 'destructive' });
    }
  };

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title="Leave Details"
          description="Documents, discussion, handover and cancellations for the leave you can see"
          icon={CalendarDays}
          actions={
            <Select value={statusFilter} onValueChange={value => { setLoading(true); setStatusFilter(value); }}>
              <SelectTrigger className="w-40" aria-label="Status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="approved">Approved</SelectItem>
                <SelectItem value="rejected">Rejected</SelectItem>
                <SelectItem value="cancelled">Cancelled</SelectItem>
              </SelectContent>
            </Select>
          }
        />

        {loading ? (
          <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        ) : loadError ? (
          <Card>
            <CardContent className="p-0">
              <ErrorState message={loadError} onRetry={() => { setLoading(true); return fetchLeaves(); }} />
            </CardContent>
          </Card>
        ) : leaves.length === 0 ? (
          <Card>
            <CardContent className="p-6 text-center text-muted-foreground">No leave to show.</CardContent>
          </Card>
        ) : (
          <div className="grid gap-4">
            {leaves.map(leave => (
              <Card key={leave._id}>
                <CardContent className="p-6 space-y-4">
                  <div className="flex flex-col md:flex-row md:justify-between md:items-start gap-4">
                    <div className="space-y-2 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold text-foreground">{leave.teamMember?.firstName} {leave.teamMember?.lastName}</h3>
                        <Badge className={STATUS_COLORS[leave.status] ?? 'bg-muted text-muted-foreground'}>{leaveStatusLabel(leave)}</Badge>
                        <Badge variant="outline" className="capitalize">{leave.leaveType}</Badge>
                      </div>
                      <p className="text-sm text-muted-foreground">
                        {formatDay(leave.startDate)} – {formatDay(leave.endDate)} ({leave.totalDays} day(s))
                      </p>
                      <p className="text-sm text-foreground break-words">{leave.reason}</p>
                      {leave.cancellationReason && <p className="text-xs text-muted-foreground">Cancelled: {leave.cancellationReason}</p>}
                      {leave.rejectionReason && <p className="text-xs text-error">Rejected: {leave.rejectionReason}</p>}

                      {leave.documents && leave.documents.length > 0 && (
                        <div className="mt-3">
                          <p className="text-sm font-medium mb-2 text-foreground">Documents</p>
                          <div className="space-y-1">
                            {leave.documents.map((doc, idx) => (
                              <div key={doc.fileId ?? idx} className="flex items-center gap-2 text-sm">
                                <FileText className="w-4 h-4 text-muted-foreground" />
                                {doc.fileId ? (
                                  <Button variant="link" className="h-auto p-0" onClick={() => download(leave, doc.fileId!, doc.name)}>
                                    {doc.name}
                                  </Button>
                                ) : (
                                  <span className="text-foreground">{doc.name}</span>
                                )}
                                <span className="text-muted-foreground">({formatDay(doc.uploadedAt)})</span>
                                {mayChangeDocuments(leave) && (
                                  <IconButton size="sm" label={`Remove ${doc.name}`} icon={<X className="w-3 h-3" />} onClick={() => setRemoving({ leave, index: idx })} />
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2 shrink-0">
                      {mayChangeDocuments(leave) && (
                        <Button size="sm" variant="outline" onClick={() => { setUploadFor(leave); setDocFile(null); setDocName(''); }}>
                          <Upload className="w-4 h-4 mr-1" />Add Document
                        </Button>
                      )}
                      {mayCancel(leave) && (
                        <Button size="sm" variant="destructive" onClick={() => { setCancelling(leave); setCancellationReason(''); }}>
                          <Ban className="w-4 h-4 mr-1" />Cancel
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => toggleExpanded(leave)} aria-expanded={expanded === leave._id}>
                        {expanded === leave._id ? <ChevronUp className="w-4 h-4 mr-1" /> : <ChevronDown className="w-4 h-4 mr-1" />}
                        Details
                      </Button>
                    </div>
                  </div>

                  {expanded === leave._id && (
                    <div className="grid gap-4 lg:grid-cols-2">
                      <LeaveComments
                        leaveId={leave._id}
                        comments={leave.comments ?? []}
                        mentionable={[leave.teamMember, ...(leave.handoverTasks ?? []).map(t => t.assignedTo)]
                          .filter((p): p is PersonRef => !!p?._id && p._id !== viewerMemberId)
                          .filter((p, i, all) => all.findIndex(q => q._id === p._id) === i)}
                        onCommentAdded={fetchLeaves}
                      />
                      <HandoverTasks
                        leaveId={leave._id}
                        tasks={leave.handoverTasks ?? []}
                        canAdd={isOwn(leave)}
                        viewerMemberId={viewerMemberId}
                        onTaskAdded={fetchLeaves}
                      />
                      {(isOwn(leave) || leave.outOfOffice?.enabled) && (
                        <OutOfOfficeSetup leaveId={leave._id} initialData={leave.outOfOffice} canEdit={isOwn(leave)} />
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}

        <AlertDialog open={!!cancelling} onOpenChange={open => { if (!open && !busy) setCancelling(null); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{cancelling?.status === 'approved' ? 'Cancel approved leave?' : 'Withdraw this leave request?'}</AlertDialogTitle>
              <AlertDialogDescription>
                {cancelling && `${cancelling.teamMember?.firstName} ${cancelling.teamMember?.lastName}, ${formatDay(cancelling.startDate)} – ${formatDay(cancelling.endDate)}. `}
                {cancelling?.status === 'approved' ? 'The days charged are returned to the balance.' : 'The approver will no longer see it.'}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="space-y-2">
              <Label htmlFor="cancel-reason">Reason{cancelling?.status === 'approved' ? ' (required)' : ' (optional)'}</Label>
              <Textarea id="cancel-reason" value={cancellationReason} onChange={e => setCancellationReason(e.target.value)} rows={4} maxLength={2000} />
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={busy}>Keep it</AlertDialogCancel>
              <AlertDialogAction
                disabled={busy || (cancelling?.status === 'approved' && !cancellationReason.trim())}
                onClick={e => { e.preventDefault(); handleCancel(); }}
              >
                {busy ? 'Cancelling…' : 'Cancel leave'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <AlertDialog open={!!removing} onOpenChange={open => { if (!open && !busy) setRemoving(null); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Remove this document?</AlertDialogTitle>
              <AlertDialogDescription>
                {removing && `"${removing.leave.documents?.[removing.index]?.name}" will be deleted from this leave.`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={busy}>Keep it</AlertDialogCancel>
              <AlertDialogAction disabled={busy} onClick={e => { e.preventDefault(); handleRemoveDocument(); }}>
                {busy ? 'Removing…' : 'Remove'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <Dialog open={!!uploadFor} onOpenChange={open => { if (!open && !busy) setUploadFor(null); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Add Document</DialogTitle>
              <DialogDescription>PDF, JPG or PNG, up to 5 MB.</DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div>
                <Label htmlFor="doc-name">Document name (optional)</Label>
                <Input id="doc-name" value={docName} onChange={e => setDocName(e.target.value)} placeholder="Medical certificate" maxLength={120} />
              </div>
              <div>
                <Label htmlFor="doc-file">File</Label>
                <Input
                  id="doc-file"
                  type="file"
                  accept="application/pdf,image/jpeg,image/png"
                  onChange={e => setDocFile(e.target.files?.[0] ?? null)}
                />
                {docFile && leaveDocumentProblem(docFile) && (
                  <p className="text-xs text-destructive mt-1">{leaveDocumentProblem(docFile)}</p>
                )}
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setUploadFor(null)} disabled={busy}>Cancel</Button>
              <Button onClick={handleUpload} disabled={busy || !docFile || !!leaveDocumentProblem(docFile)}>
                {busy ? 'Uploading…' : 'Upload'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </PageShell>
  );
}
