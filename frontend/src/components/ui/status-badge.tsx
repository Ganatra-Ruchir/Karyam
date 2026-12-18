import * as React from "react";
import { Badge, type BadgeProps } from "@/components/ui/badge";

export type StatusTone = "success" | "warning" | "danger" | "info" | "neutral" | "primary";

const TONE_TO_VARIANT: Record<StatusTone, NonNullable<BadgeProps["variant"]>> = {
  success: "success",
  warning: "warning",
  danger: "destructive",
  info: "info",
  neutral: "secondary",
  primary: "default",
};

/**
 * Status words used across the API, grouped by what they mean to the reader.
 * Keys are normalised: lowercase, spaces and dashes as underscores.
 */
const STATUS_TONES: Record<string, StatusTone> = {
  // Done / good
  approved: "success", active: "success", completed: "success", complete: "success", done: "success",
  paid: "success", present: "success", sent: "success", released: "success", published: "success",
  accepted: "success", resolved: "success", verified: "success", signed: "success", acknowledged: "success",
  full_day: "success", on_time: "success", passed: "success", success: "success", online: "success",
  // Waiting on someone
  pending: "warning", in_review: "warning", review: "warning", under_review: "warning", submitted: "warning",
  awaiting: "warning", awaiting_approval: "warning", needs_review: "warning", on_hold: "warning",
  partially_approved: "warning", half_day: "warning", late: "warning", requested: "warning",
  pending_approval: "warning", rework: "warning", rework_requested: "warning", expiring: "warning",
  // Stopped / bad
  rejected: "danger", cancelled: "danger", canceled: "danger", failed: "danger", absent: "danger",
  terminated: "danger", overdue: "danger", expired: "danger", revoked: "danger", declined: "danger",
  blocked: "danger", error: "danger", offline: "danger", suspended: "danger",
  // Moving
  in_progress: "info", ongoing: "info", scheduled: "info", open: "info", todo: "info", to_do: "info",
  planned: "info", processing: "info", upcoming: "info", new: "info", on_leave: "info", wfh: "info",
  // Parked
  inactive: "neutral", archived: "neutral", closed: "neutral", draft: "neutral", not_started: "neutral",
  deactivated: "neutral", withdrawn: "neutral", unknown: "neutral", na: "neutral",
};

const normalise = (status: string) => status.trim().toLowerCase().replace(/[\s-]+/g, "_");

/** The tone a status word maps to; `neutral` for anything unrecognised. */
export const statusTone = (status: string | null | undefined): StatusTone =>
  status ? STATUS_TONES[normalise(status)] ?? "neutral" : "neutral";

/** "in_progress" → "In progress". */
export const statusLabel = (status: string | null | undefined): string => {
  if (!status) return "Unknown";
  const words = status.trim().replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export interface StatusBadgeProps extends Omit<BadgeProps, "variant" | "children"> {
  /** Raw status from the API, e.g. "pending", "in_progress", "Approved". */
  status: string | null | undefined;
  /** Override the derived tone. */
  tone?: StatusTone;
  /** Override the derived label. */
  label?: React.ReactNode;
  /** Optional leading icon. */
  icon?: React.ReactNode;
}

/**
 * A status pill with consistent colours in light and dark mode — use instead
 * of hand-rolled `bg-green-100 text-green-800` maps.
 *
 * @example
 * <StatusBadge status={leave.status} />                     // "Pending" in amber
 * <StatusBadge status="in_progress" />                     // "In progress" in blue
 * <StatusBadge status={doc.state} tone="danger" label="Needs re-upload" />
 */
export function StatusBadge({ status, tone, label, icon, ...props }: StatusBadgeProps) {
  const variant = TONE_TO_VARIANT[tone ?? statusTone(status)];
  return (
    <Badge variant={variant} {...props}>
      {icon && <span aria-hidden="true" className="inline-flex [&_svg]:size-3">{icon}</span>}
      {label ?? statusLabel(status)}
    </Badge>
  );
}

export default StatusBadge;
