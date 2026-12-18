"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Download, FileText, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/use-toast";
import { useSocketEvent } from "@/lib/socket";
import { describeRequestError } from "@/lib/api/requestError";
import { AppointmentLetter, appointmentLetterAPI, formatDay, formatPaise } from "@/lib/api/appointmentLetterAPI";

/**
 * The signed-in team member's issued appointment letters: read, download and
 * accept. Renders nothing extra when there are none, beyond a short note.
 */
export default function MyAppointmentLetters() {
  const [letters, setLetters] = useState<AppointmentLetter[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [accepting, setAccepting] = useState<AppointmentLetter | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setLetters(await appointmentLetterAPI.mine());
      setError(null);
    } catch (err) {
      setError(describeRequestError(err, "Your appointment letters could not be loaded."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useSocketEvent("appointmentLetter:changed", () => load(), [load], true);

  const download = async (letter: AppointmentLetter) => {
    setDownloading(letter._id);
    try {
      await appointmentLetterAPI.downloadPdf(letter);
    } catch (err) {
      toast({ title: "Could not download the letter", description: describeRequestError(err, "Please try again."), variant: "destructive" });
    } finally {
      setDownloading(null);
    }
  };

  const accept = async () => {
    if (!accepting) return;
    setBusy(true);
    try {
      await appointmentLetterAPI.accept(accepting._id);
      toast({ title: "Letter accepted" });
      setAccepting(null);
      await load();
    } catch (err) {
      toast({ title: "Could not accept the letter", description: describeRequestError(err, "Please try again."), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FileText className="h-5 w-5" /> My appointment letter
        </CardTitle>
        <CardDescription>Letters issued to you. Accept a letter once you have read its terms.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        ) : error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : letters.length === 0 ? (
          <p className="text-sm text-muted-foreground">No appointment letter has been issued to you yet.</p>
        ) : (
          letters.map((letter) => (
            <div key={letter._id} className="flex flex-col gap-3 rounded-lg border border-border p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-foreground">{letter.letterNumber ?? "Appointment letter"}</span>
                  {letter.status === "accepted" ? (
                    <Badge variant="success">Accepted {formatDay(letter.acceptedAt)}</Badge>
                  ) : (
                    <Badge variant="info">Awaiting your acceptance</Badge>
                  )}
                </div>
                <p className="text-sm text-muted-foreground">
                  {letter.designation} · {letter.department} · joining {formatDay(letter.joiningDate)}
                  {typeof letter.ctcAnnualPaise === "number" ? ` · CTC ${formatPaise(letter.ctcAnnualPaise)} a year` : ""}
                </p>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => download(letter)} disabled={downloading === letter._id}>
                  {downloading === letter._id ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Download className="mr-1 h-4 w-4" />}
                  PDF
                </Button>
                {letter.status === "issued" && (
                  <Button size="sm" onClick={() => setAccepting(letter)}>
                    <CheckCircle2 className="mr-1 h-4 w-4" /> Accept
                  </Button>
                )}
              </div>
            </div>
          ))
        )}
      </CardContent>

      <Dialog open={!!accepting} onOpenChange={(open) => !open && !busy && setAccepting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Accept your appointment letter?</DialogTitle>
            <DialogDescription>
              This records that you have read letter {accepting?.letterNumber ?? ""} and accept its terms. Download it first if you have not read it.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAccepting(null)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={accept} disabled={busy}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Accept
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
