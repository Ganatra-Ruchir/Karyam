"use client";

import { useCallback, useEffect, useState } from "react";
import { KeyRound, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/components/ui/use-toast";
import api from "@/lib/api/client";
import { describeRequestError } from "@/lib/api/requestError";
import AuthenticatorQr from "@/components/auth/AuthenticatorQr";
import RecoveryCodesPanel from "@/components/auth/RecoveryCodesPanel";

interface MfaStatus {
  enabled: boolean;
  required: boolean;
  enrolledAt?: string;
  recoveryCodesLeft: number;
}

type Mode = "setup" | "regenerate" | "disable" | null;

/** The signed-in person's authenticator-app two-step verification. */
export function TwoStepVerificationCard() {
  const { toast } = useToast();
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [mode, setMode] = useState<Mode>(null);
  const [setupKey, setSetupKey] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get("/auth/mfa");
      setStatus({ enabled: !!data.enabled, required: !!data.required, enrolledAt: data.enrolledAt, recoveryCodesLeft: data.recoveryCodesLeft ?? 0 });
    } catch (error) {
      toast({ title: "Error", description: describeRequestError(error, "Could not load two-step verification"), variant: "destructive" });
    }
  }, [toast]);

  useEffect(() => { void load(); }, [load]);

  const close = () => {
    setMode(null);
    setSetupKey(null);
    setCode("");
    setPassword("");
    setRecoveryCodes(null);
    void load();
  };

  const beginSetup = async () => {
    setBusy(true);
    try {
      const { data } = await api.post("/auth/mfa/setup");
      setSetupKey({ secret: data.secret, otpauthUrl: data.otpauthUrl });
      setMode("setup");
    } catch (error) {
      toast({ title: "Error", description: describeRequestError(error, "Could not start set-up"), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    setBusy(true);
    try {
      if (mode === "setup") {
        const { data } = await api.post("/auth/mfa/confirm", { code: code.trim() });
        setRecoveryCodes(data.recoveryCodes ?? []);
        toast({ title: "Two-step verification is on" });
      } else if (mode === "regenerate") {
        const { data } = await api.post("/auth/mfa/recovery-codes", { password, code: code.trim() });
        setRecoveryCodes(data.recoveryCodes ?? []);
      } else if (mode === "disable") {
        await api.delete("/auth/mfa", { data: { password, code: code.trim() } });
        toast({ title: "Two-step verification is off" });
        close();
      }
    } catch (error) {
      toast({ title: "Error", description: describeRequestError(error, "That did not work"), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const needsPassword = mode === "regenerate" || mode === "disable";
  const ready = code.trim().length >= 6 && (!needsPassword || password.length > 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Smartphone className="h-5 w-5" /> Two-step verification
          {status && (
            <Badge variant={status.enabled ? "default" : "secondary"}>{status.enabled ? "On" : "Off"}</Badge>
          )}
        </CardTitle>
        <CardDescription>
          A code from an authenticator app on your phone is asked for at sign-in, after your password.
          {status?.required && " Your organisation requires it."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {status?.enabled ? (
          <>
            <p className="text-sm text-muted-foreground">
              {status.recoveryCodesLeft} recovery code{status.recoveryCodesLeft === 1 ? "" : "s"} left.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setMode("regenerate")} disabled={busy}>
                <KeyRound className="mr-2 h-4 w-4" /> New recovery codes
              </Button>
              {!status.required && (
                <Button variant="outline" onClick={() => setMode("disable")} disabled={busy}>
                  Turn off
                </Button>
              )}
            </div>
          </>
        ) : (
          <Button onClick={beginSetup} disabled={busy || !status}>
            {busy ? "Preparing…" : "Set up"}
          </Button>
        )}
      </CardContent>

      <Dialog open={mode !== null} onOpenChange={(open) => { if (!open && !busy) close(); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {mode === "setup" ? "Set up two-step verification" : mode === "regenerate" ? "New recovery codes" : "Turn off two-step verification"}
            </DialogTitle>
            <DialogDescription>
              {recoveryCodes
                ? "Save these before closing."
                : mode === "setup"
                  ? "Scan the code with your authenticator app, then enter the 6-digit code it shows."
                  : mode === "regenerate"
                    ? "Your old recovery codes stop working. Confirm with your password and a current code."
                    : "Confirm with your password and a current code."}
            </DialogDescription>
          </DialogHeader>

          {recoveryCodes ? (
            <RecoveryCodesPanel codes={recoveryCodes} />
          ) : (
            <div className="space-y-4">
              {mode === "setup" && setupKey && <AuthenticatorQr otpauthUrl={setupKey.otpauthUrl} secret={setupKey.secret} />}
              {needsPassword && (
                <div className="space-y-2">
                  <Label htmlFor="mfa-password">Current password</Label>
                  <Input id="mfa-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} disabled={busy} />
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="mfa-card-code">{mode === "setup" ? "Code from the app" : "Code from the app or a recovery code"}</Label>
                <Input
                  id="mfa-card-code"
                  autoComplete="one-time-code"
                  inputMode={mode === "setup" ? "numeric" : "text"}
                  maxLength={16}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  disabled={busy}
                />
              </div>
            </div>
          )}

          <DialogFooter>
            {recoveryCodes ? (
              <Button onClick={close}>Done</Button>
            ) : (
              <>
                <Button variant="outline" onClick={close} disabled={busy}>Cancel</Button>
                <Button onClick={submit} disabled={busy || !ready} variant={mode === "disable" ? "destructive" : "default"}>
                  {busy ? "Checking…" : mode === "setup" ? "Turn on" : mode === "regenerate" ? "Create new codes" : "Turn off"}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

export default TwoStepVerificationCard;
