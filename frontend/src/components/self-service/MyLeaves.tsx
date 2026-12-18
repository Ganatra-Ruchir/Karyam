"use client";

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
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
import { toast } from '@/components/ui/use-toast';
import { Plus, Calendar, Clock, CheckCircle, XCircle, AlertCircle, Loader2, FileText } from 'lucide-react';
import leaveAPI, { Leave, LeaveBalance, LeaveType, leaveStatusLabel } from '@/lib/api/leaveAPI';
import { describeRequestError } from '@/lib/api/requestError';
import { useSocketEvent } from '@/lib/socket';
import { formatDay } from '@/lib/leaveDates';
import { storedDayKey, todayKey } from '@/lib/utils/orgTime';

const statusColor = (s: string) => ({
  approved: 'bg-success-subtle text-success',
  rejected: 'bg-error-subtle text-error',
  pending: 'bg-warning-subtle text-warning',
  cancelled: 'bg-muted text-muted-foreground',
}[s] ?? 'bg-muted text-muted-foreground');

const statusIcon = (s: string) => ({
  approved: <CheckCircle className="h-3 w-3" />,
  rejected: <XCircle className="h-3 w-3" />,
  pending: <Clock className="h-3 w-3" />,
  cancelled: <XCircle className="h-3 w-3" />,
}[s] ?? <Clock className="h-3 w-3" />);

const MyLeaves: React.FC = () => {
  const router = useRouter();
  const [leaves, setLeaves] = useState<Leave[]>([]);
  const [balance, setBalance] = useState<LeaveBalance | null>(null);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [unlinked, setUnlinked] = useState(false);
  const [cancelling, setCancelling] = useState<Leave | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const [mine, types] = await Promise.all([leaveAPI.getMine(), leaveAPI.getLeaveTypes()]);
      setLeaves(mine);
      setLeaveTypes(types);
      try {
        setBalance(await leaveAPI.getMyBalance());
        setUnlinked(false);
      } catch (error) {
        const status = (error as { response?: { status?: number } })?.response?.status;
        if (status === 404) setUnlinked(true);
        else throw error;
      }
    } catch (error) {
      setLoadError(describeRequestError(error, 'Failed to load your leave'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useSocketEvent('leave:updated', () => { load(); }, [load], true);
  useSocketEvent('leave:cancelled', () => { load(); }, [load], true);

  const today = todayKey();
  const canCancel = (leave: Leave) =>
    leave.status === 'pending' || (leave.status === 'approved' && storedDayKey(leave.startDate) > today);

  const confirmCancel = async () => {
    if (!cancelling) return;
    const reason = cancelReason.trim();
    if (cancelling.status === 'approved' && !reason) {
      toast({ title: 'Reason required', description: 'Say why you are cancelling approved leave', variant: 'destructive' });
      return;
    }
    setSubmitting(true);
    try {
      await leaveAPI.cancel(cancelling._id, reason);
      toast({ title: 'Leave cancelled', description: cancelling.status === 'approved' ? 'The days have been returned to your balance.' : 'Your request was withdrawn.' });
      setCancelling(null);
      setCancelReason('');
      await load();
    } catch (error) {
      toast({ title: 'Not cancelled', description: describeRequestError(error, 'Failed to cancel the leave'), variant: 'destructive' });
    } finally {
      setSubmitting(false);
    }
  };

  const download = async (leave: Leave, fileId: string, name: string) => {
    try {
      await leaveAPI.downloadDocument(leave._id, fileId, name);
    } catch (error) {
      toast({ title: 'Download failed', description: describeRequestError(error, 'Could not download the document'), variant: 'destructive' });
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (unlinked) {
    return (
      <Card>
        <CardContent className="p-6 text-center text-muted-foreground">
          <AlertCircle className="h-8 w-8 mx-auto mb-2 opacity-50" />
          <p>Your account is not linked to a team member profile. Please contact HR.</p>
        </CardContent>
      </Card>
    );
  }

  if (loadError) {
    return (
      <Card>
        <CardContent className="p-6 text-center">
          <AlertCircle className="h-8 w-8 mx-auto mb-2 text-destructive" />
          <p className="text-muted-foreground">{loadError}</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => { setLoading(true); load(); }}>Retry</Button>
        </CardContent>
      </Card>
    );
  }

  const typeName = (type: string) => leaveTypes.find(t => t.type === type)?.displayName || type;

  return (
    <div className="space-y-4">
      {balance && balance.balances.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {balance.balances.map(b => (
            <Card key={b.leaveType}>
              <CardContent className="p-3">
                <p className="text-xs text-muted-foreground truncate">{typeName(b.leaveType)}</p>
                {b.isOverflow ? (
                  <>
                    <p className="text-2xl font-bold text-foreground">{b.used}</p>
                    <p className="text-xs text-muted-foreground">day(s) taken beyond an allowance</p>
                  </>
                ) : b.unlimited ? (
                  <>
                    <p className="text-2xl font-bold text-foreground">{b.used}</p>
                    <p className="text-xs text-muted-foreground">used · no annual limit</p>
                  </>
                ) : (
                  <>
                    <p className="text-2xl font-bold text-foreground">{b.available}</p>
                    <p className="text-xs text-muted-foreground">
                      available of {b.total + (b.carriedForward ?? 0) + (b.received ?? 0)}
                    </p>
                  </>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Card>
        <CardHeader>
          <div className="flex justify-between items-center gap-2">
            <CardTitle>My Leave Requests</CardTitle>
            <Button onClick={() => router.push('/dashboard/self-service/apply-leave')}>
              <Plus className="h-4 w-4 mr-2" />Apply for Leave
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {leaves.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <Calendar className="h-10 w-10 mx-auto mb-3 opacity-40" />
              <p>No leave requests yet</p>
            </div>
          ) : (
            <div className="space-y-3">
              {leaves.map(leave => (
                <Card key={leave._id}>
                  <CardContent className="p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap mb-1">
                          <span className="font-medium text-sm text-foreground">{typeName(leave.leaveType)}</span>
                          <Badge className={`flex items-center gap-1 text-xs ${statusColor(leave.status)}`}>
                            {statusIcon(leave.status)}<span>{leaveStatusLabel(leave)}</span>
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {formatDay(leave.startDate)} – {formatDay(leave.endDate)} · {leave.totalDays} day(s)
                          {leave.sandwichDays ? ` incl. ${leave.sandwichDays} weekly off/holiday` : ''}
                          {leave.overflowDays ? ` · ${leave.overflowDays} as ${leave.overflowLeaveType}` : ''}
                        </p>
                        <p className="text-xs text-muted-foreground mt-0.5 truncate">{leave.reason}</p>
                        {leave.rejectionReason && (
                          <p className="text-xs text-error mt-1 flex items-center gap-1">
                            <AlertCircle className="h-3 w-3" />{leave.rejectionReason}
                          </p>
                        )}
                        {leave.cancellationReason && (
                          <p className="text-xs text-muted-foreground mt-1">Cancelled: {leave.cancellationReason}</p>
                        )}
                        {leave.documents && leave.documents.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {leave.documents.map((doc, idx) => (
                              doc.fileId ? (
                                <Button
                                  key={doc.fileId}
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="h-7 text-xs"
                                  onClick={() => download(leave, doc.fileId!, doc.name)}
                                >
                                  <FileText className="h-3 w-3 mr-1" />{doc.name}
                                </Button>
                              ) : (
                                <span key={idx} className="text-xs text-muted-foreground">{doc.name}</span>
                              )
                            ))}
                          </div>
                        )}
                      </div>
                      {canCancel(leave) && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="shrink-0 text-destructive hover:text-destructive"
                          onClick={() => { setCancelling(leave); setCancelReason(''); }}
                        >
                          Cancel
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <AlertDialog open={!!cancelling} onOpenChange={open => { if (!open && !submitting) setCancelling(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {cancelling?.status === 'approved' ? 'Cancel approved leave?' : 'Withdraw this leave request?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {cancelling && `${typeName(cancelling.leaveType)}, ${formatDay(cancelling.startDate)} – ${formatDay(cancelling.endDate)}. `}
              {cancelling?.status === 'approved'
                ? 'The days return to your balance and your manager is told.'
                : 'Your approver will no longer see it.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2">
            <Label htmlFor="cancel-reason">
              Reason{cancelling?.status === 'approved' ? ' (required)' : ' (optional)'}
            </Label>
            <Textarea
              id="cancel-reason"
              value={cancelReason}
              onChange={e => setCancelReason(e.target.value)}
              rows={3}
              maxLength={1000}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={submitting}>Keep it</AlertDialogCancel>
            <AlertDialogAction
              disabled={submitting || (cancelling?.status === 'approved' && !cancelReason.trim())}
              onClick={e => { e.preventDefault(); confirmCancel(); }}
            >
              {submitting ? 'Cancelling…' : 'Cancel leave'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default MyLeaves;
