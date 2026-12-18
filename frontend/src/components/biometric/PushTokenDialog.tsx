"use client";

import React from "react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/components/ui/use-toast";
import { Copy } from "lucide-react";

interface PushTokenDialogProps {
  open: boolean;
  serialNumber?: string;
  token: string | null;
  onClose: () => void;
}

const copy = async (value: string, what: string) => {
  try {
    await navigator.clipboard.writeText(value);
    toast({ title: "Copied", description: `${what} copied to the clipboard.` });
  } catch {
    toast({ title: "Could not copy", description: "Select the text and copy it manually.", variant: "destructive" });
  }
};

/**
 * Shows a push device's token and the server address to enter on the device.
 * The server keeps only a hash, so this is the one time the token is visible.
 */
export function PushTokenDialog({ open, serialNumber, token, onClose }: PushTokenDialogProps) {
  const apiBase = (process.env.NEXT_PUBLIC_API_URL ?? "").replace(/\/+$/, "");
  const devicePath = token ? `${apiBase}/api/biometric/d/${token}` : "";

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Device token</DialogTitle>
          <DialogDescription>
            Copy this now — it is not shown again. If it is lost, issue a new one from the
            machine&apos;s edit page; the old token then stops working.
          </DialogDescription>
        </DialogHeader>

        {token && (
          <div className="space-y-4">
            {serialNumber && (
              <p className="text-sm text-muted-foreground">
                Serial number: <span className="font-mono text-foreground">{serialNumber}</span>
              </p>
            )}
            <div className="space-y-2">
              <Label htmlFor="push-token">Token</Label>
              <div className="flex gap-2">
                <Input id="push-token" readOnly value={token} className="font-mono" />
                <Button type="button" variant="outline" size="icon" aria-label="Copy token" onClick={() => copy(token, "Token")}>
                  <Copy className="h-4 w-4" />
                </Button>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="push-url">Server address for the device (ADMS)</Label>
              <div className="flex gap-2">
                <Input id="push-url" readOnly value={devicePath} className="font-mono text-xs" />
                <Button type="button" variant="outline" size="icon" aria-label="Copy server address" onClick={() => copy(devicePath, "Server address")}>
                  <Copy className="h-4 w-4" />
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                The device appends <span className="font-mono">/iclock/cdata?SN=…</span> itself. Devices that let you set
                headers can instead call <span className="font-mono">/api/biometric/cdata</span> with an
                <span className="font-mono"> x-device-token</span> header.
              </p>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button onClick={onClose}>I have saved it</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default PushTokenDialog;
