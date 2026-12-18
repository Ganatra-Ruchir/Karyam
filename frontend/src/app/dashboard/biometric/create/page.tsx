"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/components/ui/use-toast";
import { SubmitButton } from "@/components/ui/submit-button";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { ArrowLeft, Fingerprint, Save } from "lucide-react";
import biometricAPI, { BiometricMachine } from "@/lib/api/biometricAPI";
import { describeRequestError } from "@/lib/api/requestError";
import PushTokenDialog from "@/components/biometric/PushTokenDialog";

export default function CreateBiometricMachinePage() {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [formData, setFormData] = useState<Partial<BiometricMachine>>({
    name: "",
    ipAddress: "",
    port: 4370,
    serialNumber: "",
    connectionType: "sdk",
    protocol: "zk",
    location: "",
    isActive: true,
  });

  const [issuedToken, setIssuedToken] = useState<string | null>(null);

  const handleSubmit = async () => {
    if (!formData.name?.trim()) {
      toast({ title: "Validation Error", description: "Name is required", variant: "destructive" });
      return;
    }
    if (formData.connectionType === "push" && !formData.serialNumber?.trim()) {
      toast({ title: "Validation Error", description: "A push device needs its serial number", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const created = await biometricAPI.createMachine(formData);
      toast({ title: "Created", description: "New machine added successfully" });
      if (created.pushToken) {
        // Shown once; navigation waits until the dialog is dismissed.
        setIssuedToken(created.pushToken);
      } else {
        router.push("/dashboard/biometric");
      }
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

  return (
    <PageShell maxWidth="xl">
      <div className="space-y-6">
        <PageHeader
          title="Add Biometric Machine"
          description="Configure a new attendance terminal endpoint."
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
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="Front Office Machine"
                />
              </div>
              <div>
                <Label htmlFor="location">Location</Label>
                <Input
                  id="location"
                  value={formData.location}
                  onChange={(e) => setFormData({ ...formData, location: e.target.value })}
                  placeholder="Main Entrance"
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
                  <SelectValue placeholder="Select type" />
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
                    value={formData.ipAddress}
                    onChange={(e) => setFormData({ ...formData, ipAddress: e.target.value })}
                    placeholder="192.168.1.201"
                  />
                </div>
                <div>
                  <Label htmlFor="port">Port</Label>
                  <Input
                    id="port"
                    type="number"
                    value={formData.port}
                    onChange={(e) => setFormData({ ...formData, port: parseInt(e.target.value) || 0 })}
                    placeholder="4370"
                  />
                </div>
              </div>
            ) : (
              <div>
                <Label htmlFor="sn">Serial Number</Label>
                <Input
                  id="sn"
                  value={formData.serialNumber}
                  onChange={(e) => setFormData({ ...formData, serialNumber: e.target.value })}
                  placeholder="ZKTEST001"
                />
              </div>
            )}
          </CardContent>
        </Card>

        <div className="flex justify-end gap-4">
          <Button variant="outline" onClick={() => router.push("/dashboard/biometric")} disabled={saving}>
            Cancel
          </Button>
          <SubmitButton type="button" onClick={handleSubmit} disabled={!!issuedToken} pending={saving} pendingText="Saving…">
            <Save className="h-4 w-4 mr-2" />
            Save Machine
          </SubmitButton>
        </div>
      </div>
      <PushTokenDialog
        open={!!issuedToken}
        token={issuedToken}
        serialNumber={formData.serialNumber}
        onClose={() => router.push("/dashboard/biometric")}
      />
    </PageShell>
  );
}
