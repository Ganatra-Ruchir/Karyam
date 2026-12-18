"use client";

import React, { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Plus, Clock, CheckCircle, XCircle, Loader2 } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import selfServiceAPI from '@/lib/api/selfServiceAPI';
import { formatDate } from '@/lib/format';
import { getErrorMessage } from '@/lib/errorHandler';
import { SubmitButton } from '@/components/ui/submit-button';

interface PersonalInfoUpdate {
  _id: string;
  updateType: string;
  currentData: string;
  proposedData: string;
  reason: string;
  status: string;
  createdAt: string;
  approvedAt?: string;
  rejectionReason?: string;
}

interface Props {
  onSuccess?: () => void;
}

const defaultForm = { updateType: 'address', currentData: '', proposedData: '', reason: '' };

const statusColor = (s: string) => ({ approved: 'bg-success-subtle text-success', rejected: 'bg-error-subtle text-error', pending: 'bg-warning-subtle text-warning' }[s] ?? 'bg-muted text-muted-foreground');
const statusIcon = (s: string) => ({ approved: <CheckCircle className="h-3 w-3" />, rejected: <XCircle className="h-3 w-3" />, pending: <Clock className="h-3 w-3" /> }[s] ?? null);

const PersonalInfoUpdateForm: React.FC<Props> = ({ onSuccess }) => {
  const [updates, setUpdates] = useState<PersonalInfoUpdate[]>([]);
  const [fetching, setFetching] = useState(true);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formData, setFormData] = useState(defaultForm);

  useEffect(() => { fetchUpdates(); }, []);

  const fetchUpdates = async () => {
    try {
      setFetching(true);
      const data = await selfServiceAPI.getPersonalInfoUpdates();
      setUpdates(Array.isArray(data) ? data : []);
    } catch (error) {
      toast({ title: 'Error', description: getErrorMessage(error, 'Failed to load update requests'), variant: 'destructive' });
    } finally {
      setFetching(false);
    }
  };

  const closeDialog = () => { setIsDialogOpen(false); setFormData(defaultForm); };

  const handleSubmit = async () => {
    if (!formData.currentData.trim() || !formData.proposedData.trim()) {
      toast({ title: 'Validation Error', description: 'Current and proposed information are required', variant: 'destructive' });
      return;
    }
    if (formData.reason.trim().length < 10) {
      toast({ title: 'Validation Error', description: 'Reason must be at least 10 characters', variant: 'destructive' });
      return;
    }
    setSubmitting(true);
    try {
      const newRecord = await selfServiceAPI.createPersonalInfoUpdate(formData);
      setUpdates((prev) => [newRecord, ...prev]);
      toast({ title: 'Success', description: 'Update request submitted successfully' });
      closeDialog();
      onSuccess?.();
    } catch (error) {
      toast({ title: 'Error', description: getErrorMessage(error, 'Failed to submit request'), variant: 'destructive' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex justify-between items-center">
            <CardTitle>Personal Information Updates</CardTitle>
            <Button onClick={() => setIsDialogOpen(true)}>
              <Plus className="h-4 w-4 mr-2" />Request Update
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {fetching ? (
            <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
          ) : updates.length === 0 ? (
            <p className="text-center text-muted-foreground py-8">No update requests found</p>
          ) : (
            <div className="space-y-3">
              {updates.map((update) => (
                <Card key={update._id}>
                  <CardContent className="p-4">
                    <div className="flex items-center gap-2 mb-1">
                      <h3 className="font-semibold capitalize">{update.updateType} Update</h3>
                      <Badge className={`flex items-center gap-1 ${statusColor(update.status)}`}>
                        {statusIcon(update.status)}<span className="ml-1">{update.status}</span>
                      </Badge>
                    </div>
                    <p className="text-sm text-muted-foreground mb-1">{update.reason}</p>
                    <div className="text-xs text-muted-foreground space-y-0.5">
                      <p><span className="font-medium">Current:</span> {typeof update.currentData === 'object' ? JSON.stringify(update.currentData) : update.currentData}</p>
                      <p><span className="font-medium">Proposed:</span> {typeof update.proposedData === 'object' ? JSON.stringify(update.proposedData) : update.proposedData}</p>
                      <p>Requested: {formatDate(update.createdAt)}</p>
                    </div>
                    {update.status === 'approved' && update.approvedAt && (
                      <p className="text-xs text-success mt-1">Approved: {formatDate(update.approvedAt)}</p>
                    )}
                    {update.status === 'rejected' && update.rejectionReason && (
                      <p className="text-xs text-error mt-1">Rejection reason: {update.rejectionReason}</p>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={isDialogOpen} onOpenChange={(open) => { if (!open && !submitting) closeDialog(); else if (open) setIsDialogOpen(true); }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Request Personal Information Update</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="info-update-type">Update Type</Label>
              <Select value={formData.updateType} onValueChange={(v) => setFormData({ ...formData, updateType: v })}>
                <SelectTrigger id="info-update-type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="address">Address</SelectItem>
                  <SelectItem value="contact">Contact Information</SelectItem>
                  <SelectItem value="emergency">Emergency Contact</SelectItem>
                  <SelectItem value="bank">Bank Details</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="info-current">Current Information</Label>
              <Textarea id="info-current" placeholder="Enter your current information..." value={formData.currentData}
                onChange={(e) => setFormData({ ...formData, currentData: e.target.value })} required rows={3} />
            </div>
            <div>
              <Label htmlFor="info-proposed">Proposed Changes</Label>
              <Textarea id="info-proposed" placeholder="Enter the new/updated information..." value={formData.proposedData}
                onChange={(e) => setFormData({ ...formData, proposedData: e.target.value })} required rows={3} />
            </div>
            <div>
              <Label htmlFor="info-reason">Reason for Update <span className="text-xs text-muted-foreground">(min 10 characters)</span></Label>
              <Textarea id="info-reason" placeholder="Explain why this update is needed..." value={formData.reason}
                onChange={(e) => setFormData({ ...formData, reason: e.target.value })}
                required minLength={10} maxLength={500} rows={3} />
              <p className="text-xs text-muted-foreground mt-1">{formData.reason.length}/500</p>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={closeDialog} disabled={submitting}>Cancel</Button>
              <SubmitButton type="button" pending={submitting} pendingText="Submitting…" onClick={handleSubmit}>Submit Request</SubmitButton>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default PersonalInfoUpdateForm;
