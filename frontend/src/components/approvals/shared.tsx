"use client";

import React from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Spinner } from "@/components/ui/spinner";
import { useConfirm, useReasonPrompt, type ConfirmOptions, type ReasonOptions } from "@/components/ui/confirm-dialog";
import { toast } from "@/components/ui/use-toast";
import { CheckCircle, type LucideIcon } from "lucide-react";
import type { MemberSummary } from "@/lib/api/approvalsAPI";
import { formatDate, formatTime } from "@/lib/format";

/** Minimum reason length for every rejection, termination or revocation. */
export const MIN_REASON = 10;

export const memberName = (member?: MemberSummary | null): string =>
  [member?.firstName, member?.lastName].filter(Boolean).join(" ") || member?.teamMemberId || "Team member";

export function MemberLine({ member, children }: { member?: MemberSummary | null; children?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 flex-wrap mb-1">
      <p className="font-semibold text-sm text-foreground">{memberName(member)}</p>
      {member?.teamMemberId && <Badge variant="outline" className="text-xs">{member.teamMemberId}</Badge>}
      {children}
    </div>
  );
}

interface QueueCardProps {
  title: string;
  icon: LucideIcon;
  description?: string;
  loading: boolean;
  count: number;
  emptyText: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
}

/** The frame every approval queue renders in: title, loading, empty state, rows. */
export function QueueCard({ title, icon: Icon, description, loading, count, emptyText, children, actions }: QueueCardProps) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Icon className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              {title}
            </CardTitle>
            {description && <p className="text-xs text-muted-foreground mt-1">{description}</p>}
          </div>
          {actions}
        </div>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex justify-center py-8"><Spinner label="Loading" /></div>
        ) : count === 0 ? (
          <EmptyState compact icon={CheckCircle} title={emptyText} />
        ) : (
          <div className="space-y-3">{children}</div>
        )}
      </CardContent>
    </Card>
  );
}

export function QueueRow({ children, actions }: { children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="p-4 border border-border rounded-lg hover:bg-muted/40 transition-colors">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div className="flex-1 min-w-0">{children}</div>
        {actions && <div className="flex gap-2 flex-wrap flex-shrink-0">{actions}</div>}
      </div>
    </div>
  );
}

/**
 * Confirm-then-act and reason-then-act. The dialog stays open and pending
 * while the request runs and shows a failure inline, so the person can retry;
 * success closes it, toasts, and refreshes the queue.
 */
export function useQueueActions(onDone: () => unknown) {
  const confirm = useConfirm();
  const askReason = useReasonPrompt();

  const confirmAction = async (
    options: Omit<ConfirmOptions, "onConfirm"> & { run: () => Promise<unknown>; success: string },
  ) => {
    const { run, success, ...rest } = options;
    const ok = await confirm({ ...rest, onConfirm: run });
    if (ok) {
      toast({ title: success });
      onDone();
    }
  };

  const reasonAction = async (
    options: Omit<ReasonOptions, "onSubmit"> & { run: (reason: string) => Promise<unknown>; success: string },
  ) => {
    const { run, success, ...rest } = options;
    const reason = await askReason({ minLength: MIN_REASON, ...rest, onSubmit: run });
    if (reason !== null) {
      toast({ title: success });
      onDone();
    }
  };

  return { confirmAction, reasonAction };
}

export const formatDay = (value?: string | Date | null): string => formatDate(value);

export const formatClock = (value?: string | Date | null): string => formatTime(value);

export const STAGE_LABEL: Record<string, string> = {
  management: "Management",
  finance: "Finance",
  manager: "Manager",
  admin: "Admin",
  finance_hr: "Finance / HR",
};

/** The approval chain as ordered steps, the due one highlighted. */
export function ChainSteps({ chain, due }: { chain?: Array<{ stage: string; status: string }>; due?: string | null }) {
  if (!chain?.length) return null;
  return (
    <ol className="flex items-center gap-1 flex-wrap mt-2" aria-label="Approval stages">
      {chain.map((step, i) => {
        const isDue = step.stage === due && step.status === "pending";
        const tone = step.status === "approved"
          ? "border-success/40 bg-success/10 text-success"
          : step.status === "rejected"
            ? "border-destructive/40 bg-destructive/10 text-destructive"
            : isDue
              ? "border-primary bg-primary/10 text-primary"
              : "border-border text-muted-foreground";
        return (
          <li key={step.stage} className="flex items-center gap-1">
            <span className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${tone}`}>
              {STAGE_LABEL[step.stage] ?? step.stage}
              {step.status !== "pending" ? ` · ${step.status}` : isDue ? " · due" : ""}
            </span>
            {i < chain.length - 1 && <span className="text-muted-foreground text-xs" aria-hidden="true">→</span>}
          </li>
        );
      })}
    </ol>
  );
}
