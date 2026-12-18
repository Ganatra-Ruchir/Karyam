"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { toast } from "@/components/ui/use-toast";
import { Crosshair, Loader2, Save } from "lucide-react";
import { GeoFence, GeoFenceCreateInput, GeoFenceType, parseCoordinate, parsePolygonText } from "@/lib/api/geofenceAPI";
import { getCurrentPosition, geoStatusMessage } from "@/lib/utils/geolocation";
import { formatNumberIN } from "@/lib/format";

const MAX_RADIUS_METERS = 25000;

interface GeoFenceFormProps {
  initial?: GeoFence;
  submitLabel: string;
  saving: boolean;
  canSave: boolean;
  onCancel: () => void;
  onSubmit: (payload: GeoFenceCreateInput) => void;
}

/** The fence editor shared by the create and edit pages. Nothing blank is ever sent as 0. */
export default function GeoFenceForm({ initial, submitLabel, saving, canSave, onCancel, onSubmit }: GeoFenceFormProps) {
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [type, setType] = useState<GeoFenceType>(initial?.type ?? "circle");
  const [centerLat, setCenterLat] = useState(initial?.center?.latitude?.toString() ?? "");
  const [centerLng, setCenterLng] = useState(initial?.center?.longitude?.toString() ?? "");
  const [radiusMeters, setRadiusMeters] = useState(initial?.radiusMeters?.toString() ?? "150");
  const [polygonText, setPolygonText] = useState(initial?.polygon?.length ? JSON.stringify(initial.polygon, null, 2) : "");
  const [allowDirectAttendance, setAllowDirectAttendance] = useState(initial?.allowDirectAttendance ?? true);
  const [isActive, setIsActive] = useState(initial?.isActive ?? true);
  const [locating, setLocating] = useState(false);
  const [fixAccuracy, setFixAccuracy] = useState<number | null>(null);

  const fillFromMyLocation = async () => {
    setLocating(true);
    try {
      const { fix, status } = await getCurrentPosition();
      if (!fix) {
        toast({ title: "No location", description: geoStatusMessage(status) ?? "Your location could not be read", variant: "destructive" });
        return;
      }
      setCenterLat(fix.latitude.toFixed(6));
      setCenterLng(fix.longitude.toFixed(6));
      setFixAccuracy(Math.round(fix.accuracy));
    } finally {
      setLocating(false);
    }
  };

  const submit = () => {
    const problems: string[] = [];
    if (!name.trim()) problems.push("Give the fence a name");
    let payload: GeoFenceCreateInput | null = null;
    if (type === "circle") {
      const latitude = parseCoordinate(centerLat, "latitude");
      const longitude = parseCoordinate(centerLng, "longitude");
      const radius = Number(radiusMeters);
      if (latitude === null) problems.push("Enter the centre latitude (-90 to 90)");
      if (longitude === null) problems.push("Enter the centre longitude (-180 to 180)");
      if (!radiusMeters.trim() || !Number.isFinite(radius) || radius < 10 || radius > MAX_RADIUS_METERS) {
        problems.push(`The radius must be between 10 and ${formatNumberIN(MAX_RADIUS_METERS)} metres`);
      }
      if (latitude !== null && longitude !== null && problems.length === 0) {
        payload = { name: name.trim(), description: description.trim() || undefined, type: "circle", center: { latitude, longitude }, radiusMeters: radius, allowDirectAttendance, isActive };
      }
    } else {
      try {
        const polygon = parsePolygonText(polygonText);
        if (problems.length === 0) {
          payload = { name: name.trim(), description: description.trim() || undefined, type: "polygon", polygon, allowDirectAttendance, isActive };
        }
      } catch (error) {
        problems.push(error instanceof Error ? error.message : "The polygon points are not valid");
      }
    }
    if (problems.length || !payload) {
      toast({ title: "Check the fence", description: problems.join(". "), variant: "destructive" });
      return;
    }
    onSubmit(payload);
  };

  const radius = Number(radiusMeters);

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Geo Fence Details</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="fence-name">Name</Label>
              <Input id="fence-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. HQ Office" />
            </div>
            <div className="space-y-2">
              <Label id="fence-type-label">Type</Label>
              <div className="flex gap-2" role="group" aria-labelledby="fence-type-label">
                <Button type="button" variant={type === "circle" ? "default" : "outline"} aria-pressed={type === "circle"} onClick={() => setType("circle")}>Circle</Button>
                <Button type="button" variant={type === "polygon" ? "default" : "outline"} aria-pressed={type === "polygon"} onClick={() => setType("polygon")}>Polygon</Button>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="fence-description">Description (optional)</Label>
            <Textarea id="fence-description" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Short note for admins" />
          </div>

          {type === "circle" ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="space-y-2">
                  <Label htmlFor="fence-lat">Centre latitude</Label>
                  <Input id="fence-lat" inputMode="decimal" value={centerLat} onChange={(e) => { setCenterLat(e.target.value); setFixAccuracy(null); }} placeholder="28.6139" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="fence-lng">Centre longitude</Label>
                  <Input id="fence-lng" inputMode="decimal" value={centerLng} onChange={(e) => { setCenterLng(e.target.value); setFixAccuracy(null); }} placeholder="77.2090" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="fence-radius">Radius (metres)</Label>
                  <Input id="fence-radius" inputMode="numeric" value={radiusMeters} onChange={(e) => setRadiusMeters(e.target.value)} placeholder="150" />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button type="button" variant="outline" size="sm" onClick={fillFromMyLocation} disabled={locating}>
                  {locating ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Crosshair className="h-4 w-4 mr-2" />}
                  Use my current location
                </Button>
                {fixAccuracy !== null && (
                  <span className={`text-xs ${Number.isFinite(radius) && fixAccuracy > radius ? "text-warning" : "text-muted-foreground"}`}>
                    Location accurate to about {fixAccuracy} m
                    {Number.isFinite(radius) && fixAccuracy > radius ? " — less precise than the radius; stand at the site or enter the coordinates." : "."}
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                A check-in whose own fix is less precise than the radius is not trusted to be inside, so very small radii make check-ins go to review.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <Label htmlFor="fence-polygon">Polygon points</Label>
              <Textarea
                id="fence-polygon"
                value={polygonText}
                onChange={(e) => setPolygonText(e.target.value)}
                placeholder={`Either JSON: [[lng,lat],[lng,lat],[lng,lat]]\n\nOr one point per line:\n77.2088,28.6141\n77.2096,28.6141\n77.2096,28.6135`}
                className="min-h-[180px] font-mono text-sm"
              />
              <div className="text-xs text-muted-foreground">
                Points are in <span className="font-mono">[lng, lat]</span> order; at least three.
              </div>
            </div>
          )}

          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between border border-border rounded-lg p-3">
            <div className="flex items-center gap-3">
              <Switch checked={allowDirectAttendance} onCheckedChange={setAllowDirectAttendance} aria-label="Allow direct attendance" />
              <div>
                <div className="font-medium">Allow direct attendance</div>
                <div className="text-xs text-muted-foreground">Inside this fence, the location check passes. Late arrivals still go to review.</div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Switch checked={isActive} onCheckedChange={setIsActive} aria-label="Active" />
              <div>
                <div className="font-medium">Active</div>
                <div className="text-xs text-muted-foreground">Inactive fences won&apos;t match.</div>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end gap-4">
        <Button variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>
        {canSave && (
          <Button onClick={submit} disabled={saving}>
            <Save className="h-4 w-4 mr-2" />
            {saving ? "Saving…" : submitLabel}
          </Button>
        )}
      </div>
    </>
  );
}
