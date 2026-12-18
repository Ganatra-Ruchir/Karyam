"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { toast } from "@/components/ui/use-toast";
import { Banknote, CheckCircle, ExternalLink, FileCheck, HandCoins, Receipt, Wallet, XCircle } from "lucide-react";
import { usePermissions } from "@/contexts/PermissionContext";
import { formatINR } from "@/lib/format";
import approvalsAPI, { type ApprovalRecord } from "@/lib/api/approvalsAPI";
import { ChainSteps, MemberLine, QueueCard, QueueRow, STAGE_LABEL, formatDay, memberName, useQueueActions } from "./shared";
import { PaymentDialog } from "./PaymentDialog";

interface QueueProps {
  data: ApprovalRecord[];
  loading: boolean;
  onRefresh: () => void;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const inr = (paise?: number) => formatINR(paise ?? 0, { fromPaise: true, decimals: 2 });
const claimPaise = (item: ApprovalRecord): number =>
  typeof item.amountPaise === "number" ? item.amountPaise : Math.round(Number(item.amount ?? 0) * 100);

// ─── Reimbursements ─────────────────────────────────────────────────────────

export function ReimbursementsQueue({ data, loading, onRefresh }: QueueProps) {
  const { confirmAction, reasonAction } = useQueueActions(onRefresh);
  const [paying, setPaying] = useState<ApprovalRecord | null>(null);

  return (
    <>
      <QueueCard
        title="Reimbursements"
        icon={Receipt}
        description="A member's own out-of-pocket claims. Each stage is decided in order: management, then finance; payment follows full approval."
        loading={loading}
        count={data.length}
        emptyText="No reimbursements waiting"
      >
        {data.map((item) => (
          <QueueRow
            key={item._id}
            actions={
              <>
                {item.canAct && (
                  <>
                    <Button
                      size="sm"
                      variant="success"
                      onClick={() => confirmAction({
                        title: `Approve at the ${STAGE_LABEL[item.dueStage] ?? item.dueStage} stage?`,
                        description: `${item.title ?? item.category} — ${inr(claimPaise(item))} for ${memberName(item.teamMember)}.`,
                        confirmLabel: "Approve",
                        run: () => approvalsAPI.reimbursements.approve(item._id),
                        success: "Reimbursement approved",
                      })}
                    >
                      <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" /> Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => reasonAction({
                        title: "Reject reimbursement",
                        description: `${item.title ?? item.category} — ${inr(claimPaise(item))}`,
                        label: "Why is it being rejected?",
                        destructive: true,
                        confirmLabel: "Reject",
                        run: (reason) => approvalsAPI.reimbursements.reject(item._id, reason),
                        success: "Reimbursement rejected",
                      })}
                    >
                      <XCircle className="h-3.5 w-3.5" aria-hidden="true" /> Reject
                    </Button>
                  </>
                )}
                {item.canPay && (
                  <Button size="sm" variant="outline" onClick={() => setPaying(item)}>
                    <Banknote className="h-3.5 w-3.5" aria-hidden="true" /> Mark paid
                  </Button>
                )}
              </>
            }
          >
            <MemberLine member={item.teamMember}>
              <StatusBadge status={item.status} className="text-xs" />
              {item.routing === "manager" && <Badge variant="outline" className="text-xs">Manager&apos;s claim</Badge>}
            </MemberLine>
            <div className="flex items-center gap-3 text-sm text-muted-foreground flex-wrap">
              <span className="font-medium text-foreground">{item.title ?? item.category}</span>
              <span className="font-semibold text-foreground">{inr(claimPaise(item))}</span>
              <span>{formatDay(item.date)}</span>
              <span className="capitalize">{item.category}</span>
              {Array.isArray(item.receipts) && item.receipts.length > 0 && (
                <span>{item.receipts.length} receipt{item.receipts.length === 1 ? "" : "s"}</span>
              )}
            </div>
            <ChainSteps chain={item.approvalChain} due={item.dueStage} />
            {!item.canAct && item.status === "pending" && (
              <p className="text-xs text-muted-foreground mt-1">
                Waiting at the {STAGE_LABEL[item.dueStage] ?? item.dueStage} stage for another approver.
              </p>
            )}
          </QueueRow>
        ))}
      </QueueCard>

      <PaymentDialog
        open={!!paying}
        onOpenChange={(open) => { if (!open) setPaying(null); }}
        title="Mark reimbursement paid"
        description={paying ? `${paying.title ?? paying.category} — ${inr(claimPaise(paying))} to ${memberName(paying.teamMember)}` : undefined}
        onSubmit={async ({ reference }) => {
          if (!paying) return;
          await approvalsAPI.reimbursements.markPaid(paying._id, reference);
          toast({ title: "Reimbursement marked paid" });
          onRefresh();
        }}
      />
    </>
  );
}

// ─── Leave encashments ──────────────────────────────────────────────────────

export function EncashmentsQueue({ data, loading, onRefresh }: QueueProps) {
  const { confirmAction, reasonAction } = useQueueActions(onRefresh);
  const amountOf = (item: ApprovalRecord) =>
    typeof item.amountPaise === "number" ? item.amountPaise : Math.round(Number(item.amount ?? 0) * 100);

  return (
    <QueueCard title="Leave encashments" icon={HandCoins} loading={loading} count={data.length} emptyText="No encashment requests waiting">
      {data.map((item) => {
        const summary = `${item.days} day(s) of ${item.leaveType} — ${inr(amountOf(item))}`;
        return (
          <QueueRow
            key={item._id}
            actions={item.status === "pending" ? (
              <>
                <Button
                  size="sm"
                  variant="success"
                  onClick={() => confirmAction({
                    title: "Approve encashment?",
                    description: `${summary} for ${memberName(item.teamMember)}. The days come off their balance now.`,
                    confirmLabel: "Approve",
                    run: () => approvalsAPI.encashments.approve(item._id),
                    success: "Encashment approved",
                  })}
                >
                  <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" /> Approve
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => reasonAction({
                    title: "Reject encashment",
                    description: summary,
                    label: "Why is it being rejected?",
                    destructive: true,
                    confirmLabel: "Reject",
                    run: (reason) => approvalsAPI.encashments.reject(item._id, reason),
                    success: "Encashment rejected",
                  })}
                >
                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" /> Reject
                </Button>
              </>
            ) : (
              <Button
                size="sm"
                variant="outline"
                onClick={() => confirmAction({
                  title: "Mark encashment processed?",
                  description: `${summary} has been paid to ${memberName(item.teamMember)}.`,
                  confirmLabel: "Mark processed",
                  run: () => approvalsAPI.encashments.markProcessed(item._id),
                  success: "Encashment processed",
                })}
              >
                <Banknote className="h-3.5 w-3.5" aria-hidden="true" /> Mark processed
              </Button>
            )}
          >
            <MemberLine member={item.teamMember}>
              <StatusBadge status={item.status} className="text-xs" />
            </MemberLine>
            <div className="flex items-center gap-3 text-sm text-muted-foreground flex-wrap">
              <span className="font-medium text-foreground">{item.leaveType}</span>
              <span>{item.days} day(s)</span>
              <span className="font-semibold text-foreground">{inr(amountOf(item))}</span>
              <span>Year {item.year}</span>
              <span>Requested {formatDay(item.createdAt)}</span>
            </div>
          </QueueRow>
        );
      })}
    </QueueCard>
  );
}

// ─── Full & final settlements ───────────────────────────────────────────────

const SETTLEMENT_LINES: Array<[string, string, "plus" | "minus"]> = [
  ["outstandingSalaryPaise", "Outstanding salary", "plus"],
  ["leaveEncashmentPaise", "Leave encashment", "plus"],
  ["gratuityPaise", "Gratuity", "plus"],
  ["bonusPaise", "Bonus", "plus"],
  ["otherPaymentsPaise", "Other payments", "plus"],
  ["noticeRecoveryPaise", "Notice recovery", "minus"],
  ["deductionsPaise", "Deductions", "minus"],
];

export function SettlementsQueue({ data, loading, onRefresh }: QueueProps) {
  const { hasPermission } = usePermissions();
  const canApprove = hasPermission("approve_settlement");
  const canProcess = hasPermission("process_settlement");
  const { confirmAction, reasonAction } = useQueueActions(onRefresh);
  const [paying, setPaying] = useState<ApprovalRecord | null>(null);

  const totalOf = (item: ApprovalRecord) =>
    typeof item.amounts?.totalPaise === "number" ? item.amounts.totalPaise : Math.round(Number(item.totalAmount ?? 0) * 100);

  return (
    <>
      <QueueCard
        title="Full & final settlements"
        icon={Banknote}
        description="Prepared, approved and paid by three different people."
        loading={loading}
        count={data.length}
        emptyText="No settlements waiting"
        actions={<Button asChild size="sm" variant="outline"><Link href="/dashboard/teams/settlements">All settlements</Link></Button>}
      >
        {data.map((item) => (
          <QueueRow
            key={item._id}
            actions={
              item.status === "calculated" ? (canApprove ? (
                <>
                  <Button
                    size="sm"
                    variant="success"
                    onClick={() => confirmAction({
                      title: "Approve settlement?",
                      description: `${inr(totalOf(item))} for ${memberName(item.teamMember)}. It cannot be changed once approved.`,
                      confirmLabel: "Approve",
                      run: () => approvalsAPI.settlements.approve(item._id),
                      success: "Settlement approved",
                    })}
                  >
                    <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" /> Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => reasonAction({
                      title: "Reject settlement",
                      description: memberName(item.teamMember),
                      label: "What has to change?",
                      destructive: true,
                      confirmLabel: "Reject",
                      run: (reason) => approvalsAPI.settlements.reject(item._id, reason),
                      success: "Settlement rejected",
                    })}
                  >
                    <XCircle className="h-3.5 w-3.5" aria-hidden="true" /> Reject
                  </Button>
                </>
              ) : undefined) : canProcess ? (
                <Button size="sm" variant="outline" onClick={() => setPaying(item)}>
                  <Banknote className="h-3.5 w-3.5" aria-hidden="true" /> Mark paid
                </Button>
              ) : undefined
            }
          >
            <MemberLine member={item.teamMember}>
              <StatusBadge status={item.status} className="text-xs" />
            </MemberLine>
            <div className="flex items-center gap-3 text-sm text-muted-foreground flex-wrap">
              <span>Last working day {formatDay(item.lastWorkingDate)}</span>
              <span className="font-semibold text-foreground">
                {totalOf(item) < 0 ? `Recovery ${inr(-totalOf(item))}` : `Net payable ${inr(totalOf(item))}`}
              </span>
              {item.createdBy?.name && <span>Prepared by {item.createdBy.name}</span>}
              {item.approvedBy?.name && <span>Approved by {item.approvedBy.name}</span>}
            </div>
            {item.amounts && (
              <dl className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-1 text-xs">
                {SETTLEMENT_LINES.filter(([key]) => (item.amounts?.[key] ?? 0) > 0).map(([key, label, sign]) => (
                  <div key={key} className="flex justify-between gap-2">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className={sign === "minus" ? "text-destructive" : "text-foreground"}>
                      {sign === "minus" ? "−" : ""}{inr(item.amounts[key])}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </QueueRow>
        ))}
      </QueueCard>

      <PaymentDialog
        open={!!paying}
        onOpenChange={(open) => { if (!open) setPaying(null); }}
        title="Record settlement payment"
        withMode
        description={paying ? `${inr(totalOf(paying))} to ${memberName(paying.teamMember)}` : undefined}
        onSubmit={async ({ mode, reference }) => {
          if (!paying) return;
          await approvalsAPI.settlements.markPaid(paying._id, mode, reference);
          toast({ title: "Settlement marked paid" });
          onRefresh();
        }}
      />
    </>
  );
}

// ─── Document releases ──────────────────────────────────────────────────────

const RELEASE_STAGE_PERMISSION: Record<string, string> = {
  manager: "approve_financial_release_manager",
  admin: "approve_financial_release_admin",
  finance_hr: "approve_financial_release_finance",
};

const releaseSubject = (item: ApprovalRecord): string => {
  if (item.documentType === "payslip_batch" && item.payrollRun) {
    return `Payslips for ${MONTHS[(item.payrollRun.month ?? 1) - 1]} ${item.payrollRun.year}${item.payrollRun.type === "adjustment" ? " (adjustment)" : ""}`;
  }
  const kind = item.documentType === "payslip" ? "Payslip" : String(item.documentType ?? "document").replace(/_/g, " ");
  return `${kind} for ${memberName(item.teamMember)}`;
};

export function ReleasesQueue({ data, loading, onRefresh }: QueueProps) {
  const { hasPermission } = usePermissions();
  const { confirmAction, reasonAction } = useQueueActions(onRefresh);

  return (
    <QueueCard
      title="Document releases"
      icon={FileCheck}
      description="Payslips reach team members only after manager, admin and finance/HR approve, in that order."
      loading={loading}
      count={data.length}
      emptyText="No releases waiting"
      actions={<Button asChild size="sm" variant="outline"><Link href="/dashboard/teams/financial-releases">All releases</Link></Button>}
    >
      {data.map((item) => {
        const permission = item.dueStage ? RELEASE_STAGE_PERMISSION[item.dueStage] : undefined;
        const canDecide = item.status === "pending" && !!permission && hasPermission(permission);
        return (
          <QueueRow
            key={item._id}
            actions={canDecide ? (
              <>
                <Button
                  size="sm"
                  variant="success"
                  onClick={() => confirmAction({
                    title: `Approve at the ${STAGE_LABEL[item.dueStage] ?? item.dueStage} stage?`,
                    description: releaseSubject(item),
                    confirmLabel: "Approve",
                    run: () => approvalsAPI.releases.approve(item._id),
                    success: "Release approved",
                  })}
                >
                  <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" /> Approve
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => reasonAction({
                    title: "Reject release",
                    description: releaseSubject(item),
                    label: "Why is it being rejected?",
                    destructive: true,
                    confirmLabel: "Reject",
                    run: (reason) => approvalsAPI.releases.reject(item._id, reason),
                    success: "Release rejected",
                  })}
                >
                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" /> Reject
                </Button>
              </>
            ) : item.status === "approved" ? (
              <Button asChild size="sm" variant="outline">
                <Link href="/dashboard/teams/financial-releases">Send</Link>
              </Button>
            ) : undefined}
          >
            <div className="flex items-center gap-2 flex-wrap mb-1">
              <p className="font-semibold text-sm text-foreground">{releaseSubject(item)}</p>
              <StatusBadge status={item.status} className="text-xs" />
            </div>
            <div className="flex items-center gap-3 text-sm text-muted-foreground flex-wrap">
              {item.requestedBy?.name && <span>Requested by {item.requestedBy.name}</span>}
              <span>{formatDay(item.createdAt)}</span>
            </div>
            {item.reason && <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{item.reason}</p>}
            <ChainSteps chain={item.approvalChain} due={item.dueStage} />
          </QueueRow>
        );
      })}
    </QueueCard>
  );
}

// ─── Payroll runs ───────────────────────────────────────────────────────────

export function PayrollRunsQueue({ data, loading }: Omit<QueueProps, "onRefresh">) {
  return (
    <QueueCard
      title="Payroll"
      icon={Wallet}
      description="Runs are reviewed, approved and paid on the payroll page."
      loading={loading}
      count={data.length}
      emptyText="No payroll runs waiting"
    >
      {data.map((run) => (
        <QueueRow
          key={run._id}
          actions={
            <Button asChild size="sm" variant="outline">
              <Link href={`/dashboard/teams/payroll/${run._id}`}>
                Open <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
          }
        >
          <div className="flex items-center gap-2 flex-wrap mb-1">
            <p className="font-semibold text-sm text-foreground">
              {MONTHS[(run.month ?? 1) - 1]} {run.year}{run.type === "adjustment" ? " (adjustment)" : ""}
            </p>
            <StatusBadge
              status={run.status}
              label={run.status === "computed" ? "Awaiting approval" : run.status === "approved" ? "Awaiting payment" : undefined}
              className="text-xs"
            />
          </div>
          <div className="flex items-center gap-3 text-sm text-muted-foreground flex-wrap">
            <span>{run.memberCount ?? 0} team member(s)</span>
            <span>Net {inr(run.totals?.netPaise)}</span>
            {Array.isArray(run.warnings) && run.warnings.length > 0 && (
              <Badge variant="outline" className="text-xs">{run.warnings.length} warning(s)</Badge>
            )}
          </div>
        </QueueRow>
      ))}
    </QueueCard>
  );
}

// ─── Company expenses ───────────────────────────────────────────────────────

export function ExpensesQueue({ data, loading, onRefresh }: QueueProps) {
  const { hasPermission } = usePermissions();
  const canApprove = hasPermission("approve_expense");
  const canPay = hasPermission("process_expense");
  const { confirmAction, reasonAction } = useQueueActions(onRefresh);
  return (
    <QueueCard
      title="Expenses"
      icon={Receipt}
      description="Company spend charged to a project or budget. Payment is recorded on the Expenses page."
      loading={loading}
      count={data.length}
      emptyText="No expenses waiting"
    >
      {data.map((item) => (
        <QueueRow
          key={item._id}
          actions={
            item.status === "submitted" ? (canApprove ? (
              <>
                <Button
                  size="sm"
                  variant="success"
                  onClick={() => confirmAction({
                    title: "Approve this expense?",
                    description: `${item.title ?? "Expense"} — ${inr(item.amountPaise)}`,
                    confirmLabel: "Approve",
                    run: () => approvalsAPI.expenses.approve(item._id),
                    success: "Expense approved",
                  })}
                >
                  <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" /> Approve
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => reasonAction({
                    title: "Reject expense",
                    description: `${item.title ?? "Expense"} — ${inr(item.amountPaise)}`,
                    label: "Why is it being rejected?",
                    destructive: true,
                    confirmLabel: "Reject",
                    run: (reason) => approvalsAPI.expenses.reject(item._id, reason),
                    success: "Expense rejected",
                  })}
                >
                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" /> Reject
                </Button>
              </>
            ) : undefined) : canPay ? (
              <Button asChild size="sm" variant="outline">
                <Link href="/dashboard/teams/expenses">
                  Pay <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </Button>
            ) : undefined
          }
        >
          <MemberLine member={item.teamMemberId}>
            <StatusBadge status={item.status} label={item.status === "submitted" ? "Awaiting approval" : "Awaiting payment"} className="text-xs" />
          </MemberLine>
          <div className="flex items-center gap-3 text-sm text-muted-foreground flex-wrap">
            <span className="font-medium text-foreground">{item.title ?? "Expense"}</span>
            <span className="font-semibold text-foreground">{inr(item.amountPaise)}</span>
            {item.vendor && <span>{item.vendor}</span>}
            {item.project?.name && <span>{item.project.name}</span>}
            {item.budget && <span>{item.budget.name || `Budget ${item.budget.fiscalYear ?? ""}`}</span>}
            <span>{formatDay(item.createdAt)}</span>
          </div>
        </QueueRow>
      ))}
    </QueueCard>
  );
}
