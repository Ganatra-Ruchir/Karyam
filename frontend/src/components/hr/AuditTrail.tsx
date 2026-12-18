"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight, History, Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { ErrorState } from "@/components/ui/error-state";
import { useDebounce } from "@/hooks/useDebounce";
import { useRealtimeRefetch } from "@/hooks/useRealtimeRefetch";
import { formatDateTime, formatNumberIN } from "@/lib/format";
import { usePaginatedList } from "@/lib/api/pagination";
import hrComplianceAPI, {
  HR_AUDIT_ENTITY_TYPES,
  type AuditLogFilters,
  type HRAuditLogEntry,
} from "@/lib/api/hrComplianceAPI";

const ALL = "all";

const humanise = (value: string) =>
  value.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());

/**
 * One `changes` entry as a short phrase. The audit trail stores field names,
 * from/to states and counts by design, so this only formats what is there.
 */
function describeChange(key: string, value: unknown): string {
  if (Array.isArray(value)) return `${humanise(key)}: ${value.map(String).join(", ") || "none"}`;
  if (value && typeof value === "object") {
    const v = value as Record<string, unknown>;
    if ("from" in v || "to" in v) {
      const from = v.from === undefined || v.from === null ? "—" : String(v.from);
      const to = v.to === undefined || v.to === null ? "—" : String(v.to);
      return `${humanise(key)}: ${from} → ${to}`;
    }
    return humanise(key);
  }
  if (typeof value === "boolean") return `${humanise(key)}: ${value ? "yes" : "no"}`;
  if (value === undefined || value === null || value === "") return humanise(key);
  return `${humanise(key)}: ${String(value)}`;
}

interface AuditTrailProps {
  /** Pin the trail to one record (e.g. a team member's page). */
  entityType?: string;
  entityId?: string;
}

/**
 * The HR audit trail: who did what to which HR record, and when. Reads
 * GET /hr-compliance/audit-logs (view_audit_trail), one page at a time.
 */
export default function AuditTrail({ entityType: pinnedType, entityId: pinnedId }: AuditTrailProps = {}) {
  const [entityType, setEntityType] = useState(pinnedType ?? ALL);
  const [entityId, setEntityId] = useState(pinnedId ?? "");
  const [action, setAction] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const debouncedAction = useDebounce(action, 300);
  const debouncedEntityId = useDebounce(entityId.trim(), 300);

  const entityIdValid = !debouncedEntityId || /^[a-f0-9]{24}$/i.test(debouncedEntityId);

  const filters: AuditLogFilters = {
    entityType: entityType === ALL ? undefined : entityType,
    entityId: entityIdValid ? debouncedEntityId || undefined : undefined,
    action: debouncedAction.trim() || undefined,
    startDate: startDate || undefined,
    endDate: endDate || undefined,
  };

  const list = usePaginatedList<HRAuditLogEntry, AuditLogFilters>(
    (params, signal) => hrComplianceAPI.getAuditLogs(params, signal),
    { params: filters, pageSize: 25 },
  );
  useRealtimeRefetch("retention:requestChanged", list.refetch);

  const resetFilters = () => {
    setEntityType(pinnedType ?? ALL);
    setEntityId(pinnedId ?? "");
    setAction("");
    setStartDate("");
    setEndDate("");
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <History className="h-5 w-5" />
          Audit trail
        </CardTitle>
        <CardDescription>
          Every change to HR records — who made it and when. Changes are recorded by field name; values such as
          identity numbers or pay are never copied here.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="space-y-1">
            <Label htmlFor="audit-entity-type">Record type</Label>
            <Select value={entityType} onValueChange={setEntityType} disabled={!!pinnedType}>
              <SelectTrigger id="audit-entity-type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All record types</SelectItem>
                {HR_AUDIT_ENTITY_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>{humanise(t)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="audit-entity-id">Record id</Label>
            <Input
              id="audit-entity-id"
              value={entityId}
              onChange={(e) => setEntityId(e.target.value)}
              placeholder="24-character id"
              disabled={!!pinnedId}
              aria-invalid={!entityIdValid}
            />
            {!entityIdValid && <p className="text-xs text-destructive">Not a valid record id</p>}
          </div>
          <div className="space-y-1">
            <Label htmlFor="audit-action">Action</Label>
            <Input
              id="audit-action"
              value={action}
              onChange={(e) => setAction(e.target.value)}
              placeholder="e.g. document_downloaded"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="audit-from">From</Label>
            <Input id="audit-from" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="audit-to">To</Label>
            <Input id="audit-to" type="date" value={endDate} min={startDate || undefined} onChange={(e) => setEndDate(e.target.value)} />
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            {list.loading ? "Loading…" : `${formatNumberIN(list.total)} entr${list.total === 1 ? "y" : "ies"}`}
          </p>
          <Button type="button" variant="ghost" size="sm" onClick={resetFilters}>
            <RotateCcw className="mr-1 h-4 w-4" />
            Clear filters
          </Button>
        </div>

        {list.error ? (
          <ErrorState error={list.error} fallback="Could not load the audit trail." onRetry={list.refetch} />
        ) : (
          <div className="overflow-x-auto rounded-md border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Record</TableHead>
                  <TableHead>By</TableHead>
                  <TableHead>Changes</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.loading && list.items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="py-8 text-center">
                      <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
                    </TableCell>
                  </TableRow>
                ) : list.items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="py-8 text-center text-sm text-muted-foreground">
                      No audit entries match these filters.
                    </TableCell>
                  </TableRow>
                ) : (
                  list.items.map((log) => {
                    const changes = Object.entries(log.changes ?? {});
                    return (
                      <TableRow key={log._id}>
                        <TableCell className="whitespace-nowrap text-sm">{formatDateTime(log.timestamp)}</TableCell>
                        <TableCell className="text-sm font-medium">{humanise(log.action)}</TableCell>
                        <TableCell className="text-sm">
                          <Badge variant="outline">{humanise(log.entityType)}</Badge>
                          {log.entityId && (
                            <span className="ml-2 font-mono text-xs text-muted-foreground" title={log.entityId}>
                              …{log.entityId.slice(-6)}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-sm">
                          {log.performedBy?.name ?? <span className="text-muted-foreground">Unknown</span>}
                        </TableCell>
                        <TableCell className="max-w-md text-xs text-muted-foreground">
                          {changes.length === 0 ? "—" : (
                            <ul className="space-y-0.5">
                              {changes.map(([key, value]) => (
                                <li key={key} className="break-words">{describeChange(key, value)}</li>
                              ))}
                            </ul>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        )}

        {list.pages > 1 && (
          <div className="flex items-center justify-end gap-2">
            <span className="text-sm text-muted-foreground">
              Page {list.page} of {list.pages}
            </span>
            <Button type="button" variant="outline" size="sm" onClick={list.prevPage} disabled={!list.hasPrev || list.loading} aria-label="Previous page">
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={list.nextPage} disabled={!list.hasNext || list.loading} aria-label="Next page">
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
