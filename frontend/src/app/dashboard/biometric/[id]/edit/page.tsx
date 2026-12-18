"use client";

import React, { useState, useEffect } from "react";
import { useRouter, useParams } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/components/ui/use-toast";
import { SubmitButton } from "@/components/ui/submit-button";
import { Spinner } from "@/components/ui/spinner";
import { ErrorState } from "@/components/ui/error-state";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { ArrowLeft, Fingerprint, KeyRound, Save } from "lucide-react";
import biometricAPI, { BiometricMachine } from "@/lib/api/biometricAPI";
import { describeRequestError } from "@/lib/api/requestError";
import PushTokenDialog from "@/components/biometric/PushTokenDialog";

export default function EditBiometricMachinePage() {
  const router = useRouter();
  const params = useParams();
  const machineId = params?.id as string;
  const confirm = useConfirm();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [formData, setFormData] = useState<Partial<BiometricMachine>>({});

  useEffect(() => {
    if (!machineId) return;
    (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const machines: BiometricMachine[] = await biometricAPI.getMachines();
        const machine = Array.isArray(machines) ? machines.find((m) => m._id === machineId) : null;
        if (!machine) {
          setNotFound(true);
          return;
        }
        setFormData(machine);
      } catch (error) {
        setLoadError(error);
      } finally {
        setLoading(false);
      }
    })();
  }, [machineId, reloadKey]);

  const handleSubmit = async () => {
    if (!formData.name?.trim()) {
      toast({ title: "Validation Error", description: "Name is required", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      await biometricAPI.updateMachine(machineId, formData);
      toast({ title: "Updated", description: "Machine updated successfully" });
      router.push("/dashboard/biometric");
    } catch (error) {
      toast({
        title: "Error",
        description: describeRequestError(error, "Failed to save machine"),
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const [issuedToken, setIssuedToken] = useState<string | null>(null);

  // The dialog stays open while the request runs and shows a failure inline.
  const handleRotate = async () => {
    let token: string | null = null;
    const issued = await confirm({
      title: "Issue a new device token?",
      description: "The current token stops working immediately. The device will be refused until the new token is entered on it.",
      confirmLabel: "Issue new token",
      destructive: true,
      onConfirm: async () => {
        const { pushToken } = await biometricAPI.rotatePushToken(machineId);
        token = pushToken;
      },
    });
    if (issued && token) setIssuedToken(token);
  };

  if (loading) {
    return (
      <PageShell maxWidth="xl">
        <Spinner center size="lg" label="Loading machine" className="h-64" />
      </PageShell>
    );
  }

  if (loadError) {
    return (
      <PageShell maxWidth="xl">
        <ErrorState
          error={loadError}
          fallback="Failed to load machine"
          onRetry={() => setReloadKey((k) => k + 1)}
        />
      </PageShell>
    );
  }

  if (notFound) {
    return (
      <PageShell maxWidth="xl">
        <div className="flex h-[60vh] items-center justify-center">
          <Card>
            <CardContent className="pt-6 text-center">
              <h2 className="text-xl font-semibold mb-2">Machine not found</h2>
              <Button onClick={() => router.push("/dashboard/biometric")}>Back to Biometric</Button>
            </CardContent>
          </Card>
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell maxWidth="xl">
      <div className="space-y-6">
        <PageHeader
          title="Edit Machine"
          description="Update terminal connection settings."
          icon={Fingerprint}
          actions={
            <Button variant="outline" onClick={() => router.push("/dashboard/biometric")}>
              <ArrowLeft className="h-4 w-4 mr-2" />
              Back to Biometric
            </Button>
          }
        />

        <Card>
          <CardHeader>
            <CardTitle>Connection Settings</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="name">Name *</Label>
                <Input
                  id="name"
                  value={formData.name ?? ""}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="location">Location</Label>
                <Input
                  id="location"
                  value={formData.location ?? ""}
                  onChange={(e) => setFormData({ ...formData, location: e.target.value })}
                />
              </div>
            </div>

            <div>
              <Label htmlFor="connection-type">Connection Type</Label>
              <Select
                value={formData.connectionType}
                onValueChange={(val) => setFormData({ ...formData, connectionType: val as BiometricMachine["connectionType"] })}
              >
                <SelectTrigger id="connection-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="sdk">SDK (Pull from IP)</SelectItem>
                  <SelectItem value="push">Push (Cloud ADMS)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {formData.connectionType === "sdk" ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="ip">IP Address</Label>
                  <Input
                    id="ip"
                    value={formData.ipAddress ?? ""}
                    onChange={(e) => setFormData({ ...formData, ipAddress: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor="port">Port</Label>
                  <Input
                    id="port"
                    type="number"
                    value={formData.port ?? 0}
                    onChange={(e) => setFormData({ ...formData, port: parseInt(e.target.value) || 0 })}
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <Label htmlFor="sn">Serial Number</Label>
                  <Input
                    id="sn"
                    value={formData.serialNumber ?? ""}
                    onChange={(e) => setFormData({ ...formData, serialNumber: e.target.value })}
                  />
                </div>
                <div className="flex flex-col gap-2 rounded-lg border border-border p-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-sm text-muted-foreground">
                    The device authenticates with its serial number and a token. Issue a new token if
                    it was lost or exposed, then enter it on the device.
                  </p>
                  <Button type="button" variant="outline" onClick={handleRotate}>
                    <KeyRound className="h-4 w-4 mr-2" />
                    Issue new token
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <div className="flex justify-end gap-4">
          <Button variant="outline" onClick={() => router.push("/dashboard/biometric")} disabled={saving}>
            Cancel
          </Button>
          <SubmitButton type="button" onClick={handleSubmit} pending={saving} pendingText="Saving…">
            <Save className="h-4 w-4 mr-2" />
            Save Machine
          </SubmitButton>
        </div>
      </div>

      <PushTokenDialog
        open={!!issuedToken}
        token={issuedToken}
        serialNumber={formData.serialNumber}
        onClose={() => setIssuedToken(null)}
      />
    </PageShell>
  );
}
