"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface AuthenticatorQrProps {
  otpauthUrl: string;
  secret: string;
}

/** QR code for an authenticator app, with the key spelled out for manual entry. */
export function AuthenticatorQr({ otpauthUrl, secret }: AuthenticatorQrProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(otpauthUrl, { margin: 1, width: 200 })
      .then((url) => { if (!cancelled) setDataUrl(url); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [otpauthUrl]);

  const grouped = secret.replace(/(.{4})/g, "$1 ").trim();

  return (
    <div className="space-y-3">
      <div className="flex justify-center">
        {dataUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={dataUrl} alt="QR code to add this account to an authenticator app" width={200} height={200} className="rounded-md border border-border bg-white p-1" />
        ) : (
          <div className="flex h-[200px] w-[200px] items-center justify-center rounded-md border border-border text-xs text-muted-foreground">
            {failed ? "The QR code could not be drawn. Enter the key below instead." : "Preparing QR code..."}
          </div>
        )}
      </div>
      <div className="space-y-1">
        <Label htmlFor="mfa-secret" className="text-xs text-muted-foreground">
          Can&apos;t scan? Enter this key in the app instead
        </Label>
        <Input id="mfa-secret" readOnly value={grouped} className="font-mono text-center text-sm" />
      </div>
    </div>
  );
}

export default AuthenticatorQr;
