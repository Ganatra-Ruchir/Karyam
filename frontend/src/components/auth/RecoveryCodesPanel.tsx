"use client";

import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/use-toast";
import { Copy, Download } from "lucide-react";

interface RecoveryCodesPanelProps {
  codes: string[];
}

/**
 * One-time display of recovery codes. Each code signs in once when the
 * authenticator is unavailable; the server keeps only hashes.
 */
export function RecoveryCodesPanel({ codes }: RecoveryCodesPanelProps) {
  const text = codes.join("\n");

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: "Copied", description: "Recovery codes copied to the clipboard." });
    } catch {
      toast({ title: "Could not copy", description: "Select the codes and copy them manually.", variant: "destructive" });
    }
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([`Karyam recovery codes\n\n${text}\n`], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "karyam-recovery-codes.txt";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Keep these somewhere safe. Each one signs you in once if you lose your phone. They will not be shown again.
      </p>
      <ul className="grid grid-cols-2 gap-2 rounded-md border border-border bg-muted p-3 font-mono text-sm text-foreground">
        {codes.map((code) => <li key={code}>{code}</li>)}
      </ul>
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" onClick={copy}>
          <Copy className="mr-2 h-4 w-4" /> Copy
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={download}>
          <Download className="mr-2 h-4 w-4" /> Download
        </Button>
      </div>
    </div>
  );
}

export default RecoveryCodesPanel;
