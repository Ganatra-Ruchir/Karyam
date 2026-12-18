"use client";

import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { CheckCircle, ArrowLeft, ArrowDown, FileCheck, Download, Mail } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import api from '@/lib/api';
import { describeRequestError } from '@/lib/api/requestError';
import { formatDate, formatDateTime } from '@/lib/format';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import PolicyConfirmations, {
  allPolicyConfirmationsGiven,
  emptyPolicyConfirmations,
} from '@/components/policies/PolicyConfirmations';

type PolicyForSigning = {
  _id: string;
  title: string;
  description: string;
  category: string;
  version: string;
  effectiveDate: string;
  fileName?: string;
  mimeType?: string;
  requiresOtp?: boolean;
  acknowledgmentType?: 'mandatory_immediate' | 'mandatory_grace' | 'optional';
  canAcknowledge: boolean;
  deadline?: string | null;
  acknowledgment?: { acknowledgedAt: string; policyVersion: string; verificationMethod: string } | null;
};

type DocumentView =
  | { kind: 'none' }
  | { kind: 'loading' }
  | { kind: 'pdf'; url: string }
  | { kind: 'text'; text: string }
  | { kind: 'download'; url: string }
  | { kind: 'error'; message: string };

export default function PolicyAcknowledgeDetailPage() {
  const params = useParams();
  const router = useRouter();
  const policyId = params?.id as string;
  const [policy, setPolicy] = useState<PolicyForSigning | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [signature, setSignature] = useState('');
  const [confirmations, setConfirmations] = useState(emptyPolicyConfirmations);
  const allConfirmed = allPolicyConfirmationsGiven(confirmations);
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpVerified, setOtpVerified] = useState(false);
  const [otpBusy, setOtpBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [hasScrolledToBottom, setHasScrolledToBottom] = useState(false);
  const [scrollProgress, setScrollProgress] = useState(0);
  const [loading, setLoading] = useState(true);
  const [document, setDocument] = useState<DocumentView>({ kind: 'none' });
  const contentRef = useRef<HTMLDivElement>(null);
  const { toast } = useToast();

  const loadDocument = useCallback(async (p: PolicyForSigning) => {
    if (!p.fileName) return;
    setDocument({ kind: 'loading' });
    try {
      const response = await api.get(`/policies/${p._id}/file`, { responseType: 'blob' });
      const blob: Blob = response.data;
      if (p.mimeType === 'application/pdf') {
        setDocument({ kind: 'pdf', url: URL.createObjectURL(blob) });
      } else if (p.mimeType === 'text/plain') {
        setDocument({ kind: 'text', text: await blob.text() });
      } else {
        setDocument({ kind: 'download', url: URL.createObjectURL(blob) });
      }
    } catch (error) {
      setDocument({ kind: 'error', message: describeRequestError(error, 'The policy document could not be loaded.') });
    }
  }, []);

  useEffect(() => {
    if (!policyId) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const response = await api.get(`/policies/published/${policyId}`);
        if (cancelled) return;
        setPolicy(response.data);
        void loadDocument(response.data);
      } catch (error) {
        if (!cancelled) setLoadError(describeRequestError(error, 'This policy could not be loaded.'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [policyId, loadDocument]);

  useEffect(() => () => {
    if (document.kind === 'pdf' || document.kind === 'download') URL.revokeObjectURL(document.url);
  }, [document]);

  /**
   * How much of the policy has been read. Reaching the end enables signing; a
   * policy short enough to fit the panel has nothing to scroll, so it counts as
   * read once it is fully visible.
   */
  const measureReadProgress = useCallback(() => {
    const element = contentRef.current;
    if (!element) return;
    const { scrollTop, scrollHeight, clientHeight } = element;
    const scrollable = scrollHeight - clientHeight;
    const fullyVisible = scrollable <= 0;
    setScrollProgress(fullyVisible ? 100 : Math.min((scrollTop / scrollable) * 100, 100));
    if (fullyVisible || scrollTop + clientHeight >= scrollHeight - 10) setHasScrolledToBottom(true);
  }, []);

  useEffect(() => {
    if (loading || !policy) return;
    const raf = requestAnimationFrame(measureReadProgress);
    window.addEventListener('resize', measureReadProgress);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', measureReadProgress);
    };
  }, [loading, policy, document, measureReadProgress]);

  const handleSendOTP = async () => {
    if (!policy) return;
    setOtpBusy(true);
    try {
      const response = await api.post('/policy-acknowledgments/send-otp', { policyId: policy._id });
      toast({ title: response.data?.message || 'A code has been sent to your email' });
      setOtpSent(true);
      setOtp('');
    } catch (error) {
      toast({ title: describeRequestError(error, 'The code could not be sent.'), variant: 'destructive' });
    } finally {
      setOtpBusy(false);
    }
  };

  const handleVerifyOTP = async () => {
    if (!policy) return;
    if (!/^\d{6}$/.test(otp.trim())) {
      toast({ title: 'Enter the 6-digit code from your email', variant: 'destructive' });
      return;
    }
    setOtpBusy(true);
    try {
      await api.post('/policy-acknowledgments/verify-otp', { policyId: policy._id, otp: otp.trim() });
      toast({ title: 'Code verified' });
      setOtpVerified(true);
    } catch (error) {
      const remaining = (error as { response?: { data?: { attemptsRemaining?: number } } })?.response?.data?.attemptsRemaining;
      toast({
        title: describeRequestError(error, 'That code is not valid.'),
        description: typeof remaining === 'number' ? `${remaining} attempt${remaining === 1 ? '' : 's'} left` : undefined,
        variant: 'destructive',
      });
    } finally {
      setOtpBusy(false);
    }
  };

  const handleAcknowledge = async () => {
    if (!policy || submitting) return;
    if (!allConfirmed) {
      toast({ title: 'Please tick all three confirmations', variant: 'destructive' });
      return;
    }
    if (!signature.trim()) {
      toast({ title: 'Please type your full name to sign', variant: 'destructive' });
      return;
    }
    if (policy.requiresOtp && !otpVerified) {
      toast({ title: 'Verify the emailed code first', variant: 'destructive' });
      return;
    }

    setSubmitting(true);
    try {
      await api.post('/policy-acknowledgments', {
        policyId: policy._id,
        signature: signature.trim(),
        ...confirmations,
      });
      toast({ title: 'Policy acknowledged' });
      router.push('/dashboard/policies');
    } catch (error) {
      toast({ title: describeRequestError(error, 'The acknowledgment could not be saved.'), variant: 'destructive' });
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <PageShell>
        <p className="text-muted-foreground">Loading policy...</p>
      </PageShell>
    );
  }

  if (!policy) {
    return (
      <PageShell>
          <div className="space-y-4">
            <p className="text-foreground">{loadError || 'Policy not found'}</p>
            <Button variant="outline" onClick={() => router.push('/dashboard/policies')}>
              <ArrowLeft className="h-4 w-4 mr-2" />
              Back to my policies
            </Button>
          </div>
      </PageShell>
    );
  }

  const signDisabled = submitting || !hasScrolledToBottom || !allConfirmed || !signature.trim()
    || (!!policy.requiresOtp && !otpVerified);

  return (
    <PageShell noPadding className="min-h-[calc(100vh-4rem)] md:h-[calc(100vh-4rem)] flex flex-col">
        <div className="border-b border-border bg-card p-4 md:p-6">
          <PageHeader
            className="mb-4"
            title={policy.title}
            description={`Category: ${policy.category} · Version: ${policy.version} · Effective: ${formatDate(policy.effectiveDate)}`}
            icon={FileCheck}
            breadcrumb={
              <Button variant="outline" size="sm" onClick={() => router.back()}>
                <ArrowLeft className="h-4 w-4 mr-2" />
                Back
              </Button>
            }
          />

          {policy.canAcknowledge && (
            <div>
              <div className="flex items-center justify-between mb-2">
                <p id="policy-review-progress" className="text-sm font-semibold leading-none">Document review progress</p>
                <span className="text-sm text-muted-foreground">{Math.round(scrollProgress)}%</span>
              </div>
              <div className="w-full bg-muted rounded-full h-2" role="progressbar" aria-labelledby="policy-review-progress" aria-valuenow={Math.round(scrollProgress)} aria-valuemin={0} aria-valuemax={100}>
                <div
                  className={`h-2 rounded-full transition-all duration-300 ${hasScrolledToBottom ? 'bg-success' : 'bg-primary'}`}
                  style={{ width: `${scrollProgress}%` }}
                />
              </div>
              {!hasScrolledToBottom && (
                <p className="text-xs text-warning mt-2 flex items-center gap-1">
                  <ArrowDown className="h-3 w-3" />
                  Scroll to the end of the policy before signing
                </p>
              )}
            </div>
          )}
        </div>

        <div className="flex-1 flex flex-col md:flex-row md:overflow-hidden">
          <div ref={contentRef} onScroll={measureReadProgress} className="flex-1 md:overflow-y-auto px-4 md:px-6 py-6">
            <div className="max-w-4xl mx-auto space-y-6">
              <Card>
                <CardContent className="p-6">
                  <h4 className="font-semibold mb-4">Policy description</h4>
                  <p className="text-sm whitespace-pre-wrap">{policy.description}</p>
                </CardContent>
              </Card>

              {policy.fileName && (
                <Card>
                  <CardContent className="p-6">
                    <h4 className="font-semibold mb-4">Policy document</h4>
                    {document.kind === 'loading' && <p className="text-sm text-muted-foreground">Loading document...</p>}
                    {document.kind === 'error' && <p className="text-sm text-error">{document.message}</p>}
                    {document.kind === 'pdf' && (
                      <iframe
                        src={document.url}
                        className="w-full rounded border border-border"
                        style={{ height: '1200px' }}
                        title={policy.fileName || 'Policy document'}
                      />
                    )}
                    {document.kind === 'text' && (
                      <pre className="text-sm whitespace-pre-wrap font-sans bg-muted/40 rounded p-4">{document.text}</pre>
                    )}
                    {document.kind === 'download' && (
                      <div className="flex flex-col sm:flex-row sm:items-center gap-3 rounded border border-border bg-muted/40 p-4">
                        <p className="text-sm flex-1">
                          {policy.fileName} cannot be previewed in the browser. Download and read it before signing.
                        </p>
                        <Button asChild variant="outline" size="sm">
                          <a href={document.url} download={policy.fileName}>
                            <Download className="h-4 w-4 mr-2" />
                            Download
                          </a>
                        </Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              )}

              <div className="h-24 flex items-center justify-center text-sm text-muted-foreground border-t border-border pt-4">
                <p>End of policy document</p>
              </div>
            </div>
          </div>

          <div className="w-full md:w-96 border-t md:border-t-0 md:border-l border-border bg-muted md:overflow-y-auto">
            <div className="p-6 space-y-4">
              <h3 className="font-semibold">Acknowledgment</h3>

              {policy.acknowledgment ? (
                <div className="rounded-lg border border-success bg-success-subtle p-4 text-sm space-y-1">
                  <p className="font-medium text-success flex items-center gap-2">
                    <CheckCircle className="h-4 w-4" />
                    You acknowledged this policy
                  </p>
                  <p className="text-muted-foreground">
                    Version {policy.acknowledgment.policyVersion} on{' '}
                    {formatDateTime(policy.acknowledgment.acknowledgedAt)}
                  </p>
                </div>
              ) : !policy.canAcknowledge ? (
                <p className="text-sm text-muted-foreground">
                  This policy is shown for reference. It is not assigned to you, or your account is not linked to a
                  team member record, so it cannot be acknowledged from here.
                </p>
              ) : (
                <>
                  {policy.deadline && policy.acknowledgmentType === 'mandatory_grace' && (
                    <Badge variant="outline">Due by {formatDate(policy.deadline)}</Badge>
                  )}

                  {policy.requiresOtp && (
                    <div className="space-y-2">
                      <p className="text-sm font-semibold leading-none flex items-center gap-2">
                        <Mail className="h-4 w-4" aria-hidden="true" />
                        Email verification required
                      </p>
                      {!otpSent ? (
                        <Button onClick={handleSendOTP} disabled={otpBusy} className="w-full" variant="outline">
                          {otpBusy ? 'Sending...' : 'Send code to my email'}
                        </Button>
                      ) : otpVerified ? (
                        <p className="text-sm text-success flex items-center gap-2">
                          <CheckCircle className="h-4 w-4" />
                          Code verified
                        </p>
                      ) : (
                        <div className="space-y-2">
                          <Label htmlFor="policy-otp" className="sr-only">Verification code</Label>
                          <Input
                            id="policy-otp"
                            value={otp}
                            onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                            placeholder="6-digit code"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            maxLength={6}
                          />
                          <div className="flex gap-2">
                            <Button onClick={handleVerifyOTP} disabled={otpBusy} className="flex-1">
                              {otpBusy ? 'Checking...' : 'Verify code'}
                            </Button>
                            <Button onClick={handleSendOTP} disabled={otpBusy} variant="outline">
                              Resend
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <PolicyConfirmations value={confirmations} onChange={setConfirmations} />

                  <div>
                    <Label htmlFor="policy-signature">Your signature (type your full name) *</Label>
                    <Input
                      id="policy-signature"
                      value={signature}
                      onChange={(e) => setSignature(e.target.value)}
                      placeholder="Type your full name to acknowledge"
                      maxLength={120}
                      className="mt-2"
                    />
                    <p className="text-xs text-muted-foreground mt-2">
                      Your name, the time, your IP address and the policy version are recorded with this acknowledgment.
                    </p>
                  </div>

                  <Button onClick={handleAcknowledge} className="w-full" disabled={signDisabled}>
                    <CheckCircle className="h-4 w-4 mr-2" />
                    {submitting ? 'Saving...' : !hasScrolledToBottom ? 'Read the full policy to continue' : 'Acknowledge policy'}
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>
    </PageShell>
  );
}
