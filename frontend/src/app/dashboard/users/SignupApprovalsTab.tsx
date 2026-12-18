"use client";

import React, { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { SubmitButton } from "@/components/ui/submit-button";
import { Spinner } from "@/components/ui/spinner";
import { ErrorState } from "@/components/ui/error-state";
import { getErrorMessage } from "@/lib/errorHandler";
import { formatDateTime } from "@/lib/format";
import { Check, Clock, RefreshCw, ShieldCheck, X } from 'lucide-react';
import signupApprovalAPI, { type AssignableRole, type SignupRequest } from '@/lib/api/signupApprovalAPI';

interface SignupApprovalsTabProps {
  /** Lets the parent refresh its user directory after a decision lands. */
  onDecision?: () => void;
}

const MIN_REASON_LENGTH = 5;

const formatWhen = (value?: string) => formatDateTime(value);

/**
 * The signup approval queue.
 *
 * A self-service signup creates an account that can authenticate and reach
 * nothing. Approving it means choosing the role it will hold — that assignment
 * is what opens the portal, which is why the approve dialog cannot be submitted
 * without one.
 */
export default function SignupApprovalsTab({ onDecision }: SignupApprovalsTabProps) {
  const { toast } = useToast();

  const [view, setView] = useState<'pending' | 'rejected' | 'all'>('pending');
  const [requests, setRequests] = useState<SignupRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);

  const [approving, setApproving] = useState<SignupRequest | null>(null);
  const [selectedRole, setSelectedRole] = useState('');
  const [createTeamMember, setCreateTeamMember] = useState(true);

  const [rejecting, setRejecting] = useState<SignupRequest | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const [submitting, setSubmitting] = useState(false);
  // Only roles this approver may grant — fetched here, so approving does not
  // depend on also holding manage_roles.
  const [assignableRoles, setAssignableRoles] = useState<AssignableRole[]>([]);

  const fetchRequests = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [rows, rolesList] = await Promise.all([
        signupApprovalAPI.list(view),
        signupApprovalAPI.assignableRoles(),
      ]);
      setRequests(rows);
      setAssignableRoles(rolesList);
    } catch (error) {
      setLoadError(error);
    } finally {
      setLoading(false);
    }
  }, [view]);

  useEffect(() => { fetchRequests(); }, [fetchRequests]);

  const handleApprove = async () => {
    if (!approving || !selectedRole) return;
    setSubmitting(true);
    try {
      const result = await signupApprovalAPI.approve(approving._id, selectedRole, createTeamMember);
      toast({
        title: 'Approved',
        description: result?.teamMemberStubCreated
          ? `${approving.name} can now sign in. A team member record was created — complete it in Team Members.`
          : `${approving.name} can now sign in.`,
      });
      setApproving(null);
      setSelectedRole('');
      await fetchRequests();
      onDecision?.();
    } catch (error: unknown) {
      toast({
        title: 'Could not approve',
        description: getErrorMessage(error, 'The request could not be approved.'),
        variant: 'destructive',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const reasonTooShort = rejectReason.trim().length < MIN_REASON_LENGTH;

  const handleReject = async () => {
    if (!rejecting || reasonTooShort) return;
    setSubmitting(true);
    try {
      await signupApprovalAPI.reject(rejecting._id, rejectReason.trim());
      toast({ title: 'Declined', description: `${rejecting.name}'s request was declined.` });
      setRejecting(null);
      setRejectReason('');
      await fetchRequests();
      onDecision?.();
    } catch (error: unknown) {
      toast({
        title: 'Could not decline',
        description: getErrorMessage(error, 'The request could not be declined.'),
        variant: 'destructive',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const statusBadge = (status: string) => {
    if (status === 'pending') {
      return <Badge variant="outline" className="gap-1"><Clock className="h-3 w-3" />Pending</Badge>;
    }
    if (status === 'rejected') {
      return <Badge variant="destructive">Declined</Badge>;
    }
    return <Badge variant="secondary">Approved</Badge>;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <Tabs value={view} onValueChange={v => setView(v as typeof view)}>
          <TabsList>
            <TabsTrigger value="pending">Pending</TabsTrigger>
            <TabsTrigger value="rejected">Declined</TabsTrigger>
            <TabsTrigger value="all">All</TabsTrigger>
          </TabsList>
        </Tabs>
        <Button variant="outline" onClick={fetchRequests} disabled={loading}>
          <RefreshCw className={`h-4 w-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5" />
            Signup requests
          </CardTitle>
          <CardDescription>
            People who signed up themselves. They can sign in but reach nothing until
            you give them a role — assigning it is what grants access.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <Spinner center label="Loading signup requests" />
          ) : loadError ? (
            <ErrorState error={loadError} fallback="The signup queue could not be fetched" onRetry={fetchRequests} />
          ) : requests.length === 0 ? (
            <div className="text-center py-12 text-sm text-muted-foreground">
              {view === 'pending' ? 'Nothing waiting for review.' : 'No requests to show.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Requested</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Reviewed by</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {requests.map(request => (
                    <TableRow key={request._id}>
                      <TableCell className="font-medium">{request.name}</TableCell>
                      <TableCell className="break-all">{request.email}</TableCell>
                      <TableCell>{formatWhen(request.signupRequestedAt)}</TableCell>
                      <TableCell>
                        <div className="space-y-1">
                          {statusBadge(request.status)}
                          {request.rejectionReason && (
                            <p className="text-xs text-muted-foreground max-w-[220px]">
                              {request.rejectionReason}
                            </p>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {request.reviewedBy?.name ?? '—'}
                      </TableCell>
                      <TableCell className="text-right">
                        {request.status === 'pending' ? (
                          <div className="flex justify-end gap-2">
                            <Button
                              size="sm"
                              onClick={() => { setApproving(request); setSelectedRole(''); setCreateTeamMember(true); }}
                            >
                              <Check className="h-4 w-4 mr-1" />
                              Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => { setRejecting(request); setRejectReason(''); }}
                            >
                              <X className="h-4 w-4 mr-1" />
                              Decline
                            </Button>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            {formatWhen(request.reviewedAt)}
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Approve */}
      <Dialog open={!!approving} onOpenChange={open => !open && setApproving(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Approve {approving?.name}</DialogTitle>
            <DialogDescription>
              Choose the role this account will hold. You can only grant a role whose
              permissions you hold yourself.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="signup-approve-role">Role</Label>
              <Select value={selectedRole} onValueChange={setSelectedRole}>
                <SelectTrigger id="signup-approve-role">
                  <SelectValue placeholder="Select a role" />
                </SelectTrigger>
                <SelectContent>
                  {assignableRoles.length === 0 ? (
                    <div className="px-2 py-4 text-sm text-muted-foreground">
                      There is no active role you can grant. A role qualifies when you
                      hold every permission in it. Press Refresh after one is created.
                    </div>
                  ) : (
                    assignableRoles.map(role => (
                      <SelectItem key={role._id} value={role._id}>
                        {role.name} ({role.permissionCount} permission{role.permissionCount === 1 ? '' : 's'})
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-start gap-3 rounded-lg border p-3">
              <Checkbox
                id="createTeamMember"
                checked={createTeamMember}
                onCheckedChange={checked => setCreateTeamMember(checked === true)}
              />
              <div className="space-y-1">
                <Label htmlFor="createTeamMember" className="cursor-pointer">
                  Create a team member record
                </Label>
                <p className="text-xs text-muted-foreground">
                  Files an HR record so attendance and absence work straight away. Phone,
                  salary and field are left as placeholders for HR to complete.
                </p>
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setApproving(null)} disabled={submitting}>
              Cancel
            </Button>
            <SubmitButton type="button" onClick={handleApprove} disabled={!selectedRole} pending={submitting}>
              Approve and grant access
            </SubmitButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Decline */}
      <Dialog open={!!rejecting} onOpenChange={open => !open && setRejecting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Decline {rejecting?.name}</DialogTitle>
            <DialogDescription>
              The account is kept and marked declined, so the address stays claimed and
              there is a record of the decision. They will be told by email.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <Label htmlFor="rejectReason">Reason</Label>
            <Textarea
              id="rejectReason"
              value={rejectReason}
              onChange={e => setRejectReason(e.target.value)}
              placeholder="Shared with the applicant."
              maxLength={500}
              aria-invalid={reasonTooShort}
              aria-describedby="rejectReasonHelp"
            />
            <p id="rejectReasonHelp" className="text-xs text-muted-foreground">
              Required, at least {MIN_REASON_LENGTH} characters.
            </p>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setRejecting(null)} disabled={submitting}>
              Cancel
            </Button>
            <SubmitButton type="button" variant="destructive" onClick={handleReject} disabled={reasonTooShort} pending={submitting}>
              Decline request
            </SubmitButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
