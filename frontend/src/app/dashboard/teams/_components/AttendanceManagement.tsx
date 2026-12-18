"use client";

import React, { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/use-toast";
import { CheckCircle, XCircle, Clock } from "lucide-react";
import attendanceAPI from "@/lib/api/attendanceAPI";
import EmptyState from "@/components/shared/EmptyState";
import { ErrorState } from "@/components/ui/error-state";
import { SubmitButton } from "@/components/ui/submit-button";
import { getErrorMessage } from "@/lib/errorHandler";
import { formatDate, formatTime } from "@/lib/format";

interface TeamMember {
  _id: string;
  firstName: string;
  lastName: string;
}

export default function AttendanceManagement({ teamMembers }: { teamMembers: TeamMember[] }) {
  const [pendingApprovals, setPendingApprovals] = useState<any[]>([]);
  const [showRejectDialog, setShowRejectDialog] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [rejecting, setRejecting] = useState(false);

  useEffect(() => {
    fetchPendingApprovals();
  }, []);

  const fetchPendingApprovals = async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const data = await attendanceAPI.getPendingApprovals();
      setPendingApprovals(data);
    } catch (error) {
      setLoadError(error);
    } finally {
      setLoading(false);
    }
  };

  const handleApprove = async (id: string) => {
    try {
      await attendanceAPI.approve(id);
      toast({ title: "Success", description: "Attendance approved." });
      fetchPendingApprovals();
    } catch (error) {
      toast({ title: "Error", description: getErrorMessage(error, "Failed to approve attendance."), variant: "destructive" });
    }
  };

  const handleReject = async () => {
    if (!selectedRecord) return;
    setRejecting(true);
    try {
      await attendanceAPI.reject(selectedRecord, rejectionReason);
      toast({ title: "Success", description: "Attendance rejected." });
      setShowRejectDialog(false);
      setRejectionReason("");
      fetchPendingApprovals();
    } catch (error) {
      toast({ title: "Error", description: getErrorMessage(error, "Failed to reject attendance."), variant: "destructive" });
    } finally {
      setRejecting(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base">
            Pending Approvals
            {pendingApprovals.length > 0 && (
              <Badge variant="secondary" className="ml-2">
                {pendingApprovals.length}
              </Badge>
            )}
          </CardTitle>
        </div>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-20 rounded-lg bg-muted animate-pulse" />
            ))}
          </div>
        ) : loadError !== null ? (
          <ErrorState compact error={loadError} fallback="Could not load pending approvals" onRetry={fetchPendingApprovals} />
        ) : pendingApprovals.length > 0 ? (
          <div className="space-y-3">
            {pendingApprovals.map((record: any) => (
              <div
                key={record._id}
                className="p-4 rounded-lg border border-border transition-colors hover:bg-muted/30"
              >
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                  <div className="space-y-1">
                    <p className="font-medium text-sm text-foreground">
                      {record.teamMember?.firstName} {record.teamMember?.lastName}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatDate(record.date, "weekday")}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Check-in: {formatTime(record.checkIn)}
                    </p>
                    {record.cardId && (
                      <p className="text-xs text-muted-foreground">Card: {record.cardId}</p>
                    )}
                    <Badge variant="outline" className="mt-1 text-xs">
                      {record.entrySource}
                    </Badge>
                  </div>
                  <div className="flex gap-2 flex-shrink-0">
                    <SubmitButton type="button" size="sm" onClick={() => handleApprove(record._id)}>
                      <CheckCircle className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                      Approve
                    </SubmitButton>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => {
                        setSelectedRecord(record._id);
                        setShowRejectDialog(true);
                      }}
                    >
                      <XCircle className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                      Reject
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={Clock}
            title="No pending approvals"
            description="All attendance records have been reviewed."
          />
        )}
      </CardContent>

      {/* Reject Dialog */}
      <Dialog open={showRejectDialog} onOpenChange={setShowRejectDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject Attendance</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <div>
              <Label htmlFor="rejectionReason">Reason for rejection</Label>
              <Input
                id="rejectionReason"
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="Enter reason..."
              />
            </div>
            <SubmitButton type="button" pending={rejecting} onClick={handleReject} variant="destructive" className="w-full">
              Reject Attendance
            </SubmitButton>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
