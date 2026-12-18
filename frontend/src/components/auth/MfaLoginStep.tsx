"use client";

import { useEffect, useRef, useState } from "react";
import { useAuth, type MfaEnrollmentKey } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ShieldCheck } from "lucide-react";
import AuthenticatorQr from "./AuthenticatorQr";
import RecoveryCodesPanel from "./RecoveryCodesPanel";

/**
 * The second sign-in step. An enrolled account enters a code from its
 * authenticator app (or a recovery code). An account that must have two-step
 * verification but has none sets it up here first.
 */
export function MfaLoginStep() {
  const { mfaChallenge, verifyMfaCode, startMfaEnrollment, confirmMfaEnrollment, finishMfaEnrollment, cancelMfa } = useAuth();
  const [code, setCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [enrollKey, setEnrollKey] = useState<MfaEnrollmentKey | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  const enrolling = mfaChallenge?.method === "enroll";

  // Requested once per challenge: each request issues a new key, which would
  // invalidate a QR code already scanned.
  const requestedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!enrolling || !mfaChallenge || requestedFor.current === mfaChallenge.mfaToken) return;
    requestedFor.current = mfaChallenge.mfaToken;
    void startMfaEnrollment().then((key) => { if (key) setEnrollKey(key); });
  }, [enrolling, mfaChallenge, startMfaEnrollment]);

  if (!mfaChallenge) return null;

  const codeOk = useRecovery ? code.trim().length >= 10 : /^\d{6}$/.test(code.trim());

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!codeOk) return;
    setBusy(true);
    try {
      if (enrolling) {
        const codes = await confirmMfaEnrollment(code.trim());
        if (codes) setRecoveryCodes(codes);
      } else {
        // Routing happens on the login page once the session lands.
        await verifyMfaCode(code.trim());
      }
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    setBusy(true);
    try {
      await finishMfaEnrollment();
    } finally {
      setBusy(false);
    }
  };

  if (recoveryCodes) {
    return (
      <div className="space-y-4">
        <RecoveryCodesPanel codes={recoveryCodes} />
        <Button className="w-full h-10" size="lg" onClick={finish} disabled={busy} loading={busy}>
          I have saved them — continue
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {enrolling && (
        enrollKey ? (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              Scan this with an authenticator app (Google Authenticator, Microsoft Authenticator, Authy…), then enter the
              6-digit code it shows.
            </p>
            <AuthenticatorQr otpauthUrl={enrollKey.otpauthUrl} secret={enrollKey.secret} />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Preparing your set-up key...</p>
        )
      )}

      <div className="space-y-2">
        <label htmlFor="mfa-code" className="text-sm font-medium text-foreground">
          {useRecovery ? "Recovery code" : "Authenticator code"}
        </label>
        <Input
          id="mfa-code"
          inputMode={useRecovery ? "text" : "numeric"}
          autoComplete="one-time-code"
          maxLength={useRecovery ? 16 : 6}
          placeholder={useRecovery ? "xxxxx-xxxxx" : "123456"}
          value={code}
          onChange={(e) => setCode(useRecovery ? e.target.value : e.target.value.replace(/\D/g, ""))}
          required
          disabled={busy || (enrolling && !enrollKey)}
          autoFocus
          className="h-10 tracking-[0.3em] text-center text-lg"
        />
      </div>

      <Button type="submit" disabled={busy || !codeOk} loading={busy} className="w-full h-10" size="lg">
        {!busy && <ShieldCheck className="h-4 w-4" />}
        {busy ? "Checking..." : enrolling ? "Turn on and sign in" : "Verify and sign in"}
      </Button>

      <div className="flex items-center justify-between text-sm">
        {!enrolling ? (
          <button
            type="button"
            onClick={() => { setUseRecovery(!useRecovery); setCode(""); }}
            disabled={busy}
            className="font-medium text-primary hover:text-primary/80 underline underline-offset-4 disabled:opacity-50 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {useRecovery ? "Use the authenticator app" : "Use a recovery code"}
          </button>
        ) : <span />}
        <button
          type="button"
          onClick={() => { setCode(""); setEnrollKey(null); cancelMfa(); }}
          disabled={busy}
          className="text-muted-foreground hover:text-foreground rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Use a different account
        </button>
      </div>
    </form>
  );
}

export default MfaLoginStep;
