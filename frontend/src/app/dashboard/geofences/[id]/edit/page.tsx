"use client";

import { useEffect, useState } from "react";
import { useRouter, useParams } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/use-toast";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { ArrowLeft, MapPin } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { geofenceAPI, GeoFence, GeoFenceCreateInput } from "@/lib/api/geofenceAPI";
import { describeRequestError } from "@/lib/api/requestError";
import GeoFenceForm from "../../GeoFenceForm";

export default function EditGeoFencePage() {
  const router = useRouter();
  const params = useParams();
  const fenceId = params?.id as string;
  const { hasPermission } = useAuth();

  const [fence, setFence] = useState<GeoFence | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!fenceId) return;
    let alive = true;
    geofenceAPI.getById(fenceId)
      .then(f => {
        if (!alive) return;
        if (!f?._id) setNotFound(true);
        else setFence(f);
      })
      .catch((error: unknown) => {
        if (!alive) return;
        if ((error as { response?: { status?: number } })?.response?.status === 404) setNotFound(true);
        else setLoadError(describeRequestError(error, "Could not load the geo fence"));
      })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [fenceId]);

  const save = async (payload: GeoFenceCreateInput) => {
    setSaving(true);
    try {
      await geofenceAPI.update(fenceId, payload);
      toast({ title: "Updated", description: "Geo fence saved." });
      router.push("/dashboard/geofences");
    } catch (error) {
      toast({ title: "Save failed", description: describeRequestError(error, "Unable to save the geo fence"), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const back = () => router.push("/dashboard/geofences");

  if (loading || notFound || loadError || !fence) {
    return (
      <PageShell maxWidth="xl">
        <div className="flex h-[60vh] items-center justify-center">
          {loading ? (
            <p className="text-muted-foreground">Loading…</p>
          ) : (
            <Card>
              <CardContent className="pt-6 text-center space-y-3">
                <h2 className="text-xl font-semibold">{notFound ? "Geo fence not found" : "Could not load the geo fence"}</h2>
                {loadError && <p className="text-sm text-error">{loadError}</p>}
                <Button onClick={back}>Back to Geo Fences</Button>
              </CardContent>
            </Card>
          )}
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell maxWidth="xl">
      <div className="space-y-6">
        <PageHeader
          title="Edit Geo Fence"
          description="Update the fence's details and boundary."
          icon={MapPin}
          actions={
            <Button variant="outline" onClick={back}>
              <ArrowLeft className="h-4 w-4 mr-2" />
              Back to Geo Fences
            </Button>
          }
        />
        <GeoFenceForm
          initial={fence}
          submitLabel="Save Changes"
          saving={saving}
          canSave={hasPermission("manage_geofences")}
          onCancel={back}
          onSubmit={save}
        />
      </div>
    </PageShell>
  );
}
