"use client";

import React, { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/components/ui/use-toast";
import { describeRequestError } from "@/lib/api/requestError";
import { formatINR } from "@/lib/format";
import { IndianRupee, TrendingUp, AlertCircle, Link as LinkIcon, Unlink } from "lucide-react";
import { 
  getProjectAssignedBudget, 
  assignBudgetToProject, 
  unassignBudgetFromProject,
  getAvailableBudgets,
  type AssignedBudget,
  type AvailableBudget
} from "@/lib/api/projectBudgetAssignmentApi";

interface ProjectBudgetProps {
  projectId: string;
}

export const ProjectBudget: React.FC<ProjectBudgetProps> = ({ projectId }) => {
  const [budget, setBudget] = useState<AssignedBudget | null>(null);
  const [loading, setLoading] = useState(true);
  const [isAssignDialogOpen, setIsAssignDialogOpen] = useState(false);
  const [availableBudgets, setAvailableBudgets] = useState<AvailableBudget[]>([]);
  const [selectedBudgetId, setSelectedBudgetId] = useState("");
  const [confirmUnassign, setConfirmUnassign] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchBudget();
  }, [projectId]);

  const fetchBudget = async () => {
    try {
      setLoading(true);
      const data = await getProjectAssignedBudget(projectId);
      setBudget(data);
    } catch (error) {
      setBudget(null);
      toast({ title: "Could not load the budget", description: describeRequestError(error, "Try again later"), variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const handleAssignBudget = async () => {
    if (!selectedBudgetId || busy) return;
    setBusy(true);
    try {
      await assignBudgetToProject(projectId, selectedBudgetId);
      toast({ title: "Success", description: "Budget assigned successfully" });
      setIsAssignDialogOpen(false);
      fetchBudget();
    } catch (error) {
      toast({ title: "Error", description: describeRequestError(error, "Failed to assign budget"), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const handleUnassignBudget = () => setConfirmUnassign(true);

  const unassignBudget = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await unassignBudgetFromProject(projectId);
      toast({ title: "Success", description: "Budget unassigned successfully" });
      setConfirmUnassign(false);
      fetchBudget();
    } catch (error) {
      toast({ title: "Error", description: describeRequestError(error, "Failed to unassign budget"), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const unassignDialog = (
    <AlertDialog open={confirmUnassign} onOpenChange={(open) => { if (!busy) setConfirmUnassign(open); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Unassign this budget?</AlertDialogTitle>
          <AlertDialogDescription>
            The budget stays as it is; it is only detached from this project. You can assign it again later.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Keep</AlertDialogCancel>
          <AlertDialogAction onClick={(e) => { e.preventDefault(); void unassignBudget(); }} disabled={busy}>
            {busy ? "Unassigning…" : "Unassign"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  const openAssignDialog = async () => {
    try {
      const budgets = await getAvailableBudgets();
      setAvailableBudgets(budgets);
      setIsAssignDialogOpen(true);
    } catch (error) {
      toast({ title: "Error", description: describeRequestError(error, "Failed to load available budgets"), variant: "destructive" });
    }
  };

  const assignDialog = (
  <Dialog open={isAssignDialogOpen} onOpenChange={setIsAssignDialogOpen}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Assign Existing Budget</DialogTitle>
      </DialogHeader>
      <div className="space-y-4">
        <div>
          <label htmlFor="assign-budget" className="text-sm font-medium">Select Budget</label>
          <Select value={selectedBudgetId} onValueChange={setSelectedBudgetId}>
            <SelectTrigger id="assign-budget">
              <SelectValue placeholder="Choose a budget" />
            </SelectTrigger>
            <SelectContent>
              {availableBudgets.length === 0 ? (
                <div className="p-2 text-sm text-muted-foreground">No available budgets</div>
              ) : (
                availableBudgets.map((b) => (
                  <SelectItem key={b._id} value={b._id}>
                    {b.name} - {formatINR(b.totalAmount)} ({b.fiscalYear})
                  </SelectItem>
                ))
              )}
            </SelectContent>
          </Select>
        </div>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={() => setIsAssignDialogOpen(false)} disabled={busy}>Cancel</Button>
        <Button onClick={handleAssignBudget} disabled={!selectedBudgetId || busy}>{busy ? "Assigning…" : "Assign Budget"}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
  );

  if (loading) return <div className="p-4 text-muted-foreground">Loading budget...</div>;

  // No budget assigned
  if (!budget) {
    return (
      <Card>
        <CardContent className="pt-6 text-center">
          <IndianRupee className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-semibold mb-2">No Budget Assigned</h3>
          <p className="text-muted-foreground mb-4">Assign an existing budget or create a new one</p>
          <div className="flex gap-2 justify-center">
            <Button onClick={openAssignDialog}>
              <LinkIcon className="w-4 h-4 mr-2" /> Assign Budget
            </Button>
          </div>
          {assignDialog}
        </CardContent>
      </Card>
    );
  }

  // Budget pending approval
  if (budget.status === 'pending' || budget.status === 'review') {
    return (
      <Card>
        <CardContent className="pt-6">
          <div className="text-center mb-4">
            <AlertCircle className="w-12 h-12 text-warning mx-auto mb-4" />
            <h3 className="text-lg font-semibold mb-2">Budget Pending Approval</h3>
            <Badge className="bg-warning-subtle text-warning mb-2">{budget.status}</Badge>
            <p className="text-muted-foreground">Waiting for manager approval</p>
          </div>
          <div className="border-t pt-4 space-y-2">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Budget Name:</span>
              <span className="font-semibold">{budget.name}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Total Amount:</span>
              <span className="font-semibold">{formatINR(budget.totalAmount)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Categories:</span>
              <span className="font-semibold">{budget.categories.length}</span>
            </div>
          </div>
          <div className="flex gap-2 mt-4">
            <Button variant="outline" className="flex-1" onClick={handleUnassignBudget}>
              <Unlink className="w-4 h-4 mr-2" /> Unassign
            </Button>
          </div>
          {unassignDialog}
        </CardContent>
      </Card>
    );
  }

  // Budget rejected
  if (budget.status === 'rejected') {
    return (
      <Card>
        <CardContent className="pt-6 text-center">
          <AlertCircle className="w-12 h-12 text-error mx-auto mb-4" />
          <h3 className="text-lg font-semibold mb-2">Budget Rejected</h3>
          <Badge className="bg-error-subtle text-error mb-2">Rejected</Badge>
          {budget.rejectionReason && (
            <p className="text-sm text-muted-foreground mb-4">Reason: {budget.rejectionReason}</p>
          )}
          <div className="flex gap-2 justify-center">
            <Button onClick={openAssignDialog}>
              <LinkIcon className="w-4 h-4 mr-2" /> Assign Another Budget
            </Button>
            {assignDialog}
            <Button variant="outline" onClick={handleUnassignBudget}>
              <Unlink className="w-4 h-4 mr-2" /> Unassign
            </Button>
          </div>
          {unassignDialog}
        </CardContent>
      </Card>
    );
  }

  // Budget approved - show full details
  const utilizationPercent = budget.totalAmount > 0 ? (budget.spentAmount / budget.totalAmount) * 100 : 0;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex justify-between items-center">
            <div>
              <CardTitle>{budget.name}</CardTitle>
              <p className="text-sm text-muted-foreground mt-1">{budget.description}</p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={handleUnassignBudget}>
                <Unlink className="w-4 h-4 mr-2" /> Unassign
              </Button>
            </div>
          </div>
        </CardHeader>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <IndianRupee className="w-4 h-4 text-info" />
              Total Budget
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{formatINR(budget.totalAmount)}</div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-error" />
              Spent Amount
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-error">{formatINR(budget.spentAmount)}</div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-success" />
              Remaining
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-success">{formatINR(budget.remainingAmount)}</div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div className="flex justify-between items-center">
            <CardTitle>Budget Utilization</CardTitle>
            <Badge className={utilizationPercent > 90 ? "bg-error-subtle text-error" : utilizationPercent > 70 ? "bg-warning-subtle text-warning" : "bg-success-subtle text-success"}>
              {utilizationPercent.toFixed(1)}%
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          <div className="w-full bg-muted rounded-full h-4">
            <div 
              className={`h-4 rounded-full transition-all ${utilizationPercent > 90 ? 'bg-error' : utilizationPercent > 70 ? 'bg-warning' : 'bg-success'}`}
              style={{ width: `${Math.min(utilizationPercent, 100)}%` }}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Budget Categories</CardTitle>
        </CardHeader>
        <CardContent>
          {budget.categories.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              No categories defined
            </div>
          ) : (
            <div className="space-y-4">
              {budget.categories.map((category, index) => {
                const catUtilization = category.allocatedAmount > 0 ? (category.spentAmount / category.allocatedAmount) * 100 : 0;
                return (
                  <Card key={index}>
                    <CardContent className="pt-6">
                      <div className="flex justify-between items-start mb-3">
                        <div className="flex-1">
                          <h4 className="font-semibold">{category.name}</h4>
                          {category.description && (
                            <p className="text-sm text-muted-foreground">{category.description}</p>
                          )}
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm mb-2">
                        <div>
                          <span className="text-muted-foreground">Allocated:</span>
                          <div className="font-semibold">{formatINR(category.allocatedAmount)}</div>
                        </div>
                        <div>
                          <span className="text-muted-foreground">Spent:</span>
                          <div className="font-semibold text-error">{formatINR(category.spentAmount)}</div>
                        </div>
                        <div>
                          <span className="text-muted-foreground">Remaining:</span>
                          <div className="font-semibold text-success">{formatINR(category.allocatedAmount - category.spentAmount)}</div>
                        </div>
                      </div>
                      <div className="w-full bg-muted rounded-full h-2">
                        <div 
                          className={`h-2 rounded-full transition-all ${catUtilization > 100 ? 'bg-error' : catUtilization > 90 ? 'bg-warning' : 'bg-success'}`}
                          style={{ width: `${Math.min(catUtilization, 100)}%` }}
                        />
                      </div>
                      <div className="text-xs text-muted-foreground mt-1">{catUtilization.toFixed(1)}% utilized</div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {unassignDialog}
      {assignDialog}
    </div>
  );
};
