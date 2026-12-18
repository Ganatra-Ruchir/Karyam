"use client";

import React, { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Plus, Clock, CheckCircle, XCircle, Banknote, Loader2 } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import selfServiceAPI from '@/lib/api/selfServiceAPI';
import leaveAPI, { LeaveType } from '@/lib/api/leaveAPI';
import { formatDate, formatINR } from '@/lib/format';
import { getErrorMessage } from '@/lib/errorHandler';
import { SubmitButton } from '@/components/ui/submit-button';

interface Encashment {
  _id: string;
  leaveType: string;
  days: number;
  amount: number;
  year: number;
  status: string;
  createdAt: string;
  processedDate?: string;
}

interface Props {
  onSuccess?: () => void;
}

const statusColor = (s: string) => ({ processed: 'bg-success-subtle text-success', approved: 'bg-info-subtle text-info', rejected: 'bg-error-subtle text-error', pending: 'bg-warning-subtle text-warning' }[s] ?? 'bg-muted text-foreground');
const statusIcon = (s: string) => ({ processed: <CheckCircle className="h-3 w-3" />, approved: <CheckCircle className="h-3 w-3" />, rejected: <XCircle className="h-3 w-3" />, pending: <Clock className="h-3 w-3" /> }[s] ?? <Clock className="h-3 w-3" />);

const LeaveEncashmentForm: React.FC<Props> = ({ onSuccess }) => {
  const [encashments, setEncashments] = useState<Encashment[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [fetching, setFetching] = useState(true);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formData, setFormData] = useState({ leaveType: '', days: 1, year: new Date().getFullYear() });

  useEffect(() => {
    fetchEncashments();
    leaveAPI.getLeaveTypes()
      .then(types => {
        const encashable = types.filter(t => t.encashmentAllowed);
        setLeaveTypes(encashable);
        if (encashable.length > 0) setFormData(f => ({ ...f, leaveType: encashable[0].type }));
      })
      .catch((err) => toast({ title: 'Absence types could not be loaded', description: getErrorMessage(err, 'Reload the page to try again'), variant: 'destructive' }));
  }, []);

  const fetchEncashments = async () => {
    try {
      setFetching(true);
      const data = await selfServiceAPI.getEncashments();
      setEncashments(Array.isArray(data) ? data : []);
    } catch (err) {
      toast({ title: 'Error', description: getErrorMessage(err, 'Failed to load encashment requests'), variant: 'destructive' });
    } finally {
      setFetching(false);
    }
  };

  const closeDialog = () => { setIsDialogOpen(false); setFormData(f => ({ ...f, days: 1 })); };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.leaveType) {
      toast({ title: 'Validation Error', description: 'Please select an absence type', variant: 'destructive' });
      return;
    }
    if (formData.days < 1) {
      toast({ title: 'Validation Error', description: 'Days must be at least 1', variant: 'destructive' });
      return;
    }
    const selectedType = leaveTypes.find(t => t.type === formData.leaveType);
    if (selectedType?.maxEncashmentDays && formData.days > selectedType.maxEncashmentDays) {
      toast({ title: 'Validation Error', description: `Maximum encashable days for this leave type is ${selectedType.maxEncashmentDays}`, variant: 'destructive' });
      return;
    }
    setSubmitting(true);
    try {
      const newRecord = await selfServiceAPI.createEncashment(formData);
      setEncashments((prev) => [newRecord, ...prev]);
      toast({ title: 'Success', description: 'Encashment request submitted successfully' });
      closeDialog();
      onSuccess?.();
    } catch (error) {
      toast({ title: 'Error', description: getErrorMessage(error, 'Failed to submit request'), variant: 'destructive' });
    } finally {
      setSubmitting(false);
    }
  };

  const selectedType = leaveTypes.find(t => t.type === formData.leaveType);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex justify-between items-center">
            <CardTitle>Absence Encashment Requests</CardTitle>
            <Button onClick={() => setIsDialogOpen(true)} disabled={leaveTypes.length === 0}>
              <Plus className="h-4 w-4 mr-2" />Request Encashment
            </Button>
          </div>
          {leaveTypes.length === 0 && !fetching && (
            <p className="text-xs text-warning mt-1">No encashable absence types configured in your policy.</p>
          )}
        </CardHeader>
        <CardContent>
          {fetching ? (
            <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
          ) : encashments.length === 0 ? (
            <p className="text-center text-muted-foreground py-8">No encashment requests found</p>
          ) : (
            <div className="space-y-3">
              {encashments.map((enc) => {
                const lt = leaveTypes.find(t => t.type === enc.leaveType);
                return (
                  <Card key={enc._id}>
                    <CardContent className="p-4">
                      <div className="flex items-center gap-2 mb-1">
                        <Banknote className="h-4 w-4 text-success" />
                        <h3 className="font-semibold">{lt?.displayName || enc.leaveType}</h3>
                        <Badge className={`flex items-center gap-1 ${statusColor(enc.status)}`}>
                          {statusIcon(enc.status)}<span className="ml-1">{enc.status}</span>
                        </Badge>
                      </div>
                      <p className="text-xl font-bold text-success mb-1">{formatINR(enc.amount ?? 0)}</p>
                      <div className="flex gap-4 text-xs text-muted-foreground">
                        <span>{enc.days} day(s)</span>
                        <span>Year: {enc.year}</span>
                        <span>Requested: {formatDate(enc.createdAt)}</span>
                      </div>
                      {enc.processedDate && (
                        <p className="text-xs text-success mt-1">Processed: {formatDate(enc.processedDate)}</p>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={isDialogOpen} onOpenChange={(open) => { if (!open) closeDialog(); else setIsDialogOpen(true); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Request Absence Encashment</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <Label id="encash-type-label">Absence Type</Label>
              <div className="mt-1 flex flex-wrap gap-2" role="group" aria-labelledby="encash-type-label">
                {leaveTypes.map(lt => (
                  <button
                    key={lt.type}
                    type="button"
                    onClick={() => setFormData(f => ({ ...f, leaveType: lt.type }))}
                    aria-pressed={formData.leaveType === lt.type}
                    className={`px-3 py-1.5 rounded-md border text-sm font-medium transition-all ${
                      formData.leaveType === lt.type
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-background border-border text-muted-foreground hover:bg-muted'
                    }`}
                  >
                    {lt.displayName || lt.type}
                    {lt.maxEncashmentDays > 0 && <span className="ml-1 text-xs opacity-70">(max {lt.maxEncashmentDays}d)</span>}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="encash-days">Number of Days</Label>
                <Input id="encash-days" type="number" min={1} max={selectedType?.maxEncashmentDays || 30} value={formData.days}
                  onChange={(e) => setFormData({ ...formData, days: Math.max(1, parseInt(e.target.value) || 1) })} required />
                {selectedType?.maxEncashmentDays && (
                  <p className="text-xs text-muted-foreground mt-0.5">max {selectedType.maxEncashmentDays} days</p>
                )}
              </div>
              <div>
                <Label htmlFor="encash-year">Year</Label>
                <Input id="encash-year" type="number" min={2020} max={new Date().getFullYear()} value={formData.year}
                  onChange={(e) => setFormData({ ...formData, year: parseInt(e.target.value) || new Date().getFullYear() })} required />
              </div>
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

export default LeaveEncashmentForm;
