"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { CheckCircle, XCircle, Clock, LogOut, ClipboardCheck, CalendarPlus } from "lucide-react";
import { toast } from "@/components/ui/use-toast";
import { usePermissions } from "@/contexts/PermissionContext";
import approvalsAPI, { type ApprovalRecord } from "@/lib/api/approvalsAPI";
import { MemberLine, QueueCard, QueueRow, formatDay, memberName, useQueueActions } from "./shared";
import { ProbationReviewDialog, type ProbationDecision } from "./ProbationReviewDialog";

interface ApprovalTabProps {
  type: "overtime" | "separations" | "probations";
  data: ApprovalRecord[];
  loading: boolean;
  onRefresh: () => void;
}

const DECIDED_LABEL: Record<ProbationDecision, string> = {
  confirm: "Probation confirmed",
  extend: "Probation extended",
  terminate: "Employment ended at probation",
};

/**
 * Overtime, separation and probation queues. Each acts with its own permission:
 * the queue may be visible to a reader (view_separations, view_probation) who
 * cannot decide it, and then shows no buttons.
 */
const ApprovalTab: React.FC<ApprovalTabProps> = ({ type, data, loading, onRefresh }) => {
  const { hasPermission } = usePermissions();
  const { confirmAction, reasonAction } = useQueueActions(onRefresh);
  const [probation, setProbation] = useState<{ record: ApprovalRecord; decision: ProbationDecision } | null>(null);

  const canAct =
    type === "overtime" ? hasPermission("approve_overtime")
      : type === "separations" ? hasPermission("process_separation")
        : hasPermission("manage_probation");

  const config = {
    overtime: {
      title: "Overtime requests",
      icon: Clock,
      empty: "No overtime waiting for a decision",
      details: (item: ApprovalRecord) => (
        <>
          <span>{formatDay(item.date)}</span>
          <Badge variant="secondary" className="text-xs">{item.hours} hours</Badge>
        </>
      ),
    },
    separations: {
      title: "Separation requests",
      icon: LogOut,
      empty: "No separations waiting for a decision",
      details: (item: ApprovalRecord) => (
        <>
          <span>Submitted {formatDay(item.submittedDate)}</span>
          <span>Last working day {formatDay(item.lastWorkingDate)}</span>
          <Badge variant="secondary" className="text-xs">{item.noticePeriod} days notice</Badge>
        </>
      ),
    },
    probations: {
      title: "Probation reviews",
      icon: ClipboardCheck,
      empty: "No probations waiting for review",
      details: (item: ApprovalRecord) => (
        <>
          <span>{formatDay(item.startDate)} – {formatDay(item.endDate)}</span>
          {item.duration && <Badge variant="secondary" className="text-xs">{item.duration} months</Badge>}
        </>
      ),
    },
  }[type];

  const approve = (item: ApprovalRecord) => {
    if (type === "probations") {
      setProbation({ record: item, decision: "confirm" });
      return;
    }
    const who = memberName(item.teamMember);
    confirmAction(type === "overtime"
      ? { title: "Approve overtime?", description: `${item.hours} hours on ${formatDay(item.date)} for ${who}.`, confirmLabel: "Approve", run: () => approvalsAPI.overtime.approve(item._id), success: "Overtime approved" }
      : { title: "Approve separation?", description: `${who}, last working day ${formatDay(item.lastWorkingDate)}.`, confirmLabel: "Approve", run: () => approvalsAPI.separations.approve(item._id), success: "Separation approved" });
  };

  const reject = (item: ApprovalRecord) => {
    if (type === "probations") {
      setProbation({ record: item, decision: "terminate" });
      return;
    }
    const who = memberName(item.teamMember);
    reasonAction(type === "overtime"
      ? { title: "Reject overtime", description: who, label: "Why is it being rejected?", destructive: true, confirmLabel: "Reject", run: (r) => approvalsAPI.overtime.reject(item._id, r), success: "Overtime rejected" }
      : { title: "Reject separation", description: who, label: "Why is it being rejected?", destructive: true, confirmLabel: "Reject", run: (r) => approvalsAPI.separations.reject(item._id, r), success: "Separation rejected" });
  };

  return (
    <>
      <QueueCard
        title={config.title}
        icon={config.icon}
        loading={loading}
        count={data.length}
        emptyText={config.empty}
        description={canAct ? undefined : "You can see this queue but deciding it needs another permission."}
      >
        {data.map((item) => (
          <QueueRow
            key={item._id}
            actions={canAct ? (
              <>
                <Button size="sm" variant="success" onClick={() => approve(item)}>
                  <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  {type === "probations" ? "Confirm" : "Approve"}
                </Button>
                {type === "probations" && (
                  <Button size="sm" variant="outline" onClick={() => setProbation({ record: item, decision: "extend" })}>
                    <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
                    Extend
                  </Button>
                )}
                <Button size="sm" variant="destructive" onClick={() => reject(item)}>
                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  {type === "probations" ? "Terminate" : "Reject"}
                </Button>
              </>
            ) : undefined}
          >
            <MemberLine member={item.teamMember}>
              <StatusBadge status={item.status} className="text-xs" />
            </MemberLine>
            <div className="flex items-center gap-3 text-sm text-muted-foreground flex-wrap">
              {config.details(item)}
            </div>
            {item.reason && <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{item.reason}</p>}
          </QueueRow>
        ))}
      </QueueCard>

      {type === "probations" && (
        <ProbationReviewDialog
          probation={probation?.record ?? null}
          decision={probation?.decision ?? "confirm"}
          onOpenChange={(open) => { if (!open) setProbation(null); }}
          onDone={(decision) => {
            toast({ title: DECIDED_LABEL[decision] });
            onRefresh();
          }}
        />
      )}
    </>
  );
};

export default ApprovalTab;
