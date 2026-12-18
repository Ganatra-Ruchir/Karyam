"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, FileText } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/use-toast";
import { appointmentLetterAPI } from "@/lib/api/appointmentLetterAPI";
import LetterForm from "../_components/LetterForm";

export default function CreateAppointmentLetterPage() {
  const router = useRouter();

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title="New Appointment Letter"
          description="Saved as a draft. Review it, then issue it to the team member."
          icon={FileText}
          breadcrumb={
            <Link href="/dashboard/appointment-letters">
              <Button variant="ghost" size="sm" className="-ml-2">
                <ArrowLeft className="mr-1 h-4 w-4" /> Appointment letters
              </Button>
            </Link>
          }
        />
        <LetterForm
          submitLabel="Save draft"
          onCancel={() => router.push("/dashboard/appointment-letters")}
          onSubmit={async (input) => {
            const letter = await appointmentLetterAPI.create(input);
            toast({ title: "Draft saved" });
            router.push(`/dashboard/appointment-letters/${letter._id}`);
          }}
        />
      </div>
    </PageShell>
  );
}
