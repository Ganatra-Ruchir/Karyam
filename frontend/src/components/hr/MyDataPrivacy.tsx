"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, FileJson, Loader2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ReasonDialog } from "@/components/ui/confirm-dialog";
import { SubmitButton } from "@/components/ui/submit-button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ErrorState } from "@/components/ui/error-state";
import { toast } from "@/components/ui/use-toast";
import { useRealtimeRefetch } from "@/hooks/useRealtimeRefetch";
import { describeRequestError } from "@/lib/api/requestError";
import { formatDate } from "@/lib/format";
import hrComplianceAPI, { type RetentionRequest } from "@/lib/api/hrComplianceAPI";

/** An approved export stays downloadable this long after the decision (server rule). */
const EXPORT_WINDOW_DAYS = 7;

const exportStillOpen = (r: RetentionRequest) =>
  r.type === "export"
  && (r.status === "approved" || r.status === "processed")
  && !!r.decidedAt
  && Date.now() - new Date(r.decidedAt).getTime() < EXPORT_WINDOW_DAYS * 24 * 60 * 60 * 1000;

const typeLabel = (r: RetentionRequest) => (r.type === "export" ? "Data export" : "Erasure (anonymisation)");

/**
 * A team member's own data rights: download what the organisation holds about
 * them now, and request an export or erasure that HR decides. Needs no
 * permission — every request is about the caller.
 */
export default function MyDataPrivacy() {
  const [requests, setRequests] = useState<RetentionRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [downloading, setDownloading] = useState(false);
  const [asking, setAsking] = useState<"export" | "anonymise" | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setRequests(await hrComplianceAPI.listMyRequests());
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useRealtimeRefetch("retention:requestChanged", load);

  const downloadNow = async () => {
    setDownloading(true);
    try {
      await hrComplianceAPI.downloadMyData();
    } catch (err) {
      toast({ title: "Download failed", description: describeRequestError(err, "Your data could not be downloaded."), variant: "destructive" });
    } finally {
      setDownloading(false);
    }
  };

  const downloadExport = async (id: string) => {
    try {
      await hrComplianceAPI.downloadExport(id);
    } catch (err) {
      toast({ title: "Download failed", description: describeRequestError(err, "The export could not be downloaded."), variant: "destructive" });
    }
  };

  const openTypes = new Set(requests.filter((r) => r.isOpen).map((r) => r.type));

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5" />
          My data
        </CardTitle>
        <CardDescription>
          Download the personal information we hold about you, or ask HR to erase it once you have left.
          Pay, PF and attendance books are kept for their statutory periods.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <SubmitButton type="button" variant="outline" pending={downloading} pendingText="Preparing…" onClick={downloadNow}>
            <Download className="mr-2 h-4 w-4" />
            Download my data
          </SubmitButton>
          <Button type="button" variant="outline" onClick={() => setAsking("export")} disabled={openTypes.has("export")}>
            <FileJson className="mr-2 h-4 w-4" />
            Request an export
          </Button>
          <Button type="button" variant="ghost" onClick={() => setAsking("anonymise")} disabled={openTypes.has("anonymise")}>
            Request erasure
          </Button>
        </div>

        {loading ? (
          <div className="flex justify-center py-4"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : error ? (
          <ErrorState compact error={error} fallback="Could not load your data requests." onRetry={load} />
        ) : requests.length === 0 ? (
          <p className="text-sm text-muted-foreground">You have not made any data requests.</p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {requests.map((r) => (
              <li key={r._id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">{typeLabel(r)}</p>
                  <p className="text-xs text-muted-foreground">
                    Requested {formatDate(r.createdAt)}
                    {r.decidedAt ? ` · decided ${formatDate(r.decidedAt)}` : ""}
                  </p>
                  {r.status === "rejected" && r.rejectionReason && (
                    <p className="mt-1 text-xs text-muted-foreground">Reason: {r.rejectionReason}</p>
                  )}
                  {r.status === "failed" && r.failureReason && (
                    <p className="mt-1 text-xs text-muted-foreground">{r.failureReason}</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={r.status} />
                  {exportStillOpen(r) && (
                    <SubmitButton type="button" size="sm" variant="outline" onClick={() => downloadExport(r._id)}>
                      <Download className="mr-1 h-4 w-4" />
                      Download
                    </SubmitButton>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}

        <ReasonDialog
          open={asking !== null}
          onOpenChange={(open) => { if (!open) setAsking(null); }}
          title={asking === "anonymise" ? "Request erasure of your data" : "Request a data export"}
          description={asking === "anonymise"
            ? "HR reviews the request. Personal details can only be erased after your separation and the retention period have passed."
            : "HR reviews the request; once approved, the export can be downloaded for 7 days."}
          label="Why are you asking?"
          minLength={5}
          confirmLabel="Send request"
          onSubmit={async (reason) => {
            const type = asking ?? "export";
            await hrComplianceAPI.createRequest({ type, reason });
            toast({ title: "Request sent", description: "HR will review it." });
            await load();
          }}
        />
      </CardContent>
    </Card>
  );
}
