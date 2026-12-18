"use client";

import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { ErrorState } from "@/components/ui/error-state";
import { toast } from "@/components/ui/use-toast";
import { cn } from "@/lib/utils";
import { describeRequestError } from "@/lib/api/requestError";
import { teamMembersAPI, type LinkableUser } from "@/lib/api/teamMembersAPI";

interface LinkLoginDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  teamMemberId: string;
  memberName: string;
  memberEmail: string;
  onLinked: () => void;
}

/**
 * Link a login to a record that has none. Records are never matched to logins
 * by email automatically, so HR does it here; the server also requires the
 * account and the record to carry the same email.
 */
export default function LinkLoginDialog({
  open, onOpenChange, teamMemberId, memberName, memberEmail, onLinked,
}: LinkLoginDialogProps) {
  const [users, setUsers] = useState<LinkableUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSelected(null);
    setQuery(memberEmail);
    teamMembersAPI
      .listLinkableUsers()
      .then((rows) => !cancelled && setUsers(rows))
      .catch((err) => !cancelled && setError(describeRequestError(err, "Could not load accounts")))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [open, memberEmail]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = q
      ? users.filter((u) => u.name?.toLowerCase().includes(q) || u.email?.toLowerCase().includes(q))
      : users;
    return rows.slice(0, 50);
  }, [users, query]);

  const link = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      await teamMembersAPI.linkAccount(teamMemberId, selected);
      toast({ title: "Login linked", description: `${memberName} can now use their own record.` });
      onOpenChange(false);
      onLinked();
    } catch (err) {
      toast({
        title: "Could not link the login",
        description: describeRequestError(err, "Failed to link the account"),
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Link a login to {memberName}</DialogTitle>
          <DialogDescription>
            The account must use the same email as this record ({memberEmail}). Once linked, it sees this
            record&apos;s pay, documents and payslips.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search accounts by name or email"
              aria-label="Search accounts"
              className="pl-8"
            />
          </div>
          {error ? (
            <ErrorState compact message={error} />
          ) : (
            <div role="listbox" aria-label="Accounts" className="max-h-64 overflow-y-auto rounded-md border border-border">
              {loading ? (
                <p className="p-3 text-sm text-muted-foreground">Loading accounts…</p>
              ) : matches.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">No matching accounts.</p>
              ) : (
                matches.map((u) => {
                  const sameEmail = u.email?.toLowerCase() === memberEmail.toLowerCase();
                  return (
                    <button
                      key={u._id}
                      type="button"
                      role="option"
                      aria-selected={selected === u._id}
                      onClick={() => setSelected(u._id)}
                      className={cn(
                        "flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted focus:bg-muted focus:outline-none",
                        selected === u._id && "bg-muted",
                      )}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-foreground">{u.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">{u.email}</span>
                      </span>
                      {sameEmail && <span className="shrink-0 text-xs text-success">Email matches</span>}
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <SubmitButton type="button" onClick={link} pending={saving} pendingText="Linking…" disabled={!selected}>
            Link login
          </SubmitButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
