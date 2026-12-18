"use client";

import { useCallback, useEffect, useState } from "react";
import { Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import { describeRequestError } from "@/lib/api/requestError";
import type { OrgMember, OrgMemberPage } from "@/lib/api/orgAPI";

const PAGE_SIZE = 20;

export interface OrgMembersDialogProps {
  /** Department or location whose members to show; null closes the dialog. */
  target: { _id: string; name: string } | null;
  /** "department" or "location", used in the wording. */
  kind: string;
  load: (id: string, page: number, limit: number, includeInactive: boolean) => Promise<OrgMemberPage>;
  onClose: () => void;
}

const fullName = (m: OrgMember) => `${m.firstName ?? ""} ${m.lastName ?? ""}`.trim();

/** Who belongs to a department or location — names and role only, a page at a time. */
export default function OrgMembersDialog({ target, kind, load, onClose }: OrgMembersDialogProps) {
  const [page, setPage] = useState(1);
  const [includeInactive, setIncludeInactive] = useState(false);
  const [result, setResult] = useState<OrgMemberPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setPage(1);
    setIncludeInactive(false);
    setResult(null);
    setError(null);
  }, [target?._id]);

  const fetchPage = useCallback(async () => {
    if (!target) return;
    setLoading(true);
    setError(null);
    try {
      setResult(await load(target._id, page, PAGE_SIZE, includeInactive));
    } catch (e) {
      setError(describeRequestError(e, `Could not load the ${kind}'s team members.`));
    } finally {
      setLoading(false);
    }
  }, [target, page, includeInactive, load, kind]);

  useEffect(() => {
    fetchPage();
  }, [fetchPage]);

  const pagination = result?.pagination;

  return (
    <Dialog open={target !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{target?.name ?? ""}: team members</DialogTitle>
          <DialogDescription>
            {pagination ? `${pagination.total} ${pagination.total === 1 ? "person" : "people"}` : "Loading…"}
            {includeInactive ? ", including inactive and former team members." : " currently active."}
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
          <span className="text-sm text-muted-foreground">Include inactive and former team members</span>
          <Switch
            checked={includeInactive}
            onCheckedChange={(checked) => {
              setIncludeInactive(checked);
              setPage(1);
            }}
            aria-label="Include inactive team members"
          />
        </div>

        <div className="max-h-80 overflow-y-auto">
          {loading && !result ? (
            <div className="space-y-2">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
            </div>
          ) : error ? (
            <p className="py-4 text-sm text-destructive">{error}</p>
          ) : (result?.data.length ?? 0) === 0 ? (
            <EmptyState
              icon={Users}
              title="No team members"
              description={`Nobody is assigned to this ${kind}${includeInactive ? "" : " right now"}.`}
            />
          ) : (
            <ul className="divide-y divide-border">
              {result?.data.map((member) => (
                <li key={member._id} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-foreground">{fullName(member)}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {[member.teamMemberId, member.position].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  {member.status && member.status !== "active" ? (
                    <Badge variant="secondary" className="capitalize">{member.status}</Badge>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>

        <DialogFooter className="flex-row items-center justify-between sm:justify-between">
          <span className="text-xs text-muted-foreground">
            {pagination && pagination.pages > 1 ? `Page ${pagination.page} of ${pagination.pages}` : ""}
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={loading || !pagination?.hasPrev}
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage((p) => p + 1)}
              disabled={loading || !pagination?.hasNext}
            >
              Next
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
