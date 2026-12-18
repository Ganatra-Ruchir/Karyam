"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarClock, Plus } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "@/components/ui/use-toast";
import { describeRequestError } from "@/lib/api/requestError";
import compOffAPI, { CompOff, CompOffStatus } from "@/lib/api/compOffAPI";
import { addDaysKey, formatDayOnly, localDayKey } from "@/lib/utils/dayKey";

const STATUS_VARIANT: Record<CompOffStatus, "default" | "secondary" | "destructive" | "outline"> = {
  pending: "secondary",
  approved: "default",
  used: "outline",
  rejected: "destructive",
  expired: "outline",
};

const CLAIM_WINDOW_DAYS = 30;

export default function MyCompOffPage() {
  const [claims, setClaims] = useState<CompOff[]>([]);
  const [available, setAvailable] = useState<{ total: number; compOffs: CompOff[] }>({ total: 0, compOffs: [] });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [claimOpen, setClaimOpen] = useState(false);
  const [workedDate, setWorkedDate] = useState("");
  const [reason, setReason] = useState("");
  const [days, setDays] = useState<"1" | "0.5">("1");
  const [submitting, setSubmitting] = useState(false);

  const [withdrawing, setWithdrawing] = useState<CompOff | null>(null);
  const [withdrawBusy, setWithdrawBusy] = useState(false);

  const today = useMemo(() => localDayKey(), []);
  const earliest = useMemo(() => addDaysKey(today, -CLAIM_WINDOW_DAYS), [today]);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [mine, credits] = await Promise.all([compOffAPI.getMine(), compOffAPI.getMyAvailable()]);
      setClaims(mine);
      setAvailable(credits);
    } catch (error) {
      setLoadError(describeRequestError(error, "Could not load your comp-off"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const resetClaim = () => {
    setWorkedDate("");
    setReason("");
    setDays("1");
  };

  const submitClaim = async () => {
    if (!workedDate) {
      toast({ title: "Choose a date", description: "Pick the weekly off or holiday you worked.", variant: "destructive" });
      return;
    }
    if (!reason.trim()) {
      toast({ title: "Reason required", description: "Say what you worked on that day.", variant: "destructive" });
      return;
    }
    setSubmitting(true);
    try {
      await compOffAPI.claim({ workedDate, reason: reason.trim(), daysEarned: days === "0.5" ? 0.5 : 1 });
      toast({ title: "Claim submitted", description: "Your manager has been asked to approve it." });
      setClaimOpen(false);
      resetClaim();
      load();
    } catch (error) {
      toast({ title: "Claim not submitted", description: describeRequestError(error, "Could not submit the claim"), variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  const confirmWithdraw = async () => {
    if (!withdrawing) return;
    setWithdrawBusy(true);
    try {
      await compOffAPI.withdraw(withdrawing._id);
      toast({ title: "Claim withdrawn" });
      load();
    } catch (error) {
      toast({ title: "Not withdrawn", description: describeRequestError(error, "Could not withdraw the claim"), variant: "destructive" });
    } finally {
      setWithdrawBusy(false);
      setWithdrawing(null);
    }
  };

  const pendingCount = claims.filter(c => c.status === "pending").length;
  const nextExpiry = available.compOffs[0]?.expiryDate;

  return (
    <>
      <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="Comp-Off"
            description="Claim a day off for working a weekly off or a holiday, and see the credits you can still use."
            icon={CalendarClock}
            actions={
              <Button onClick={() => setClaimOpen(true)}>
                <Plus className="mr-2 h-4 w-4" /> Claim comp-off
              </Button>
            }
          />

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Available to use</CardDescription>
                <CardTitle className="text-3xl">{available.total}</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">day(s) of approved, unexpired comp-off</CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Next expiry</CardDescription>
                <CardTitle className="text-3xl">{nextExpiry ? formatDayOnly(nextExpiry) : "—"}</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">Unused comp-off lapses on its expiry date</CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Awaiting approval</CardDescription>
                <CardTitle className="text-3xl">{pendingCount}</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">claim(s) with your manager</CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Usable credits</CardTitle>
              <CardDescription>Spend these by applying for leave of type &quot;comp-off&quot;; the earliest-expiring credit is used first.</CardDescription>
            </CardHeader>
            <CardContent>
              {available.compOffs.length === 0 ? (
                <p className="text-sm text-muted-foreground">No usable comp-off right now.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Worked on</TableHead>
                      <TableHead>Earned</TableHead>
                      <TableHead>Left</TableHead>
                      <TableHead>Expires</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {available.compOffs.map(c => (
                      <TableRow key={c._id}>
                        <TableCell>{formatDayOnly(c.workedDate)}</TableCell>
                        <TableCell>{c.daysEarned}</TableCell>
                        <TableCell>{c.daysLeft ?? c.daysEarned - (c.daysUsed ?? 0)}</TableCell>
                        <TableCell>{formatDayOnly(c.expiryDate)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>My claims</CardTitle>
            </CardHeader>
            <CardContent>
              {loading ? (
                <p className="text-sm text-muted-foreground">Loading…</p>
              ) : loadError ? (
                <div className="flex items-center justify-between gap-4 rounded-md border border-border p-4">
                  <p className="text-sm text-destructive">{loadError}</p>
                  <Button variant="outline" size="sm" onClick={load}>Retry</Button>
                </div>
              ) : claims.length === 0 ? (
                <p className="text-sm text-muted-foreground">You have not claimed any comp-off yet.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Worked on</TableHead>
                      <TableHead>Days</TableHead>
                      <TableHead>Reason</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Expires</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {claims.map(c => (
                      <TableRow key={c._id}>
                        <TableCell>{formatDayOnly(c.workedDate)}</TableCell>
                        <TableCell>{c.daysEarned}{c.daysUsed ? ` (${c.daysUsed} used)` : ""}</TableCell>
                        <TableCell className="max-w-xs">
                          <p className="truncate" title={c.reason}>{c.reason}</p>
                          {c.status === "rejected" && c.rejectionReason && (
                            <p className="text-xs text-destructive">Rejected: {c.rejectionReason}</p>
                          )}
                        </TableCell>
                        <TableCell><Badge variant={STATUS_VARIANT[c.status]} className="capitalize">{c.status}</Badge></TableCell>
                        <TableCell>{formatDayOnly(c.expiryDate)}</TableCell>
                        <TableCell className="text-right">
                          {c.status === "pending" && (
                            <Button variant="ghost" size="sm" onClick={() => setWithdrawing(c)}>Withdraw</Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      </PageShell>

      <Dialog open={claimOpen} onOpenChange={(open) => { if (!submitting) { setClaimOpen(open); if (!open) resetClaim(); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Claim comp-off</DialogTitle>
            <DialogDescription>
              For a weekly off or holiday you worked in the last {CLAIM_WINDOW_DAYS} days. Your attendance for that day backs the claim.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="worked-date">Day worked</Label>
              <Input id="worked-date" type="date" min={earliest} max={today} value={workedDate} onChange={e => setWorkedDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="compoff-claim">Claim</Label>
              <Select value={days} onValueChange={v => setDays(v as "1" | "0.5")}>
                <SelectTrigger id="compoff-claim"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">Full day</SelectItem>
                  <SelectItem value="0.5">Half day</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">The hours you recorded that day cap what can be earned.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="claim-reason">What you worked on</Label>
              <Textarea id="claim-reason" value={reason} maxLength={1000} onChange={e => setReason(e.target.value)} rows={3} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={submitting} onClick={() => { setClaimOpen(false); resetClaim(); }}>Cancel</Button>
            <Button disabled={submitting} onClick={submitClaim}>{submitting ? "Submitting…" : "Submit claim"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!withdrawing} onOpenChange={(open) => { if (!open && !withdrawBusy) setWithdrawing(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Withdraw this claim?</AlertDialogTitle>
            <AlertDialogDescription>
              The claim for {formatDayOnly(withdrawing?.workedDate)} will be withdrawn. You can claim the day again while it is within {CLAIM_WINDOW_DAYS} days.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={withdrawBusy}>Keep it</AlertDialogCancel>
            <AlertDialogAction disabled={withdrawBusy} onClick={(e) => { e.preventDefault(); confirmWithdraw(); }}>Withdraw</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
