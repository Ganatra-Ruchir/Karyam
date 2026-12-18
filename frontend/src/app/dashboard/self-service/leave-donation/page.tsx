"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Gift, Plus } from "lucide-react";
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
import { toast } from "@/components/ui/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { describeRequestError } from "@/lib/api/requestError";
import leaveAPI, { LeaveBalanceEntry } from "@/lib/api/leaveAPI";
import leaveTransferAPI, { LeaveTransfer, LeaveTransferStatus, TransferParty } from "@/lib/api/leaveTransferAPI";
import { formatDate } from "@/lib/format";
import { ErrorState } from "@/components/ui/error-state";
import { SubmitButton } from "@/components/ui/submit-button";
import { ColleaguePicker, type ComboboxOption } from "@/components/hr/ColleaguePicker";

const MAX_DONATION_DAYS = 10;

const STATUS_VARIANT: Record<LeaveTransferStatus, "default" | "secondary" | "destructive"> = {
  pending: "secondary",
  approved: "default",
  rejected: "destructive",
};

const partyId = (p: TransferParty | string): string => (typeof p === "string" ? p : p._id);
const partyName = (p: TransferParty | string): string =>
  typeof p === "string" ? "Team Member" : `${p.firstName ?? ""} ${p.lastName ?? ""}`.trim() || "Team Member";

export default function LeaveDonationPage() {
  const { hasPermission } = useAuth();
  const mayApprove = hasPermission("approve_leave");

  const [transfers, setTransfers] = useState<LeaveTransfer[]>([]);
  const [balances, setBalances] = useState<LeaveBalanceEntry[]>([]);
  const [myId, setMyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);

  const [donateOpen, setDonateOpen] = useState(false);
  const [recipient, setRecipient] = useState<ComboboxOption | null>(null);
  const [leaveType, setLeaveType] = useState("");
  const [days, setDays] = useState("1");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [deciding, setDeciding] = useState<{ transfer: LeaveTransfer; status: "approved" | "rejected" } | null>(null);
  const [decisionNote, setDecisionNote] = useState("");
  const [decisionBusy, setDecisionBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [list, balance, me] = await Promise.all([
        leaveTransferAPI.list(),
        leaveAPI.getMyBalance().catch(() => null),
        leaveTransferAPI.myMemberId().catch(() => null),
      ]);
      setTransfers(list);
      setBalances(balance?.balances ?? []);
      setMyId(me);
    } catch (error) {
      setLoadError(error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Only a category with an allowance of its own can be given away.
  const donatable = useMemo(
    () => balances.filter(b => !b.unlimited && !b.isOverflow && b.leaveType !== "comp-off" && b.available > 0),
    [balances],
  );
  const selectedBalance = donatable.find(b => b.leaveType === leaveType);
  const pendingOut = useMemo(
    () => transfers
      .filter(t => t.status === "pending" && myId && partyId(t.donor) === myId && t.leaveType === leaveType)
      .reduce((sum, t) => sum + t.days, 0),
    [transfers, myId, leaveType],
  );
  const freeToDonate = Math.max(0, (selectedBalance?.available ?? 0) - pendingOut);

  const mine = transfers.filter(t => myId && (partyId(t.donor) === myId || partyId(t.recipient) === myId));
  const queue = transfers.filter(t => t.status === "pending" && (!myId || (partyId(t.donor) !== myId && partyId(t.recipient) !== myId)));

  const resetDonate = () => {
    setRecipient(null);
    setLeaveType("");
    setDays("1");
    setReason("");
  };

  const submitDonation = async () => {
    const amount = Number(days);
    if (!recipient) {
      toast({ title: "Choose a colleague", variant: "destructive" });
      return;
    }
    if (!leaveType) {
      toast({ title: "Choose a leave type", variant: "destructive" });
      return;
    }
    if (!Number.isFinite(amount) || amount < 0.5 || amount > MAX_DONATION_DAYS || (amount * 2) % 1 !== 0) {
      toast({ title: "Check the days", description: `Donate between 0.5 and ${MAX_DONATION_DAYS} days, in half days.`, variant: "destructive" });
      return;
    }
    if (amount > freeToDonate) {
      toast({ title: "Not enough leave", description: `You have ${freeToDonate} day(s) of ${leaveType} free to donate.`, variant: "destructive" });
      return;
    }
    if (!reason.trim()) {
      toast({ title: "Reason required", variant: "destructive" });
      return;
    }
    setSubmitting(true);
    try {
      await leaveTransferAPI.donate({ recipient: recipient.value, leaveType, days: amount, reason: reason.trim() });
      toast({ title: "Donation submitted", description: "HR will review it; the days move only once it is approved." });
      setDonateOpen(false);
      resetDonate();
      load();
    } catch (error) {
      toast({ title: "Donation not submitted", description: describeRequestError(error, "Could not submit the donation"), variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  const submitDecision = async () => {
    if (!deciding) return;
    const note = decisionNote.trim();
    if (deciding.status === "rejected" && !note) {
      toast({ title: "Reason required", description: "Say why the donation is rejected.", variant: "destructive" });
      return;
    }
    setDecisionBusy(true);
    try {
      await leaveTransferAPI.decide(deciding.transfer._id, deciding.status, note || undefined);
      toast({ title: deciding.status === "approved" ? "Donation approved" : "Donation rejected" });
      setDeciding(null);
      setDecisionNote("");
      load();
    } catch (error) {
      toast({ title: "Not decided", description: describeRequestError(error, "Could not record the decision"), variant: "destructive" });
    } finally {
      setDecisionBusy(false);
    }
  };

  const transferTable = (rows: LeaveTransfer[], withActions: boolean) => (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>From</TableHead>
          <TableHead>To</TableHead>
          <TableHead>Leave type</TableHead>
          <TableHead>Days</TableHead>
          <TableHead>Reason</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Filed</TableHead>
          {withActions && <TableHead className="text-right">Decision</TableHead>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map(t => (
          <TableRow key={t._id}>
            <TableCell>{myId && partyId(t.donor) === myId ? "You" : partyName(t.donor)}</TableCell>
            <TableCell>{myId && partyId(t.recipient) === myId ? "You" : partyName(t.recipient)}</TableCell>
            <TableCell className="capitalize">{t.leaveType}</TableCell>
            <TableCell>{t.days}</TableCell>
            <TableCell className="max-w-xs">
              <p className="truncate" title={t.reason}>{t.reason}</p>
              {t.status === "rejected" && t.rejectionReason && (
                <p className="text-xs text-destructive">Rejected: {t.rejectionReason}</p>
              )}
            </TableCell>
            <TableCell><Badge variant={STATUS_VARIANT[t.status]} className="capitalize">{t.status}</Badge></TableCell>
            <TableCell>{formatDate(t.createdAt)}</TableCell>
            {withActions && (
              <TableCell className="text-right">
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="outline" onClick={() => { setDecisionNote(""); setDeciding({ transfer: t, status: "rejected" }); }}>Reject</Button>
                  <Button size="sm" onClick={() => { setDecisionNote(""); setDeciding({ transfer: t, status: "approved" }); }}>Approve</Button>
                </div>
              </TableCell>
            )}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );

  return (
    <>
      <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="Leave Donation"
            description="Give some of your unused leave to a colleague who needs it. HR approves each donation before the days move."
            icon={Gift}
            actions={
              <Button onClick={() => setDonateOpen(true)} disabled={loading || donatable.length === 0}>
                <Plus className="mr-2 h-4 w-4" /> Donate leave
              </Button>
            }
          />

          {loadError !== null && (
            <ErrorState compact error={loadError} fallback="Could not load leave donations" onRetry={load} />
          )}

          <Card>
            <CardHeader>
              <CardTitle>What you can donate</CardTitle>
              <CardDescription>Categories with an annual allowance. Pending donations are held back until decided.</CardDescription>
            </CardHeader>
            <CardContent>
              {loading ? (
                <p className="text-sm text-muted-foreground">Loading…</p>
              ) : donatable.length === 0 ? (
                <p className="text-sm text-muted-foreground">You have no leave available to donate right now.</p>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {donatable.map(b => (
                    <div key={b.leaveType} className="rounded-md border border-border bg-card p-3">
                      <p className="text-sm capitalize text-muted-foreground">{b.leaveType}</p>
                      <p className="text-2xl font-semibold text-foreground">{b.available}</p>
                      <p className="text-xs text-muted-foreground">day(s) available</p>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>My donations</CardTitle>
              <CardDescription>Leave you gave and leave you received.</CardDescription>
            </CardHeader>
            <CardContent>
              {loading ? (
                <p className="text-sm text-muted-foreground">Loading…</p>
              ) : mine.length === 0 ? (
                <p className="text-sm text-muted-foreground">No donations yet.</p>
              ) : transferTable(mine, false)}
            </CardContent>
          </Card>

          {mayApprove && (
            <Card>
              <CardHeader>
                <CardTitle>Donations awaiting a decision</CardTitle>
                <CardDescription>Decided by an organisation-wide leave approver who is neither the donor nor the recipient.</CardDescription>
              </CardHeader>
              <CardContent>
                {loading ? (
                  <p className="text-sm text-muted-foreground">Loading…</p>
                ) : queue.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nothing is waiting for you.</p>
                ) : transferTable(queue, true)}
              </CardContent>
            </Card>
          )}
        </div>
      </PageShell>

      <Dialog open={donateOpen} onOpenChange={(open) => { if (!submitting) { setDonateOpen(open); if (!open) resetDonate(); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Donate leave</DialogTitle>
            <DialogDescription>The days leave your balance only when the donation is approved.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="donation-recipient">Colleague</Label>
              <ColleaguePicker id="donation-recipient" value={recipient} onChange={setRecipient} placeholder="Search by name, position or department" />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="donation-leave-type">Leave type</Label>
                <Select value={leaveType} onValueChange={setLeaveType}>
                  <SelectTrigger id="donation-leave-type"><SelectValue placeholder="Choose" /></SelectTrigger>
                  <SelectContent>
                    {donatable.map(b => (
                      <SelectItem key={b.leaveType} value={b.leaveType} className="capitalize">{b.leaveType}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {leaveType && <p className="text-xs text-muted-foreground">{freeToDonate} day(s) free to donate</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="donation-days">Days</Label>
                <Input id="donation-days" type="number" min={0.5} max={MAX_DONATION_DAYS} step={0.5} value={days} onChange={e => setDays(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="donation-reason">Reason</Label>
              <Textarea id="donation-reason" rows={3} maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={submitting} onClick={() => { setDonateOpen(false); resetDonate(); }}>Cancel</Button>
            <SubmitButton type="button" pending={submitting} pendingText="Submitting…" onClick={submitDonation}>Submit donation</SubmitButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!deciding} onOpenChange={(open) => { if (!open && !decisionBusy) setDeciding(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{deciding?.status === "approved" ? "Approve donation" : "Reject donation"}</DialogTitle>
            <DialogDescription>
              {deciding && `${deciding.transfer.days} day(s) of ${deciding.transfer.leaveType} from ${partyName(deciding.transfer.donor)} to ${partyName(deciding.transfer.recipient)}.`}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="decision-note">{deciding?.status === "rejected" ? "Reason (required)" : "Note (optional)"}</Label>
            <Textarea id="decision-note" rows={3} maxLength={1000} value={decisionNote} onChange={e => setDecisionNote(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={decisionBusy} onClick={() => setDeciding(null)}>Cancel</Button>
            <SubmitButton
              type="button"
              variant={deciding?.status === "rejected" ? "destructive" : "default"}
              pending={decisionBusy}
              pendingText="Saving…"
              onClick={submitDecision}
            >
              {deciding?.status === "approved" ? "Approve" : "Reject"}
            </SubmitButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
