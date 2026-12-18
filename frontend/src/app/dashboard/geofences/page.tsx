"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { PermissionGuard } from "@/components/PermissionGuard";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { toast } from "@/components/ui/use-toast";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Crosshair, Loader2, MapPin } from "lucide-react";
import { geofenceAPI, GeoFence, GeoFenceCheckResult, GeoFenceType, parseCoordinate } from "@/lib/api/geofenceAPI";
import { describeRequestError } from "@/lib/api/requestError";
import { getCurrentPosition, geoStatusMessage } from "@/lib/utils/geolocation";

const fenceTypeLabel = (t: GeoFenceType) => (t === "circle" ? "Circle" : "Polygon");

/**
 * Also rendered inline by the Organization Setup hub's Geofencing tab. In that
 * mode the hub already supplies the page chrome and heading, so `embedded`
 * drops the Layout/PageShell wrapper and the standalone PageHeader — the New
 * Fence action moves to a compact row so it stays reachable.
 */
export default function GeoFencesPage({ embedded = false }: { embedded?: boolean }) {
  const router = useRouter();
  const [tab, setTab] = useState<"fences" | "test">("fences");

  const [loading, setLoading] = useState(false);
  const [fences, setFences] = useState<GeoFence[]>([]);

  // Test panel
  const [testLat, setTestLat] = useState<string>("");
  const [testLng, setTestLng] = useState<string>("");
  const [testAccuracy, setTestAccuracy] = useState<string>("");
  const [testResult, setTestResult] = useState<GeoFenceCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [locating, setLocating] = useState(false);
  const [deactivateTarget, setDeactivateTarget] = useState<GeoFence | null>(null);
  const [deactivating, setDeactivating] = useState(false);

  const openCreate = () => router.push("/dashboard/geofences/create");
  const openEdit = (f: GeoFence) => router.push(`/dashboard/geofences/${f._id}/edit`);

  const loadFences = async () => {
    setLoading(true);
    try {
      const data = await geofenceAPI.list();
      setFences(Array.isArray(data) ? data : []);
    } catch (error) {
      toast({
        title: "Failed to load",
        description: describeRequestError(error, "Could not fetch geo fences"),
        variant: "destructive"
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFences();
  }, []);

  const sortedFences = useMemo(() => {
    return [...fences].sort((a, b) => Number(new Date(b.updatedAt)) - Number(new Date(a.updatedAt)));
  }, [fences]);

  const deactivateFence = async () => {
    if (!deactivateTarget) return;
    setDeactivating(true);
    try {
      await geofenceAPI.deactivate(deactivateTarget._id);
      toast({ title: "Deactivated", description: `${deactivateTarget.name} no longer matches check-ins.` });
      await loadFences();
    } catch (error) {
      toast({
        title: "Deactivation failed",
        description: describeRequestError(error, "Unable to deactivate geo fence"),
        variant: "destructive"
      });
    } finally {
      setDeactivating(false);
      setDeactivateTarget(null);
    }
  };

  const fillFromMyLocation = async () => {
    setLocating(true);
    try {
      const { fix, status } = await getCurrentPosition();
      if (!fix) {
        toast({ title: "No location", description: geoStatusMessage(status) ?? "Your location could not be read", variant: "destructive" });
        return;
      }
      setTestLat(fix.latitude.toFixed(6));
      setTestLng(fix.longitude.toFixed(6));
      setTestAccuracy(String(Math.round(fix.accuracy)));
    } finally {
      setLocating(false);
    }
  };

  const runCheck = async () => {
    const latitude = parseCoordinate(testLat, "latitude");
    const longitude = parseCoordinate(testLng, "longitude");
    const accuracy = testAccuracy.trim() ? Number(testAccuracy) : undefined;
    if (latitude === null || longitude === null) {
      toast({ title: "Enter a point", description: "Give a latitude (-90 to 90) and a longitude (-180 to 180)", variant: "destructive" });
      return;
    }
    if (accuracy !== undefined && (!Number.isFinite(accuracy) || accuracy < 0)) {
      toast({ title: "Invalid accuracy", description: "Accuracy is a distance in metres", variant: "destructive" });
      return;
    }
    setChecking(true);
    setTestResult(null);
    try {
      setTestResult(await geofenceAPI.check({ latitude, longitude, accuracy }));
    } catch (error) {
      toast({
        title: "Check failed",
        description: describeRequestError(error, "Unable to check the point"),
        variant: "destructive"
      });
    } finally {
      setChecking(false);
    }
  };

  const newFenceAction = (
    <PermissionGuard permissions={["manage_geofences"]} fallback={null}>
      <Button onClick={openCreate}>New Fence</Button>
    </PermissionGuard>
  );

  const content = (
        <div className="space-y-6">
          {embedded ? (
            <div className="flex justify-end">{newFenceAction}</div>
          ) : (
            <PageHeader
              title="Geo Fences"
              description="Define office/location boundaries for attendance eligibility."
              icon={MapPin}
              actions={newFenceAction}
            />
          )}

          <Tabs value={tab} onValueChange={(v) => setTab(v === "test" ? "test" : "fences")}>
            <TabsList>
              <TabsTrigger value="fences">Fences</TabsTrigger>
              <TabsTrigger value="test">Test Coordinates</TabsTrigger>
            </TabsList>

            <TabsContent value="fences">
              <PermissionGuard
                permissions={["view_geofences", "manage_geofences"]}
                fallback={
                  <Card>
                    <CardHeader>
                      <CardTitle>Access restricted</CardTitle>
                      <CardDescription>You don&apos;t have permission to view geo fences.</CardDescription>
                    </CardHeader>
                  </Card>
                }
              >
                <Card>
                  <CardHeader>
                    <CardTitle>Configured fences</CardTitle>
                    <CardDescription>Circle or polygon boundaries. Deactivated fences won&apos;t match.</CardDescription>
                  </CardHeader>
                  <CardContent>
                    {loading ? (
                      <div className="text-sm text-muted-foreground">Loading...</div>
                    ) : sortedFences.length === 0 ? (
                      <div className="text-sm text-muted-foreground">No geo fences yet.</div>
                    ) : (
                      <div className="overflow-x-auto">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Name</TableHead>
                              <TableHead>Type</TableHead>
                              <TableHead>Status</TableHead>
                              <TableHead>Direct</TableHead>
                              <TableHead className="text-right">Actions</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {sortedFences.map((f) => (
                              <TableRow key={f._id}>
                                <TableCell className="font-medium">
                                  <div className="space-y-1">
                                    <div>{f.name}</div>
                                    {f.description ? (
                                      <div className="text-xs text-muted-foreground line-clamp-1">{f.description}</div>
                                    ) : null}
                                  </div>
                                </TableCell>
                                <TableCell>
                                  <Badge variant="outline">{fenceTypeLabel(f.type)}</Badge>
                                </TableCell>
                                <TableCell>
                                  {f.isActive ? (
                                    <Badge>Active</Badge>
                                  ) : (
                                    <Badge variant="secondary">Inactive</Badge>
                                  )}
                                </TableCell>
                                <TableCell>
                                  {f.allowDirectAttendance ? (
                                    <Badge variant="outline">Allowed</Badge>
                                  ) : (
                                    <Badge variant="secondary">Review</Badge>
                                  )}
                                </TableCell>
                                <TableCell className="text-right space-x-2">
                                  <PermissionGuard permissions={["manage_geofences"]} fallback={null}>
                                    <Button size="sm" variant="outline" onClick={() => openEdit(f)}>
                                      Edit
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="destructive"
                                      disabled={!f.isActive}
                                      onClick={() => setDeactivateTarget(f)}
                                    >
                                      Deactivate
                                    </Button>
                                  </PermissionGuard>
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </PermissionGuard>
            </TabsContent>

            <TabsContent value="test">
              <Card>
                <CardHeader>
                  <CardTitle>Test a GPS point</CardTitle>
                  <CardDescription>
                    Checks whether a coordinate matches any active fence, as a check-in would. A fix less precise than a fence&apos;s radius is not trusted to be inside it.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                    <div className="space-y-2">
                      <Label htmlFor="test-lat">Latitude</Label>
                      <Input id="test-lat" inputMode="decimal" value={testLat} onChange={(e) => setTestLat(e.target.value)} placeholder="e.g. 28.6139" />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="test-lng">Longitude</Label>
                      <Input id="test-lng" inputMode="decimal" value={testLng} onChange={(e) => setTestLng(e.target.value)} placeholder="e.g. 77.2090" />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="test-accuracy">Accuracy (m, optional)</Label>
                      <Input id="test-accuracy" inputMode="numeric" value={testAccuracy} onChange={(e) => setTestAccuracy(e.target.value)} placeholder="e.g. 20" />
                    </div>
                    <div className="flex items-end gap-2">
                      <Button onClick={runCheck} disabled={checking}>
                        {checking ? "Checking..." : "Check"}
                      </Button>
                      <Button variant="outline" onClick={fillFromMyLocation} disabled={locating} aria-label="Use my current location">
                        {locating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Crosshair className="h-4 w-4" />}
                      </Button>
                    </div>
                  </div>

                  {testResult ? (
                    <div className="rounded-lg border border-border p-4 space-y-2">
                      <div className="flex items-center justify-between">
                        <div className="font-medium">Result</div>
                        {testResult.inside ? <Badge>Inside</Badge> : <Badge variant="secondary">Outside</Badge>}
                      </div>
                      {testResult.matches.length > 0 ? (
                        <ul className="text-sm list-disc ml-5">
                          {testResult.matches.map(m => (
                            <li key={m.name}>
                              {m.name} — {m.allowDirectAttendance ? "location check passes" : "goes to review"}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <div className="text-sm text-muted-foreground">No matching fences{testAccuracy ? " at that accuracy" : ""}.</div>
                      )}
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </div>
  );

  const confirm = (
    <AlertDialog open={!!deactivateTarget} onOpenChange={(open) => { if (!open && !deactivating) setDeactivateTarget(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Deactivate {deactivateTarget?.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            Check-ins inside it will no longer pass the location check and will go to review. You can reactivate it from the edit page.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deactivating}>Cancel</AlertDialogCancel>
          <AlertDialogAction disabled={deactivating} onClick={(e) => { e.preventDefault(); deactivateFence(); }}>
            {deactivating ? "Deactivating…" : "Deactivate"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return embedded ? (
    <>{content}{confirm}</>
  ) : (
    <>
      <PageShell>{content}</PageShell>
      {confirm}
    </>
  );
}
