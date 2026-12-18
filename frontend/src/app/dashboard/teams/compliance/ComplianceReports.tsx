"use client";

import { useEffect, useMemo, useState } from "react";
import { BarChart3, Download, FileText, Loader2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SubmitButton } from "@/components/ui/submit-button";
import { ErrorState } from "@/components/ui/error-state";
import { toast } from "@/components/ui/use-toast";
import { describeRequestError } from "@/lib/api/requestError";
import { formatDateTime, formatNumberIN } from "@/lib/format";
import hrComplianceAPI, { type ReportKind, type ReportResult } from "@/lib/api/hrComplianceAPI";

const REPORTS: Record<ReportKind, { label: string; description: string }> = {
  compliance: {
    label: "Policy compliance",
    description: "Per published policy: active team members it targets and how many hold a current acknowledgment.",
  },
  acknowledgments: {
    label: "Acknowledgments",
    description: "Every valid acknowledgment, with when and how it was given.",
  },
  audit: {
    label: "Policy access log",
    description: "Who opened, downloaded or acknowledged which policy, and when.",
  },
};

/** Rows shown on screen; the CSV and PDF downloads carry everything. */
const MAX_ROWS_SHOWN = 200;

const humanise = (key: string) =>
  key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

const cell = (value: unknown): string => {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "string" && ISO_DATE.test(value)) return formatDateTime(value);
  if (typeof value === "number") return formatNumberIN(value);
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
};

export default function ComplianceReports() {
  const [kind, setKind] = useState<ReportKind>("compliance");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [result, setResult] = useState<ReportResult | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [downloading, setDownloading] = useState<"csv" | "pdf" | null>(null);
  const [stats, setStats] = useState<Awaited<ReturnType<typeof hrComplianceAPI.getStatistics>> | null>(null);

  useEffect(() => {
    hrComplianceAPI.getStatistics().then(setStats).catch(() => setStats(null));
  }, []);

  const filters = { startDate: startDate || undefined, endDate: endDate || undefined };

  const run = async () => {
    setRunning(true);
    setError(null);
    try {
      setResult(await hrComplianceAPI.getReport(kind, filters));
    } catch (err) {
      setError(err);
      setResult(null);
    } finally {
      setRunning(false);
    }
  };

  const download = async (format: "csv" | "pdf") => {
    setDownloading(format);
    try {
      await hrComplianceAPI.downloadReport(kind, format, filters);
    } catch (err) {
      toast({
        title: "Download failed",
        description: describeRequestError(err, format === "csv" ? "There may be no rows to export for these filters." : "The report could not be downloaded."),
        variant: "destructive",
      });
    } finally {
      setDownloading(null);
    }
  };

  const columns = useMemo(() => {
    const rows = result?.data ?? [];
    const keys = new Set<string>();
    for (const row of rows.slice(0, MAX_ROWS_SHOWN)) Object.keys(row).forEach((k) => keys.add(k));
    keys.delete("policyId");
    return [...keys];
  }, [result]);

  const rows = result?.data ?? [];

  return (
    <div className="space-y-6">
      {stats && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            { label: "Published policies", value: stats.totalPolicies },
            { label: "Valid acknowledgments", value: stats.totalAcknowledgments },
            { label: "Policy access events", value: stats.totalAccessLogs },
            { label: "Active team members", value: stats.totalTeamMembers },
          ].map((s) => (
            <Card key={s.label}>
              <CardContent className="p-4">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">{s.label}</p>
                <p className="mt-1 text-2xl font-semibold text-foreground">{formatNumberIN(s.value)}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><BarChart3 className="h-5 w-5" />Reports</CardTitle>
          <CardDescription>{REPORTS[kind].description} Every report you run or download is recorded in the audit trail.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="report-kind">Report</Label>
              <Select value={kind} onValueChange={(v) => { setKind(v as ReportKind); setResult(null); setError(null); }}>
                <SelectTrigger id="report-kind"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(REPORTS) as ReportKind[]).map((k) => (
                    <SelectItem key={k} value={k}>{REPORTS[k].label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {kind !== "compliance" && (
              <>
                <div className="space-y-1">
                  <Label htmlFor="report-from">From</Label>
                  <Input id="report-from" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="report-to">To</Label>
                  <Input id="report-to" type="date" value={endDate} min={startDate || undefined} onChange={(e) => setEndDate(e.target.value)} />
                </div>
              </>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <SubmitButton type="button" pending={running} pendingText="Running…" onClick={run}>
              <FileText className="mr-2 h-4 w-4" />
              Run report
            </SubmitButton>
            <SubmitButton type="button" variant="outline" pending={downloading === "csv"} disabled={!!downloading} onClick={() => download("csv")}>
              <Download className="mr-2 h-4 w-4" />
              CSV
            </SubmitButton>
            <SubmitButton type="button" variant="outline" pending={downloading === "pdf"} disabled={!!downloading} onClick={() => download("pdf")}>
              <Download className="mr-2 h-4 w-4" />
              PDF
            </SubmitButton>
          </div>

          {error ? (
            <ErrorState error={error} fallback="Could not run the report." onRetry={run} />
          ) : running && !result ? (
            <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
          ) : result ? (
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">
                {formatNumberIN(rows.length)} row{rows.length === 1 ? "" : "s"} · generated {formatDateTime(result.generatedAt)}
                {rows.length > MAX_ROWS_SHOWN ? ` · showing the first ${MAX_ROWS_SHOWN}; download for all` : ""}
              </p>
              {rows.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">No records match these filters.</p>
              ) : (
                <div className="overflow-x-auto rounded-md border border-border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        {columns.map((c) => <TableHead key={c} className="whitespace-nowrap">{humanise(c)}</TableHead>)}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.slice(0, MAX_ROWS_SHOWN).map((row, i) => (
                        <TableRow key={String(row.policyId ?? i) + i}>
                          {columns.map((c) => (
                            <TableCell key={c} className="max-w-xs truncate text-sm" title={cell(row[c])}>
                              {c === "complianceRate" ? `${cell(row[c])}%` : cell(row[c])}
                            </TableCell>
                          ))}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Choose a report and run it to see the results here.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
