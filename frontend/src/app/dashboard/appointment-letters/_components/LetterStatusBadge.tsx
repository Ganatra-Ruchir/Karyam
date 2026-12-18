"use client";

import { Badge } from "@/components/ui/badge";
import { AppointmentLetterStatus, LETTER_STATUS_LABELS } from "@/lib/api/appointmentLetterAPI";

const VARIANT: Record<AppointmentLetterStatus, "secondary" | "info" | "success" | "destructive"> = {
  draft: "secondary",
  issued: "info",
  accepted: "success",
  revoked: "destructive",
};

export default function LetterStatusBadge({ status }: { status: AppointmentLetterStatus }) {
  return <Badge variant={VARIANT[status] ?? "secondary"}>{LETTER_STATUS_LABELS[status] ?? status}</Badge>;
}
