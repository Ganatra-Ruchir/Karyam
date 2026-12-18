"use client";

import { useState, useEffect, useCallback } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { AlertCircle, FileText, CheckCircle, Download, Mail } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import api from '@/lib/api';
import { describeRequestError } from '@/lib/api/requestError';
import { formatDate } from '@/lib/format';
import PolicyConfirmations, {
  allPolicyConfirmationsGiven,
  emptyPolicyConfirmations,
} from './PolicyConfirmations';

interface PolicyComplianceModalProps {
  teamMemberId: string;
  onComplianceUpdate?: () => void;
  onBlockingStatusChange?: (isBlocked: boolean) => void;
}

type BlockingPolicy = {
  _id: string;
  title: string;
  description: string;
  category: string;
  version: string;
  effectiveDate: string;
  fileName?: string;
  mimeType?: string;
  requiresOtp?: boolean;
};

/**
 * Blocks the app until every "mandatory - immediate" policy aimed at the
 * signed-in team member is acknowledged. Signing always happens for the
 * caller's own record; the server decides who and what is signed.
 */
export default function PolicyComplianceModal({ teamMemberId, onComplianceUpdate, onBlockingStatusChange }: PolicyComplianceModalProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [blockingPolicies, setBlockingPolicies] = useState<BlockingPolicy[]>([]);
  const [currentPolicyIndex, setCurrentPolicyIndex] = useState(0);
  const [signature, setSignature] = useState('');
  const [confirmations, setConfirmations] = useState(emptyPolicyConfirmations);
  const [checked, setChecked] = useState(false);
  const [fileBlobUrl, setFileBlobUrl] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpVerified, setOtpVerified] = useState(false);
  const [otpBusy, setOtpBusy] = useState(false);
  const { toast } = useToast();

  const currentPolicy = blockingPolicies[currentPolicyIndex];

  const checkCompliance = useCallback(async () => {
    try {
      const response = await api.get(`/policies/compliance/${teamMemberId}`);
      const { hasBlockingPolicies, policies } = response.data;
      if (hasBlockingPolicies && policies?.mandatoryImmediate?.length > 0) {
        setBlockingPolicies(policies.mandatoryImmediate);
        setCurrentPolicyIndex(0);
        setIsOpen(true);
        onBlockingStatusChange?.(true);
      } else {
        onBlockingStatusChange?.(false);
      }
    } catch {
      // The banner and My Policies page report compliance too; a failed check
      // here must not lock the user out, so it fails open to "not blocked".
      onBlockingStatusChange?.(false);
    } finally {
      setChecked(true);
    }
  }, [teamMemberId, onBlockingStatusChange]);

  useEffect(() => {
    if (teamMemberId) void checkCompliance();
  }, [teamMemberId, checkCompliance]);

  useEffect(() => {
    setFileError(null);
    if (!currentPolicy?._id || !currentPolicy.fileName) {
      setFileBlobUrl(null);
      return;
    }
    let objectUrl: string | null = null;
    let cancelled = false;
    api.get(`/policies/${currentPolicy._id}/file`, { responseType: 'blob' })
      .then((res) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(res.data);
        setFileBlobUrl(objectUrl);
      })
      .catch((error) => {
        if (cancelled) return;
        setFileBlobUrl(null);
        setFileError(describeRequestError(error, 'The policy document could not be loaded.'));
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [currentPolicy?._id, currentPolicy?.fileName]);

  const resetForNext = () => {
    setSignature('');
    // Each policy is attested to on its own — never carry ticks or codes forward.
    setConfirmations(emptyPolicyConfirmations());
    setOtp('');
    setOtpSent(false);
    setOtpVerified(false);
  };

  const handleSendOTP = async () => {
    if (!currentPolicy) return;
    setOtpBusy(true);
    try {
      const response = await api.post('/policy-acknowledgments/send-otp', { policyId: currentPolicy._id });
      toast({ title: response.data?.message || 'A code has been sent to your email' });
      setOtpSent(true);
    } catch (error) {
      toast({ title: describeRequestError(error, 'The code could not be sent.'), variant: 'destructive' });
    } finally {
      setOtpBusy(false);
    }
  };

  const handleVerifyOTP = async () => {
    if (!currentPolicy || !/^\d{6}$/.test(otp)) {
      toast({ title: 'Enter the 6-digit code from your email', variant: 'destructive' });
      return;
    }
    setOtpBusy(true);
    try {
      await api.post('/policy-acknowledgments/verify-otp', { policyId: currentPolicy._id, otp });
      setOtpVerified(true);
    } catch (error) {
      toast({ title: describeRequestError(error, 'That code is not valid.'), variant: 'destructive' });
    } finally {
      setOtpBusy(false);
    }
  };

  const handleAcknowledge = async () => {
    if (!currentPolicy || submitting) return;
    if (!allPolicyConfirmationsGiven(confirmations)) {
      toast({ title: 'Please tick all three confirmations', variant: 'destructive' });
      return;
    }
    if (!signature.trim()) {
      toast({ title: 'Please type your full name to sign', variant: 'destructive' });
      return;
    }

    setSubmitting(true);
    try {
      await api.post('/policy-acknowledgments', {
        policyId: currentPolicy._id,
        signature: signature.trim(),
        ...confirmations,
      });
      toast({ title: `${currentPolicy.title} acknowledged` });
      resetForNext();
      if (currentPolicyIndex < blockingPolicies.length - 1) {
        setCurrentPolicyIndex(currentPolicyIndex + 1);
      } else {
        setIsOpen(false);
        setCurrentPolicyIndex(0);
        setBlockingPolicies([]);
        onBlockingStatusChange?.(false);
        onComplianceUpdate?.();
      }
    } catch (error) {
      toast({ title: describeRequestError(error, 'The acknowledgment could not be saved.'), variant: 'destructive' });
    } finally {
      setSubmitting(false);
    }
  };

  if (!checked || !currentPolicy) return null;

  const signDisabled = submitting || !allPolicyConfirmationsGiven(confirmations) || !signature.trim()
    || (!!currentPolicy.requiresOtp && !otpVerified);

  return (
    <Dialog open={isOpen} onOpenChange={() => {}}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-error">
            <AlertCircle className="h-6 w-6" />
            Policy acknowledgment required
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="bg-error-subtle border border-error rounded-lg p-4">
            <p className="text-sm text-error">
              <strong>Access is limited:</strong> acknowledge {blockingPolicies.length} required{' '}
              {blockingPolicies.length === 1 ? 'policy' : 'policies'} to continue.
            </p>
            <p className="text-sm text-error mt-2">Policy {currentPolicyIndex + 1} of {blockingPolicies.length}</p>
          </div>

          <div className="border-t border-border pt-4">
            <div className="flex items-start gap-3 mb-4">
              <FileText className="h-8 w-8 text-error flex-shrink-0" />
              <div>
                <h3 className="text-xl font-semibold">{currentPolicy.title}</h3>
                <div className="flex flex-wrap gap-2 mt-2">
                  <Badge variant="outline">{currentPolicy.category}</Badge>
                  <Badge variant="outline">Version {currentPolicy.version}</Badge>
                  <Badge variant="destructive">Mandatory - immediate</Badge>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <p className="text-sm font-semibold">Effective date</p>
                <p className="text-sm">{formatDate(currentPolicy.effectiveDate)}</p>
              </div>
              <div>
                <p className="text-sm font-semibold">Policy description</p>
                <p className="text-sm text-muted-foreground whitespace-pre-wrap">{currentPolicy.description}</p>
              </div>
              {fileError && <p className="text-sm text-error" role="alert">{fileError}</p>}
              {fileBlobUrl && (currentPolicy.mimeType === 'application/pdf' || currentPolicy.mimeType === 'text/plain') && (
                <iframe src={fileBlobUrl} className="w-full mt-2 rounded border border-border" style={{ height: '400px' }} title="Policy document" />
              )}
              {fileBlobUrl && currentPolicy.mimeType !== 'application/pdf' && currentPolicy.mimeType !== 'text/plain' && (
                <Button asChild variant="outline" size="sm">
                  <a href={fileBlobUrl} download={currentPolicy.fileName}>
                    <Download className="h-4 w-4 mr-2" />
                    Download {currentPolicy.fileName}
                  </a>
                </Button>
              )}
            </div>
          </div>

          {currentPolicy.requiresOtp && (
            <div className="border-t border-border pt-4 space-y-2">
              <p className="text-sm font-semibold flex items-center gap-2"><Mail className="h-4 w-4" />Email verification required</p>
              {otpVerified ? (
                <p className="text-sm text-success flex items-center gap-2"><CheckCircle className="h-4 w-4" />Code verified</p>
              ) : !otpSent ? (
                <Button variant="outline" onClick={handleSendOTP} disabled={otpBusy}>{otpBusy ? 'Sending...' : 'Send code to my email'}</Button>
              ) : (
                <div className="flex flex-col sm:flex-row gap-2">
                  <Label htmlFor="compliance-otp" className="sr-only">Verification code</Label>
                  <Input id="compliance-otp" value={otp} maxLength={6} inputMode="numeric" autoComplete="one-time-code"
                    placeholder="6-digit code" onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} />
                  <Button onClick={handleVerifyOTP} disabled={otpBusy}>{otpBusy ? 'Checking...' : 'Verify'}</Button>
                  <Button variant="outline" onClick={handleSendOTP} disabled={otpBusy}>Resend</Button>
                </div>
              )}
            </div>
          )}

          <div className="border-t border-border pt-4">
            <PolicyConfirmations value={confirmations} onChange={setConfirmations} idPrefix={`compliance-${currentPolicy._id}`} />
          </div>

          <div className="border-t border-border pt-4">
            <Label htmlFor="compliance-signature" className="text-sm font-semibold">Your signature (type your full name) *</Label>
            <Input id="compliance-signature" value={signature} maxLength={120} className="mt-2"
              onChange={(e) => setSignature(e.target.value)} placeholder="Type your full name to acknowledge" />
          </div>

          <Button onClick={handleAcknowledge} variant="destructive" className="w-full" disabled={signDisabled}>
            <CheckCircle className="h-4 w-4 mr-2" />
            {submitting ? 'Saving...' : 'Acknowledge and continue'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
