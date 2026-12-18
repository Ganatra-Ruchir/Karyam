"use client";

import React, { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Plus, Clock, CheckCircle, XCircle, FileText, Download, Loader2 } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import selfServiceAPI from '@/lib/api/selfServiceAPI';
import { formatDate } from '@/lib/format';
import { getErrorMessage } from '@/lib/errorHandler';
import { SubmitButton } from '@/components/ui/submit-button';

interface CertificateRequest {
  _id: string;
  type: string;
  purpose: string;
  addressedTo?: string;
  status: string;
  createdAt: string;
  issuedAt?: string;
  certificateUrl?: string;
  rejectionReason?: string;
}

interface Props {
  onSuccess?: () => void;
}

const defaultForm = { type: 'experience', purpose: '', addressedTo: '' };

const typeLabels: Record<string, string> = {
  experience: 'Experience Certificate', salary: 'Salary Certificate',
  // Keys are the backend CertificateRequest.type enum values — labels only are renamed.
  service: 'Service Certificate', noc: 'No Objection Certificate', other: 'Other Certificate',
};

const statusColor = (s: string) => ({ issued: 'bg-success-subtle text-success', approved: 'bg-info-subtle text-info', rejected: 'bg-error-subtle text-error', pending: 'bg-warning-subtle text-warning' }[s] ?? 'bg-muted text-muted-foreground');
const statusIcon = (s: string) => ({ issued: <CheckCircle className="h-3 w-3" />, approved: <CheckCircle className="h-3 w-3" />, rejected: <XCircle className="h-3 w-3" />, pending: <Clock className="h-3 w-3" /> }[s] ?? null);

const CertificateRequestForm: React.FC<Props> = ({ onSuccess }) => {
  const [requests, setRequests] = useState<CertificateRequest[]>([]);
  const [fetching, setFetching] = useState(true);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formData, setFormData] = useState(defaultForm);

  useEffect(() => { fetchRequests(); }, []);

  const fetchRequests = async () => {
    try {
      setFetching(true);
      const data = await selfServiceAPI.getCertificateRequests();
      setRequests(Array.isArray(data) ? data : []);
    } catch (error) {
      toast({ title: 'Error', description: getErrorMessage(error, 'Failed to load certificate requests'), variant: 'destructive' });
    } finally {
      setFetching(false);
    }
  };

  const closeDialog = () => { setIsDialogOpen(false); setFormData(defaultForm); };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (formData.purpose.trim().length < 10) {
      toast({ title: 'Validation Error', description: 'Purpose must be at least 10 characters', variant: 'destructive' });
      return;
    }
    setSubmitting(true);
    try {
      const newRecord = await selfServiceAPI.createCertificateRequest(formData);
      // Prepend the returned record directly — no re-fetch needed
      setRequests((prev) => [newRecord, ...prev]);
      toast({ title: 'Success', description: 'Certificate request submitted successfully' });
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
            <CardTitle>Certificate Requests</CardTitle>
            <Button onClick={() => setIsDialogOpen(true)}>
              <Plus className="h-4 w-4 mr-2" />Request Certificate
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {fetching ? (
            <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
          ) : requests.length === 0 ? (
            <p className="text-center text-muted-foreground py-8">No certificate requests found</p>
          ) : (
            <div className="space-y-3">
              {requests.map((req) => (
                <Card key={req._id}>
                  <CardContent className="p-4">
                    <div className="flex items-center gap-2 mb-1">
                      <FileText className="h-4 w-4 text-primary" />
                      <h3 className="font-semibold">{typeLabels[req.type] ?? req.type}</h3>
                      <Badge className={`flex items-center gap-1 ${statusColor(req.status)}`}>
                        {statusIcon(req.status)}<span className="ml-1">{req.status}</span>
                      </Badge>
                    </div>
                    <p className="text-sm text-muted-foreground mb-1"><span className="font-medium">Purpose:</span> {req.purpose}</p>
                    {req.addressedTo && (
                      <p className="text-sm text-muted-foreground mb-1"><span className="font-medium">Addressed To:</span> {req.addressedTo}</p>
                    )}
                    <p className="text-xs text-muted-foreground">Requested: {formatDate(req.createdAt)}</p>
                    {req.status === 'issued' && req.issuedAt && (
                      <div className="mt-2">
                        <p className="text-xs text-success mb-1">Issued: {formatDate(req.issuedAt)}</p>
                        {req.certificateUrl && (
                          <Button size="sm" variant="outline" asChild>
                            <a href={req.certificateUrl} target="_blank" rel="noopener noreferrer">
                              <Download className="h-3 w-3 mr-1" />Download Certificate
                            </a>
                          </Button>
                        )}
                      </div>
                    )}
                    {req.status === 'rejected' && req.rejectionReason && (
                      <p className="text-xs text-error mt-1">Rejection reason: {req.rejectionReason}</p>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={isDialogOpen} onOpenChange={(open) => { if (!open) closeDialog(); else setIsDialogOpen(true); }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Request Certificate</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <Label htmlFor="certificate-type">Certificate Type</Label>
              <Select value={formData.type} onValueChange={(v) => setFormData({ ...formData, type: v })}>
                <SelectTrigger id="certificate-type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="experience">Experience Certificate</SelectItem>
                  <SelectItem value="salary">Salary Certificate</SelectItem>
                  <SelectItem value="service">Service Certificate</SelectItem>
                  <SelectItem value="noc">No Objection Certificate (NOC)</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="certificate-purpose">Purpose <span className="text-xs text-muted-foreground">(min 10 characters)</span></Label>
              <Textarea id="certificate-purpose" placeholder="Explain why you need this certificate..." value={formData.purpose}
                onChange={(e) => setFormData({ ...formData, purpose: e.target.value })}
                required minLength={10} maxLength={500} rows={3} />
              <p className="text-xs text-muted-foreground mt-1">{formData.purpose.length}/500</p>
            </div>
            <div>
              <Label htmlFor="certificate-addressee">Addressed To <span className="text-xs text-muted-foreground">(Optional)</span></Label>
              <Input id="certificate-addressee" placeholder="e.g., To Whom It May Concern, Bank Name..." value={formData.addressedTo}
                onChange={(e) => setFormData({ ...formData, addressedTo: e.target.value })} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={closeDialog}>Cancel</Button>
              <SubmitButton pending={submitting} pendingText="Submitting…">Submit Request</SubmitButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default CertificateRequestForm;
