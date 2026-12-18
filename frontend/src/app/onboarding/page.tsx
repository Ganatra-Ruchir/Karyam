"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { Button } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { Spinner } from "@/components/ui/spinner";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/components/ui/use-toast";
import { CheckCircle, FileText, Loader2, MailCheck, ShieldCheck } from "lucide-react";
import api from "@/lib/api/client";
import { openViaApi } from "@/lib/api/download";
import { formatDate } from "@/lib/format";
import { describeRequestError } from "@/lib/api/requestError";
import PolicyConfirmations, {
  allPolicyConfirmationsGiven,
  emptyPolicyConfirmations,
} from "@/components/policies/PolicyConfirmations";

/**
 * First-login onboarding.
 *
 * A new joiner must acknowledge every mandatory policy before the rest of the
 * application opens up. The backend refuses everything outside this flow (403
 * ONBOARDING_REQUIRED) until it is done, so this page is the only way forward.
 *
 * The descriptions shown are the real published policy records — company
 * policies, rules, responsibilities and code of conduct as HR uploaded them.
 * Nothing here restates policy content, which would only drift out of date.
 */

interface OutstandingPolicy {
  _id: string;
  title: string;
  description: string;
  category?: string;
  version: string;
  effectiveDate?: string;
  acknowledgmentType: string;
  /** Signing needs a code emailed to the team member first. */
  requiresOtp?: boolean;
}

interface OnboardingStatus {
  required: boolean;
  complete: boolean;
  teamMemberId: string | null;
  outstandingPolicies: OutstandingPolicy[];
}

export default function OnboardingPage() {
  const router = useRouter();
  const { user, loading, isAuthenticated } = useAuth();

  const [status, setStatus] = useState<OnboardingStatus | null>(null);
  const [fetching, setFetching] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [index, setIndex] = useState(0);
  const [signature, setSignature] = useState("");
  const [confirmations, setConfirmations] = useState(emptyPolicyConfirmations);
  const [submitting, setSubmitting] = useState(false);
  // Email code for policies that require one: sent → entered → verified.
  const [otpSent, setOtpSent] = useState(false);
  const [otp, setOtp] = useState("");
  const [otpVerified, setOtpVerified] = useState(false);
  const [otpBusy, setOtpBusy] = useState(false);
  const [openingFile, setOpeningFile] = useState(false);

  const resetOtp = () => {
    setOtpSent(false);
    setOtp("");
    setOtpVerified(false);
  };

  const fetchStatus = useCallback(async () => {
    try {
      setFetching(true);
      setLoadError(null);
      const response = await api.get("/auth/onboarding");
      setStatus(response.data?.data ?? null);
    } catch (error) {
      setLoadError(error);
    } finally {
      setFetching(false);
    }
  }, []);

  useEffect(() => {
    if (loading) return;
    if (!isAuthenticated) {
      router.replace("/login");
      return;
    }
    // The password gate comes first — the backend refuses this flow too until
    // the temporary password has been replaced.
    if (user?.mustChangePassword) {
      router.replace("/change-password");
      return;
    }
    fetchStatus();
  }, [loading, isAuthenticated, user, router, fetchStatus]);

  const finish = useCallback(async () => {
    try {
      await api.post("/auth/onboarding/complete");
      toast({ title: "Onboarding complete", description: "Welcome aboard." });
      // Full reload so AuthContext re-reads /auth/me and drops the gate.
      window.location.href = "/dashboard";
    } catch (error) {
      toast({
        title: "Could not complete onboarding",
        description: describeRequestError(error, "Please try again"),
        variant: "destructive",
      });
      fetchStatus();
    }
  }, [fetchStatus]);

  const sendOtp = async (policyId: string) => {
    setOtpBusy(true);
    try {
      await api.post("/policy-acknowledgments/send-otp", { policyId });
      setOtpSent(true);
      setOtp("");
      toast({ title: "Code sent", description: "Check your email for a 6-digit code." });
    } catch (error) {
      toast({ title: "Could not send the code", description: describeRequestError(error, "Please try again"), variant: "destructive" });
    } finally {
      setOtpBusy(false);
    }
  };

  const verifyOtp = async (policyId: string) => {
    setOtpBusy(true);
    try {
      await api.post("/policy-acknowledgments/verify-otp", { policyId, otp: otp.trim() });
      setOtpVerified(true);
      toast({ title: "Code verified", description: "You can now sign this policy." });
    } catch (error) {
      toast({ title: "Code not accepted", description: describeRequestError(error, "Please try again"), variant: "destructive" });
    } finally {
      setOtpBusy(false);
    }
  };

  const openPolicyFile = async (policy: OutstandingPolicy) => {
    setOpeningFile(true);
    try {
      // Through the API client so the request carries the session.
      await openViaApi(`/policies/${policy._id}/file`, `${policy.title}.pdf`);
    } catch (error) {
      toast({ title: "Could not open the document", description: describeRequestError(error, "Please try again"), variant: "destructive" });
    } finally {
      setOpeningFile(false);
    }
  };

  const handleAcknowledge = async () => {
    const policy = status?.outstandingPolicies[index];
    if (!policy || !status?.teamMemberId) return;

    if (!allPolicyConfirmationsGiven(confirmations)) {
      toast({ title: "Please tick all three confirmations", variant: "destructive" });
      return;
    }
    if (!signature.trim()) {
      toast({ title: "Please type your full name to sign", variant: "destructive" });
      return;
    }
    if (policy.requiresOtp && !otpVerified) {
      toast({ title: "Verify the emailed code first", variant: "destructive" });
      return;
    }

    setSubmitting(true);
    try {
      await api.post("/policy-acknowledgments", {
        teamMemberId: status.teamMemberId,
        policyId: policy._id,
        policyName: policy.title,
        policyVersion: policy.version,
        policyContent: policy.description,
        signature,
        ...confirmations,
        verificationMethod: policy.requiresOtp ? "otp" : "signature",
      });

      setSignature("");
      resetOtp();
      // Each policy is attested to on its own — never carry ticks forward.
      setConfirmations(emptyPolicyConfirmations());

      if (index < status.outstandingPolicies.length - 1) {
        setIndex(index + 1);
        toast({ title: `${policy.title} acknowledged` });
      } else {
        await finish();
      }
    } catch (error) {
      toast({
        title: "Could not record your acknowledgment",
        description: describeRequestError(error, "Please try again"),
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading || (fetching && !status)) {
    return <Spinner center size="lg" label="Loading your onboarding" className="min-h-screen bg-background" />;
  }

  if (!status) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <ErrorState
          error={loadError}
          title="Could not load your onboarding"
          fallback="Your onboarding could not be loaded"
          onRetry={fetchStatus}
        />
      </div>
    );
  }

  // Nothing mandatory outstanding: clear the flag rather than stranding them on
  // a page with no action. Can happen when HR unpublishes a policy mid-flow.
  if (status && status.outstandingPolicies.length === 0) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <Card className="w-full max-w-md text-center">
          <CardHeader>
            <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-950">
              <CheckCircle className="h-6 w-6 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            </div>
            <CardTitle>You&apos;re all set</CardTitle>
            <CardDescription>There are no policies left for you to acknowledge.</CardDescription>
          </CardHeader>
          <CardContent>
            <SubmitButton type="button" className="w-full" onClick={finish}>
              Continue to Karyam
            </SubmitButton>
          </CardContent>
        </Card>
      </div>
    );
  }

  const policy = status.outstandingPolicies[index];
  const total = status.outstandingPolicies.length;

  return (
    <div className="min-h-screen bg-background">
      <div className="absolute right-4 top-4 z-50">
        <ThemeToggle />
      </div>

      <div className="mx-auto max-w-3xl space-y-6 p-6 py-12">
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-primary" aria-hidden="true" />
            <h1 className="text-2xl font-bold tracking-tight">Welcome to Karyam</h1>
          </div>
          <p className="text-sm text-muted-foreground">
            Before you start, please read and accept the policies below. These cover the company
            policies, workplace rules, your responsibilities as a team member, and the code of
            conduct. You will need to accept every one of them to reach your dashboard.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{ width: `${(index / total) * 100}%` }}
            />
          </div>
          <span className="text-sm font-medium text-muted-foreground">
            {index + 1} of {total}
          </span>
        </div>

        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="text-xl">{policy.title}</CardTitle>
              {policy.category && <Badge variant="secondary">{policy.category}</Badge>}
              <Badge variant="outline">v{policy.version}</Badge>
            </div>
            {policy.effectiveDate && (
              <CardDescription>
                Effective {formatDate(policy.effectiveDate)}
              </CardDescription>
            )}
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="whitespace-pre-wrap rounded-lg border bg-muted/30 p-4 text-sm leading-relaxed">
              {policy.description}
            </div>

            <Button
              variant="outline"
              className="w-full"
              onClick={() => openPolicyFile(policy)}
              disabled={openingFile}
            >
              {openingFile ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileText className="mr-2 h-4 w-4" />}
              Open the full policy document
            </Button>

            <PolicyConfirmations
              value={confirmations}
              onChange={setConfirmations}
              idPrefix={`onboarding-${policy._id}`}
              disabled={submitting}
            />

            <div>
              <Label htmlFor="signature">Your Signature (type your full name)</Label>
              <Input
                id="signature"
                className="mt-2"
                value={signature}
                onChange={(e) => setSignature(e.target.value)}
                placeholder="Type your full name to acknowledge"
                disabled={submitting}
              />
            </div>

            {policy.requiresOtp && (
              <div className="space-y-3 rounded-lg border border-border p-4">
                <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                  <MailCheck className="h-4 w-4" aria-hidden="true" />
                  Email verification required
                </div>
                {otpVerified ? (
                  <p className="text-sm text-muted-foreground">Code verified. Sign below to accept.</p>
                ) : (
                  <>
                    <p className="text-sm text-muted-foreground">
                      This policy is signed with a code sent to your email.
                    </p>
                    {otpSent && (
                      <div className="space-y-2">
                        <Label htmlFor="policy-otp">6-digit code</Label>
                        <Input
                          id="policy-otp"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          maxLength={6}
                          value={otp}
                          onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
                          disabled={otpBusy}
                        />
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      {otpSent && (
                        <Button onClick={() => verifyOtp(policy._id)} disabled={otpBusy || otp.length !== 6}>
                          {otpBusy ? "Checking..." : "Verify code"}
                        </Button>
                      )}
                      <Button variant="outline" onClick={() => sendOtp(policy._id)} disabled={otpBusy}>
                        {otpSent ? "Send a new code" : "Email me a code"}
                      </Button>
                    </div>
                  </>
                )}
              </div>
            )}

            <Button
              className="w-full"
              onClick={handleAcknowledge}
              disabled={
                submitting || !allPolicyConfirmationsGiven(confirmations) || !signature.trim() ||
                (!!policy.requiresOtp && !otpVerified)
              }
            >
              {submitting ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle className="mr-2 h-4 w-4" />
              )}
              {index < total - 1 ? "Accept & Continue" : "Accept & Finish"}
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
