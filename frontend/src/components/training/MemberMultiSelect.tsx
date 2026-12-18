"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Search, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { useDebounce } from "@/hooks/useDebounce";
import { describeRequestError } from "@/lib/api/requestError";
import { teamsAPI, type DirectoryMember } from "@/lib/api/teamMembersAPI";

const PAGE_SIZE = 25;

const nameOf = (m: Pick<DirectoryMember, "firstName" | "lastName" | "teamMemberId">) =>
  `${m.firstName ?? ""} ${m.lastName ?? ""}`.trim() || m.teamMemberId || "Unnamed";

interface Props {
  /** Selected members, in the order they were picked. */
  value: DirectoryMember[];
  onChange: (members: DirectoryMember[]) => void;
  disabled?: boolean;
  id?: string;
}

/**
 * Pick several active team members.
 *
 * Searches the server and pages on demand, so it reaches everyone in an
 * organisation of any size; the earlier list was one request that stopped at
 * the first page.
 */
export default function MemberMultiSelect({ value, onChange, disabled, id }: Props) {
  const [query, setQuery] = useState("");
  const debounced = useDebounce(query, 250);
  const [rows, setRows] = useState<DirectoryMember[]>([]);
  const [page, setPage] = useState(1);
  const [hasNext, setHasNext] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (nextPage: number, search: string) => {
    setLoading(true);
    setError(null);
    try {
      const result = await teamsAPI.searchDirectory({ search, page: nextPage, limit: PAGE_SIZE });
      setRows((prev) => (nextPage === 1 ? result.data : [...prev, ...result.data]));
      setPage(nextPage);
      setHasNext(!!result.pagination?.hasNext);
    } catch (err) {
      setError(describeRequestError(err, "Could not load team members."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(1, debounced);
  }, [debounced, load]);

  const selectedIds = new Set(value.map((m) => m._id));

  const toggle = (member: DirectoryMember) => {
    if (selectedIds.has(member._id)) onChange(value.filter((m) => m._id !== member._id));
    else onChange([...value, member]);
  };

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          id={id}
          className="pl-8"
          placeholder="Search by name, ID or position"
          value={query}
          disabled={disabled}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search team members"
        />
      </div>

      <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-border p-2">
        {error && <p className="p-2 text-sm text-destructive">{error}</p>}
        {!error && !loading && rows.length === 0 && (
          <p className="p-2 text-sm text-muted-foreground">Nobody matches that search.</p>
        )}
        {rows.map((m) => (
          <label
            key={m._id}
            className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 hover:bg-muted"
          >
            <Checkbox
              checked={selectedIds.has(m._id)}
              disabled={disabled}
              onCheckedChange={() => toggle(m)}
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-foreground">{nameOf(m)}</span>
              {(m.position || m.department) && (
                <span className="block truncate text-xs text-muted-foreground">
                  {[m.teamMemberId, m.position, m.department].filter(Boolean).join(" · ")}
                </span>
              )}
            </span>
          </label>
        ))}
        {loading && (
          <div className="flex justify-center py-2 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        )}
        {hasNext && !loading && (
          <Button type="button" variant="ghost" size="sm" className="w-full" onClick={() => load(page + 1, debounced)}>
            Load more
          </Button>
        )}
      </div>

      {value.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {value.map((m) => (
            <Badge key={m._id} variant="secondary" className="gap-1">
              {nameOf(m)}
              <button
                type="button"
                aria-label={`Remove ${nameOf(m)}`}
                className="rounded hover:bg-muted"
                disabled={disabled}
                onClick={() => toggle(m)}
              >
                <X className="h-3 w-3" />
              </button>
            </Badge>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">{value.length} selected</p>
    </div>
  );
}
