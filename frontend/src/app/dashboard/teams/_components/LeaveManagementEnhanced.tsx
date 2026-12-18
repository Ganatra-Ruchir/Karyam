"use client";

import React, { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/use-toast";
import { Calendar } from "lucide-react";
import leaveAPI from "@/lib/api/leaveAPI";
import EmptyState from "@/components/shared/EmptyState";
import { ErrorState } from "@/components/ui/error-state";
import { SubmitButton } from "@/components/ui/submit-button";
import { getErrorMessage } from "@/lib/errorHandler";
import { formatDate } from "@/lib/format";

interface TeamMember {
  _id: string;
  firstName: string;
  lastName: string;
}

const leaveStatusConfig: Record<string, string> = {
  pending: "bg-warning-subtle text-warning",
  approved: "bg-success-subtle text-success",
  rejected: "bg-error-subtle text-error",
  cancelled: "bg-muted text-muted-foreground",
};

export default function LeaveManagementEnhanced({ teamMembers }: { teamMembers: TeamMember[] }) {
  const [leaves, setLeaves] = useState<any[]>([]);
  const [showCancelDialog, setShowCancelDialog] = useState(false);
  const [showDocDialog, setShowDocDialog] = useState(false);
  const [selectedLeave, setSelectedLeave] = useState<string | null>(null);
  const [cancellationReason, setCancellationReason] = useState("");
  const [docData, setDocData] = useState({ name: "", url: "" });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetchLeaves();
  }, []);

  const fetchLeaves = async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const data = await leaveAPI.getAll();
      setLeaves(Array.isArray(data) ? data : []);
    } catch (error) {
      setLeaves([]);
      setLoadError(error);
    } finally {
      setLoading(false);
    }
  };

  const handleCancel = async () => {
    if (!selectedLeave) return;
    setSaving(true);
    try {
      await leaveAPI.cancel(selectedLeave, cancellationReason);
      toast({ title: "Success", description: "Absence cancelled." });
      setShowCancelDialog(false);
      setCancellationReason("");
      fetchLeaves();
    } catch (error) {
      toast({ title: "Error", description: getErrorMessage(error, "Failed to cancel absence."), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const handleAddDoc = async () => {
    if (!selectedLeave) return;
    setSaving(true);
    try {
      await leaveAPI.addDocument(selectedLeave, docData);
      toast({ title: "Success", description: "Document added." });
      setShowDocDialog(false);
      setDocData({ name: "", url: "" });
      fetchLeaves();
    } catch (error) {
      toast({ title: "Error", description: getErrorMessage(error, "Failed to add document."), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base">Absence Requests</CardTitle>
          {leaves.length > 0 && (
            <Badge variant="secondary">{leaves.length} total</Badge>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-24 rounded-lg bg-muted animate-pulse" />
            ))}
          </div>
        ) : loadError !== null ? (
          <ErrorState compact error={loadError} fallback="Could not load absence requests" onRetry={fetchLeaves} />
        ) : leaves.length > 0 ? (
          <div className="space-y-3">
            {leaves.map((leave: any) => (
              <div
                key={leave._id}
                className="p-4 rounded-lg border border-border transition-colors hover:bg-muted/30"
              >
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                  <div className="space-y-1.5">
                    <p className="font-medium text-sm text-foreground">
                      {leave.teamMember?.firstName} {leave.teamMember?.lastName}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatDate(leave.startDate)} – {formatDate(leave.endDate)}
                    </p>
                    <p className="text-xs text-muted-foreground">{leave.reason}</p>
                    <div className="flex items-center gap-2 mt-1">
                      <Badge className={leaveStatusConfig[leave.status] || "bg-muted"}>
                        {leave.status}
                      </Badge>
                      <Badge variant="outline" className="text-xs">
                        {leave.leaveType}
                      </Badge>
                    </div>
                  </div>
                  <div className="flex gap-2 flex-shrink-0">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setSelectedLeave(leave._id);
                        setShowDocDialog(true);
                      }}
                    >
                      Add Doc
                    </Button>
                    {(leave.status === "pending" || leave.status === "approved") && (
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => {
                          setSelectedLeave(leave._id);
                          setShowCancelDialog(true);
                        }}
                      >
                        Cancel
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={Calendar}
            title="No absence requests"
            description="No absence requests have been submitted yet."
          />
        )}
      </CardContent>

      {/* Cancel Leave Dialog */}
      <Dialog open={showCancelDialog} onOpenChange={setShowCancelDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel Absence</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <div>
              <Label htmlFor="cancelReason">Reason for cancellation</Label>
              <Input
                id="cancelReason"
                value={cancellationReason}
                onChange={(e) => setCancellationReason(e.target.value)}
                placeholder="Enter reason..."
              />
            </div>
            <SubmitButton type="button" pending={saving} onClick={handleCancel} variant="destructive" className="w-full">
              Cancel Absence
            </SubmitButton>
          </div>
        </DialogContent>
      </Dialog>

      {/* Add Document Dialog */}
      <Dialog open={showDocDialog} onOpenChange={setShowDocDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Document</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <div>
              <Label htmlFor="docName">Document Name</Label>
              <Input
                id="docName"
                value={docData.name}
                onChange={(e) => setDocData({ ...docData, name: e.target.value })}
                placeholder="e.g., Medical Certificate"
              />
            </div>
            <div>
              <Label htmlFor="docUrl">Document URL</Label>
              <Input
                id="docUrl"
                value={docData.url}
                onChange={(e) => setDocData({ ...docData, url: e.target.value })}
                placeholder="https://..."
              />
            </div>
            <SubmitButton type="button" pending={saving} onClick={handleAddDoc} className="w-full">
              Add Document
            </SubmitButton>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
