"use client";

import React, { useState, useEffect, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Plus, Clock, CheckCircle, XCircle, Upload, FileText, IndianRupee, Loader2 } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import selfServiceAPI from '@/lib/api/selfServiceAPI';
import { useAuth } from '@/contexts/AuthContext';
import { formatDate, formatINR, todayInputValue } from '@/lib/format';
import { getErrorMessage } from '@/lib/errorHandler';
import { useRealtimeRefetch } from '@/hooks/useRealtimeRefetch';
import { SubmitButton } from '@/components/ui/submit-button';

interface ReimbursementApproval {
  stage: 'management' | 'finance';
  status: 'pending' | 'approved' | 'rejected';
  actedAt?: string;
  reason?: string;
}

interface Reimbursement {
  _id: string;
  category: string;
  /** Rupee mirror of `amountPaise`, which is authoritative server-side. */
  amount: number;
  amountPaise?: number;
  date: string;
  description: string;
  receipts: string[];
  status: string;
  createdAt: string;
  paidAt?: string;
  rejectionReason?: string;
  title?: string;
  role?: string;
  purpose?: string;
  projectName?: string;
  paidTo?: string;
  billAvailable?: boolean;
  approvalChain?: ReimbursementApproval[];
}

interface Props {
  onSuccess?: () => void;
}

const newForm = () => ({
  category: 'travel',
  title: '',
  role: '',
  totalAmount: '',
  dateOfReimbursement: todayInputValue(),
  purpose: '',
  projectName: '',
  paidTo: '',
  billAvailable: 'no',
  description: '',
});

const statusColor = (s: string) => ({ paid: 'bg-success-subtle text-success', approved: 'bg-info-subtle text-info', rejected: 'bg-error-subtle text-error', pending: 'bg-warning-subtle text-warning' }[s] ?? 'bg-muted text-muted-foreground');
const statusIcon = (s: string) => ({ paid: <CheckCircle className="h-3 w-3" />, approved: <CheckCircle className="h-3 w-3" />, rejected: <XCircle className="h-3 w-3" />, pending: <Clock className="h-3 w-3" /> }[s] ?? null);

const ReimbursementForm: React.FC<Props> = ({ onSuccess }) => {
  const [reimbursements, setReimbursements] = useState<Reimbursement[]>([]);
  const [fetching, setFetching] = useState(true);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [files, setFiles] = useState<FileList | null>(null);
  const [formData, setFormData] = useState(newForm);
  const { user } = useAuth();
  const billAvailable = formData.billAvailable === 'yes';

  const fetchReimbursements = useCallback(async () => {
    try {
      const data = await selfServiceAPI.getReimbursements();
      setReimbursements(Array.isArray(data) ? data : []);
    } catch (error) {
      toast({ title: 'Could not load reimbursements', description: getErrorMessage(error, 'Failed to load reimbursements'), variant: 'destructive' });
    } finally {
      setFetching(false);
    }
  }, []);

  useEffect(() => { fetchReimbursements(); }, [fetchReimbursements]);
  // Decisions arrive as id-only events; the list is refetched, not patched.
  useRealtimeRefetch(['reimbursement:statusChanged'], fetchReimbursements);

  const closeDialog = () => { setIsDialogOpen(false); setFormData(newForm()); setFiles(null); };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (formData.description.trim().length < 10) {
      toast({ title: 'Validation Error', description: 'Description must be at least 10 characters', variant: 'destructive' });
      return;
    }
    if (!formData.totalAmount || Number(formData.totalAmount) <= 0) {
      toast({ title: 'Validation Error', description: 'Please enter a valid total amount', variant: 'destructive' });
      return;
    }
    // Claiming a bill exists but attaching nothing is the one combination the
    // server refuses; catch it here so the form does not round-trip to find out.
    if (billAvailable && (!files || files.length === 0)) {
      toast({ title: 'Bill required', description: 'Upload the bill, or set Bill Available to No', variant: 'destructive' });
      return;
    }
    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('category', formData.category);
      fd.append('title', formData.title.trim());
      fd.append('role', formData.role.trim());
      fd.append('totalAmount', String(formData.totalAmount));
      fd.append('dateOfReimbursement', formData.dateOfReimbursement);
      fd.append('purpose', formData.purpose.trim());
      fd.append('projectName', formData.projectName.trim());
      fd.append('paidTo', formData.paidTo.trim());
      fd.append('billAvailable', String(billAvailable));
      fd.append('description', formData.description);
      if (files) Array.from(files).forEach((f) => fd.append('receipts', f));

      const newRecord = await selfServiceAPI.createReimbursement(fd);
      // Prepend the returned record directly — no re-fetch needed
      setReimbursements((prev) => [newRecord, ...prev]);
      toast({ title: 'Success', description: 'Reimbursement request submitted successfully' });
      closeDialog();
      onSuccess?.();
    } catch (error) {
      toast({ title: 'Could not submit', description: getErrorMessage(error, 'Failed to submit request'), variant: 'destructive' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex justify-between items-center">
            <div>
              <CardTitle>Reimbursement Requests</CardTitle>
              <p className="text-xs text-muted-foreground mt-1">
                Claim back money you spent yourself for work. Your manager (or an admin) approves it, then finance.
              </p>
            </div>
            <Button onClick={() => setIsDialogOpen(true)}>
              <Plus className="h-4 w-4 mr-2" />Submit Reimbursement
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {fetching ? (
            <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
          ) : reimbursements.length === 0 ? (
            <p className="text-center text-muted-foreground py-8">No reimbursement requests found</p>
          ) : (
            <div className="space-y-3">
              {reimbursements.map((r) => (
                <Card key={r._id}>
                  <CardContent className="p-4">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <IndianRupee className="h-4 w-4 text-success" />
                      <h3 className="font-semibold">{r.title || r.category}</h3>
                      <Badge variant="outline" className="capitalize">{r.category}</Badge>
                      <Badge className={`flex items-center gap-1 ${statusColor(r.status)}`}>
                        {statusIcon(r.status)}<span className="ml-1">{r.status}</span>
                      </Badge>
                    </div>
                    {/* Where the claim sits in the two-stage chain. Both stages
                        must approve before it can be paid. */}
                    {(r.approvalChain?.length ?? 0) > 0 && (
                      <div className="mb-2 flex flex-wrap items-center gap-1.5">
                        {r.approvalChain!.map((s) => (
                          <Badge key={s.stage} className={`text-xs capitalize ${statusColor(s.status)}`}>
                            {s.stage}: {s.status}
                          </Badge>
                        ))}
                      </div>
                    )}
                    <p className="text-xl font-bold text-success mb-1">
                      {typeof r.amountPaise === 'number'
                        ? formatINR(r.amountPaise, { fromPaise: true, decimals: 2 })
                        : formatINR(Number(r.amount ?? 0), { decimals: 2 })}
                    </p>
                    <p className="text-sm text-muted-foreground mb-1">{r.description}</p>
                    <div className="flex items-center gap-4 text-xs text-muted-foreground">
                      <span>Date: {formatDate(r.date)}</span>
                      <span>Submitted: {formatDate(r.createdAt)}</span>
                      {(r.receipts?.length ?? 0) > 0 && (
                        <span className="flex items-center gap-1"><FileText className="h-3 w-3" />{r.receipts.length} receipt(s)</span>
                      )}
                    </div>
                    {r.status === 'paid' && r.paidAt && (
                      <p className="text-xs text-success mt-1">Paid: {formatDate(r.paidAt)}</p>
                    )}
                    {r.status === 'rejected' && r.rejectionReason && (
                      <p className="text-xs text-error mt-1">Rejection reason: {r.rejectionReason}</p>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={isDialogOpen} onOpenChange={(open) => { if (submitting) return; if (!open) closeDialog(); else setIsDialogOpen(true); }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Submit Reimbursement Request</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <Label htmlFor="reimb-category">Category</Label>
              <Select value={formData.category} onValueChange={(v) => setFormData({ ...formData, category: v })}>
                <SelectTrigger id="reimb-category"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="travel">Travel</SelectItem>
                  <SelectItem value="medical">Medical</SelectItem>
                  <SelectItem value="food">Food</SelectItem>
                  <SelectItem value="equipment">Equipment</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="reimb-member-name">Team Member Name</Label>
                {/* Read-only: the claim belongs to the signed-in user, and the
                    server keys it to their team member record regardless. */}
                <Input id="reimb-member-name" value={user?.name ?? ''} readOnly disabled />
              </div>
              <div>
                <Label htmlFor="reimb-role">Role <span className="text-destructive">*</span></Label>
                <Input id="reimb-role" placeholder="Your role" value={formData.role}
                  onChange={(e) => setFormData({ ...formData, role: e.target.value })}
                  required maxLength={120} />
              </div>
              <div className="col-span-2">
                <Label htmlFor="reimb-title">Title <span className="text-destructive">*</span></Label>
                <Input id="reimb-title" placeholder="Short title for this claim" value={formData.title}
                  onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                  required maxLength={200} />
              </div>
              <div>
                <Label htmlFor="reimb-total-amount">Total Amount (₹) <span className="text-destructive">*</span></Label>
                <Input id="reimb-total-amount" type="number" placeholder="0.00" value={formData.totalAmount}
                  onChange={(e) => setFormData({ ...formData, totalAmount: e.target.value })}
                  required min="0.01" step="0.01" />
              </div>
              <div>
                <Label htmlFor="reimb-date-of-reimbursement">Date of Reimbursement <span className="text-destructive">*</span></Label>
                <Input id="reimb-date-of-reimbursement" type="date" value={formData.dateOfReimbursement}
                  onChange={(e) => setFormData({ ...formData, dateOfReimbursement: e.target.value })} required />
              </div>
              <div>
                <Label htmlFor="reimb-project-name">Project Name <span className="text-destructive">*</span></Label>
                <Input id="reimb-project-name" placeholder="Project this relates to" value={formData.projectName}
                  onChange={(e) => setFormData({ ...formData, projectName: e.target.value })}
                  required maxLength={200} />
              </div>
              <div>
                <Label htmlFor="reimb-paid-to">Paid To <span className="text-destructive">*</span></Label>
                <Input id="reimb-paid-to" placeholder="Who was paid" value={formData.paidTo}
                  onChange={(e) => setFormData({ ...formData, paidTo: e.target.value })}
                  required maxLength={200} />
              </div>
            </div>
            <div>
              <Label htmlFor="reimb-purpose">Purpose <span className="text-destructive">*</span></Label>
              <Textarea id="reimb-purpose" placeholder="Why this expense was incurred" value={formData.purpose}
                onChange={(e) => setFormData({ ...formData, purpose: e.target.value })}
                required maxLength={2000} rows={2} />
            </div>
            <div>
              <Label htmlFor="reimb-bill-available">Bill Available <span className="text-destructive">*</span></Label>
              <Select value={formData.billAvailable}
                onValueChange={(v) => setFormData({ ...formData, billAvailable: v })}>
                <SelectTrigger id="reimb-bill-available"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="yes">Yes</SelectItem>
                  <SelectItem value="no">No</SelectItem>
                </SelectContent>
              </Select>
              {billAvailable && (
                <p className="mt-1 text-xs text-muted-foreground">
                  The bill must be uploaded below before this can be submitted.
                </p>
              )}
            </div>
            <div>
              <Label htmlFor="reimb-description">Description <span className="text-xs text-muted-foreground">(min 10 characters)</span></Label>
              <Textarea id="reimb-description" placeholder="Describe the expense in detail..." value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                required minLength={10} maxLength={500} rows={3} />
              <p className="text-xs text-muted-foreground mt-1">{formData.description.length}/500</p>
            </div>
            <div>
              <Label htmlFor="reimb-receipts">
                Upload Bill / Receipts (Max 5 files)
                {billAvailable && <span className="text-destructive"> *</span>}
              </Label>
              <label htmlFor="reimb-receipts" className="flex items-center justify-center w-full h-24 mt-2 border-2 border-dashed border-border rounded-md cursor-pointer hover:border-primary transition">
                <span className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Upload className="h-5 w-5" />
                  {files ? `${files.length} file(s) selected` : 'Click to upload receipts'}
                </span>
                <input id="reimb-receipts" type="file" className="sr-only" multiple accept="image/*,.pdf" onChange={(e) => setFiles(e.target.files)} />
              </label>
              <p className="text-xs text-muted-foreground mt-1">Accepted: JPG, PNG, PDF. Max 5MB per file.</p>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={closeDialog} disabled={submitting}>Cancel</Button>
              <SubmitButton pending={submitting} pendingText="Submitting…">Submit Request</SubmitButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default ReimbursementForm;
