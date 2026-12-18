"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/use-toast";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { ArrowLeft, MapPin } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { geofenceAPI, GeoFenceCreateInput } from "@/lib/api/geofenceAPI";
import { describeRequestError } from "@/lib/api/requestError";
import GeoFenceForm from "../GeoFenceForm";

export default function CreateGeoFencePage() {
  const router = useRouter();
  const { hasPermission } = useAuth();
  const [saving, setSaving] = useState(false);

  const create = async (payload: GeoFenceCreateInput) => {
    setSaving(true);
    try {
      await geofenceAPI.create(payload);
      toast({ title: "Created", description: "Geo fence created." });
      router.push("/dashboard/geofences");
    } catch (error) {
      toast({ title: "Save failed", description: describeRequestError(error, "Unable to save the geo fence"), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <PageShell maxWidth="xl">
      <div className="space-y-6">
        <PageHeader
          title="New Geo Fence"
          description="Define an office or site boundary for attendance."
          icon={MapPin}
          actions={
            <Button variant="outline" onClick={() => router.push("/dashboard/geofences")}>
              <ArrowLeft className="h-4 w-4 mr-2" />
              Back to Geo Fences
            </Button>
          }
        />
        <GeoFenceForm
          submitLabel="Create Fence"
          saving={saving}
          canSave={hasPermission("manage_geofences")}
          onCancel={() => router.push("/dashboard/geofences")}
          onSubmit={create}
        />
      </div>
    </PageShell>
  );
}
