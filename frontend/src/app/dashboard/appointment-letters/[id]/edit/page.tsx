"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, FileText } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import SkeletonLoader from "@/components/shared/SkeletonLoader";
import EmptyState from "@/components/shared/EmptyState";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/use-toast";
import { describeRequestError } from "@/lib/api/requestError";
import { AppointmentLetter, appointmentLetterAPI } from "@/lib/api/appointmentLetterAPI";
import LetterForm from "../../_components/LetterForm";

export default function EditAppointmentLetterPage() {
  const router = useRouter();
  const params = useParams();
  const id = params?.id as string;
  const [letter, setLetter] = useState<AppointmentLetter | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    appointmentLetterAPI
      .get(id)
      .then((data) => {
        if (!cancelled) setLetter(data);
      })
      .catch((err) => {
        if (!cancelled) setError(describeRequestError(err, "This letter could not be loaded."));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const back = (
    <Link href={id ? `/dashboard/appointment-letters/${id}` : "/dashboard/appointment-letters"}>
      <Button variant="ghost" size="sm" className="-ml-2">
        <ArrowLeft className="mr-1 h-4 w-4" /> Back to the letter
      </Button>
    </Link>
  );

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader title="Edit Appointment Letter" description="Only a draft can be edited." icon={FileText} breadcrumb={back} />
        {loading ? (
          <SkeletonLoader type="card" count={3} />
        ) : !letter ? (
          <EmptyState
            icon={FileText}
            title="Letter not available"
            description={error ?? "This letter could not be found."}
            action={{ label: "Back to letters", onClick: () => router.push("/dashboard/appointment-letters") }}
          />
        ) : letter.status !== "draft" ? (
          <EmptyState
            icon={FileText}
            title="This letter has been issued"
            description="An issued letter cannot be edited. Revoke it and prepare a new one if the terms have changed."
            action={{ label: "Open the letter", onClick: () => router.push(`/dashboard/appointment-letters/${letter._id}`) }}
          />
        ) : (
          <LetterForm
            initial={letter}
            submitLabel="Save changes"
            onCancel={() => router.push(`/dashboard/appointment-letters/${letter._id}`)}
            onSubmit={async (input) => {
              await appointmentLetterAPI.update(letter._id, input);
              toast({ title: "Draft updated" });
              router.push(`/dashboard/appointment-letters/${letter._id}`);
            }}
          />
        )}
      </div>
    </PageShell>
  );
}
