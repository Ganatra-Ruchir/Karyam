"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "@/components/ui/use-toast";
import { describeRequestError } from "@/lib/api/requestError";
import { formatDate, todayInputValue } from "@/lib/format";
import {
  CalendarDays, ChevronLeft, ChevronRight, Clock, Loader2, Pencil, Plus, Trash2, Users,
} from "lucide-react";
import { usePermissions } from "@/contexts/PermissionContext";
import { useAuth } from "@/contexts/AuthContext";
import { useSocketEvent } from "@/lib/socket";
import plannerAPI, {
  MonthlyPlan, PlannerAvailability, PlannerProgress, PlannerTask,
} from "@/lib/api/plannerAPI";
import usersAPI from "@/lib/api/usersAPI";

/**
 * Admin calendar and monthly planner.
 *
 * Everything is read from and written to the server, so the same planner appears
 * on mobile, laptop and desktop with no local state to reconcile.
 *
 * Team Members reach this page too: without `manage_planner` it is read-only apart
 * from ticking off their own assigned items, which is what the server allows.
 */

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/**
 * YYYY-MM-DD for a Date built from local calendar parts — used for the grid cells
 * and the date input, both of which are constructed locally.
 */
const toLocalDateInput = (d: Date): string => {
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
};

/**
 * The calendar day a stored `date` denotes. Scheduled items are date-only values
 * held at UTC midnight, so the day must be read back in UTC: converting that
 * instant to local time paints it one cell early for every viewer west of
 * Greenwich, which is why an item scheduled for the 29th showed up on the 28th
 * in New York while looking correct in Kolkata.
 */
const storedDayKey = (isoDate: string): string => new Date(isoDate).toISOString().slice(0, 10);

/**
 * How many items a day cell previews.
 *
 * Three normally; two once a day is carrying five or more, so that a busy day
 * spends a line on the "+N more" affordance rather than crowding the cell. The
 * rest are a click away on the day itself.
 */
const previewCount = (total: number): number => (total >= 5 ? 2 : 3);

/** What a cell cannot fit: shown on hover, where the report asks for it. */
const hoverDetail = (task: PlannerTask): string => {
  const parts = [task.title];
  if (task.startTime) parts.push(`${task.startTime}${task.endTime ? `–${task.endTime}` : ""}`);
  if (task.endDate) parts.push(`${storedDayKey(task.date)} → ${storedDayKey(task.endDate)}`);
  if (task.description) parts.push(task.description);
  if (task.blocksAvailability) parts.push("Blocks availability");
  return parts.join(" · ");
};

interface UserOption {
  _id: string;
  name?: string;
  email?: string;
}

const emptyTaskForm = {
  title: "",
  description: "",
  date: todayInputValue(),
  endDate: "",
  startTime: "",
  endTime: "",
  assignedTo: "",
  plan: "",
  blocksAvailability: false,
};

const refId = (value: PlannerTask["assignedTo"] | string | undefined): string =>
  !value ? "" : typeof value === "string" ? value : value._id;

/** Socket signals that mean "this planner changed" — the payload is ids only, so refetch. */
const PLANNER_EVENTS = [
  "planner:taskCreated",
  "planner:taskUpdated",
  "planner:taskDeleted",
  "planner:taskAssigned",
  "planner:planCreated",
  "planner:planUpdated",
  "planner:planDeleted",
] as const;

type PendingDelete =
  | { kind: "plan"; plan: MonthlyPlan }
  | { kind: "task"; task: PlannerTask }
  | null;

export default function PlannerPage() {
  const { user } = useAuth();
  const { hasPermission } = usePermissions();
  // `manage_planner` is the ADMIN right: scheduling work onto other people's
  // days, and editing plans that are not yours. Keeping your own planner needs
  // nothing — gating creation on it locked team members out of their own
  // calendar, which is the reported problem.
  const canManage = hasPermission("manage_planner");
  const ownsPlan = (plan: MonthlyPlan) => plan.owner === user?._id;
  const ownsTask = (task: PlannerTask) => task.owner === user?._id;
  const canViewProgress = hasPermission("view_planner_progress");
  // Reading someone else's planner or availability is what `view_planner` grants.
  const canViewOthers = hasPermission("view_planner");

  const today = useMemo(() => new Date(), []);
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth() + 1);

  const [plans, setPlans] = useState<MonthlyPlan[]>([]);
  const [tasks, setTasks] = useState<PlannerTask[]>([]);
  const [progress, setProgress] = useState<PlannerProgress | null>(null);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [loading, setLoading] = useState(true);

  const [statusFilter, setStatusFilter] = useState<"all" | "pending" | "completed">("all");
  const [mineOnly, setMineOnly] = useState(false);

  const [planDialogOpen, setPlanDialogOpen] = useState(false);
  const [planForm, setPlanForm] = useState({ title: "", description: "" });
  /** null = the dialog is creating; a plan = it is editing that plan. */
  const [editingPlan, setEditingPlan] = useState<MonthlyPlan | null>(null);
  const [taskDialogOpen, setTaskDialogOpen] = useState(false);
  // The day whose full list is open. A cell shows only a preview, so opening a
  // day is the way to reach every item on it.
  const [openDayKey, setOpenDayKey] = useState<string | null>(null);
  const [taskForm, setTaskForm] = useState(emptyTaskForm);
  /** null = the item dialog is scheduling a new item; otherwise it edits this one. */
  const [editingTask, setEditingTask] = useState<PlannerTask | null>(null);
  const [saving, setSaving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete>(null);
  const [deleting, setDeleting] = useState(false);

  const [availabilityDate, setAvailabilityDate] = useState(todayInputValue());
  const [availabilityOwner, setAvailabilityOwner] = useState("");
  const [availability, setAvailability] = useState<PlannerAvailability | null>(null);
  const [checkingAvailability, setCheckingAvailability] = useState(false);

  const fetchAll = useCallback(async () => {
    try {
      setLoading(true);
      const taskParams: Parameters<typeof plannerAPI.getTasks>[0] = { month, year };
      if (statusFilter !== "all") taskParams.status = statusFilter;
      if (mineOnly) taskParams.assignedTo = "me";

      const [planList, taskList] = await Promise.all([
        plannerAPI.getPlans({ month, year }),
        plannerAPI.getTasks(taskParams),
      ]);
      setPlans(planList);
      setTasks(taskList);

      // Progress is permission-gated; asking without it would 403 noisily.
      if (canViewProgress) {
        setProgress(await plannerAPI.getProgress({ month, year }));
      }
    } catch (error: unknown) {
      toast({
        title: "Error",
        description: describeRequestError(error, "Failed to load the planner"),
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }, [month, year, statusFilter, mineOnly, canViewProgress]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  // Another device, or the person who scheduled work for you, changed something.
  // Debounced so a burst of signals costs one refetch.
  useSocketEvent(PLANNER_EVENTS[0], () => fetchAll(), [fetchAll], true);
  useSocketEvent(PLANNER_EVENTS[1], () => fetchAll(), [fetchAll], true);
  useSocketEvent(PLANNER_EVENTS[2], () => fetchAll(), [fetchAll], true);
  useSocketEvent(PLANNER_EVENTS[3], () => fetchAll(), [fetchAll], true);
  useSocketEvent(PLANNER_EVENTS[4], () => fetchAll(), [fetchAll], true);
  useSocketEvent(PLANNER_EVENTS[5], () => fetchAll(), [fetchAll], true);
  useSocketEvent(PLANNER_EVENTS[6], () => fetchAll(), [fetchAll], true);

  useEffect(() => {
    if (!canManage && !canViewOthers) return;
    usersAPI
      .getAll()
      .then((data: any) => setUsers(Array.isArray(data) ? data : data?.users ?? data?.data ?? []))
      .catch((error: unknown) => {
        setUsers([]);
        toast({
          title: "Could not load people",
          description: describeRequestError(error, "The assignee list is unavailable"),
          variant: "destructive",
        });
      });
  }, [canManage, canViewOthers]);

  const checkAvailability = async () => {
    if (!availabilityDate) return;
    setCheckingAvailability(true);
    try {
      setAvailability(
        await plannerAPI.getAvailability({
          date: availabilityDate,
          ...(availabilityOwner ? { owner: availabilityOwner } : {}),
        }),
      );
    } catch (error: unknown) {
      setAvailability(null);
      toast({
        title: "Could not check availability",
        description: describeRequestError(error, "Please try again"),
        variant: "destructive",
      });
    } finally {
      setCheckingAvailability(false);
    }
  };

  const shiftMonth = (delta: number) => {
    const next = new Date(year, month - 1 + delta, 1);
    setYear(next.getFullYear());
    setMonth(next.getMonth() + 1);
  };

  // A run occupies every day from its start to its end, so it is filed under
  // each of them: a week-long activity that appeared only on its first day was
  // invisible for the rest of the week it was actually running.
  const tasksByDay = useMemo(() => {
    const grouped = new Map<string, PlannerTask[]>();
    const push = (key: string, task: PlannerTask) => {
      const bucket = grouped.get(key);
      if (bucket) bucket.push(task);
      else grouped.set(key, [task]);
    };
    for (const task of tasks) {
      const startKey = storedDayKey(task.date);
      const endKey = task.endDate ? storedDayKey(task.endDate) : startKey;
      if (endKey <= startKey) {
        push(startKey, task);
        continue;
      }
      // Walk the run a day at a time. Stepping the UTC date keeps this on the
      // same calendar days the keys are built from, with no DST drift.
      const cursor = new Date(`${startKey}T00:00:00Z`);
      const last = new Date(`${endKey}T00:00:00Z`);
      while (cursor <= last) {
        push(cursor.toISOString().slice(0, 10), task);
        cursor.setUTCDate(cursor.getUTCDate() + 1);
      }
    }
    return grouped;
  }, [tasks]);

  const monthGrid = useMemo(() => {
    const first = new Date(year, month - 1, 1);
    const daysInMonth = new Date(year, month, 0).getDate();
    // Leading blanks so the 1st lands on its real weekday.
    const cells: Array<Date | null> = Array.from({ length: first.getDay() }, () => null);
    for (let day = 1; day <= daysInMonth; day += 1) {
      cells.push(new Date(year, month - 1, day));
    }
    return cells;
  }, [year, month]);

  const openCreatePlan = () => {
    setEditingPlan(null);
    setPlanForm({ title: "", description: "" });
    setPlanDialogOpen(true);
  };

  const openEditPlan = (plan: MonthlyPlan) => {
    setEditingPlan(plan);
    setPlanForm({ title: plan.title, description: plan.description ?? "" });
    setPlanDialogOpen(true);
  };

  const handleSubmitPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planForm.title.trim()) {
      toast({ title: "A title is required", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      if (editingPlan) {
        await plannerAPI.updatePlan(editingPlan._id, {
          title: planForm.title.trim(),
          description: planForm.description.trim(),
        });
        toast({ title: "Plan updated" });
      } else {
        await plannerAPI.createPlan({
          title: planForm.title.trim(),
          description: planForm.description.trim() || undefined,
          month,
          year,
        });
        toast({ title: "Plan created" });
      }
      setPlanDialogOpen(false);
      setEditingPlan(null);
      setPlanForm({ title: "", description: "" });
      fetchAll();
    } catch (error: unknown) {
      toast({
        title: "Error",
        description: describeRequestError(
          error,
          editingPlan ? "Failed to update the plan" : "Failed to create the plan",
        ),
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      if (pendingDelete.kind === "plan") {
        await plannerAPI.deletePlan(pendingDelete.plan._id);
        toast({ title: "Plan deleted", description: "Its scheduled items were kept." });
      } else {
        await plannerAPI.deleteTask(pendingDelete.task._id);
        setTasks((prev) => prev.filter((t) => t._id !== pendingDelete.task._id));
        toast({ title: "Removed" });
      }
      setPendingDelete(null);
      fetchAll();
    } catch (error: unknown) {
      toast({
        title: "Could not delete",
        description: describeRequestError(error, "Please try again"),
        variant: "destructive",
      });
    } finally {
      setDeleting(false);
    }
  };

  const openCreateTask = (date?: string) => {
    setEditingTask(null);
    setTaskForm({ ...emptyTaskForm, ...(date ? { date } : {}) });
    setTaskDialogOpen(true);
  };

  const openEditTask = (task: PlannerTask) => {
    setEditingTask(task);
    setTaskForm({
      title: task.title,
      description: task.description ?? "",
      date: storedDayKey(task.date),
      endDate: task.endDate ? storedDayKey(task.endDate) : "",
      startTime: task.startTime ?? "",
      endTime: task.endTime ?? "",
      assignedTo: refId(task.assignedTo),
      plan: task.plan ?? "",
      blocksAvailability: task.blocksAvailability,
    });
    setOpenDayKey(null);
    setTaskDialogOpen(true);
  };

  const handleSubmitTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskForm.title.trim()) {
      toast({ title: "A title is required", variant: "destructive" });
      return;
    }
    if (taskForm.startTime && taskForm.endTime && taskForm.endTime <= taskForm.startTime) {
      toast({ title: "End time must be after start time", variant: "destructive" });
      return;
    }
    if (taskForm.endDate && taskForm.endDate < taskForm.date) {
      toast({ title: "End date cannot be before the start date", variant: "destructive" });
      return;
    }
    setSaving(true);
    const endDate = taskForm.endDate && taskForm.endDate !== taskForm.date ? taskForm.endDate : "";
    try {
      if (editingTask) {
        await plannerAPI.updateTask(editingTask._id, {
          title: taskForm.title.trim(),
          description: taskForm.description.trim(),
          date: taskForm.date,
          // Cleared explicitly so shortening a run back to one day sticks.
          endDate: endDate || null,
          startTime: taskForm.startTime,
          endTime: taskForm.endTime,
          blocksAvailability: taskForm.blocksAvailability,
          ...(canManage ? { assignedTo: taskForm.assignedTo || null } : {}),
        });
        toast({ title: "Updated" });
      } else {
        await plannerAPI.createTask({
          title: taskForm.title.trim(),
          description: taskForm.description.trim() || undefined,
          date: taskForm.date,
          endDate: endDate || undefined,
          startTime: taskForm.startTime || undefined,
          endTime: taskForm.endTime || undefined,
          assignedTo: taskForm.assignedTo || undefined,
          plan: taskForm.plan || undefined,
          blocksAvailability: taskForm.blocksAvailability,
        });
        toast({ title: "Scheduled" });
      }
      setTaskDialogOpen(false);
      setEditingTask(null);
      setTaskForm({ ...emptyTaskForm, date: taskForm.date });
      fetchAll();
    } catch (error: unknown) {
      toast({
        title: "Error",
        description: describeRequestError(
          error,
          editingTask ? "Failed to update the item" : "Failed to schedule the item",
        ),
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const toggleTask = async (task: PlannerTask) => {
    const next = task.status === "completed" ? "pending" : "completed";
    try {
      await plannerAPI.updateTask(task._id, { status: next });
      setTasks((prev) =>
        prev.map((t) => (t._id === task._id ? { ...t, status: next } : t)),
      );
    } catch (error: unknown) {
      toast({
        title: "Could not update",
        description: describeRequestError(error, "Please try again"),
        variant: "destructive",
      });
    }
  };

  const assigneeName = (task: PlannerTask): string | null => {
    if (!task.assignedTo) return null;
    if (typeof task.assignedTo === "string") return "Assigned";
    return task.assignedTo.name ?? task.assignedTo.email ?? "Assigned";
  };

  /** The assignee may tick their own item off even without manage rights. */
  const canToggle = (task: PlannerTask): boolean => {
    if (canManage) return true;
    const id = typeof task.assignedTo === "string" ? task.assignedTo : task.assignedTo?._id;
    return !!id && id === user?._id;
  };

  return (
    <>
      <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="Calendar & Planner"
            description={
              canManage
                ? "Plan the month, schedule work date-wise, and track completion."
                : "Your schedule for this month, and the work assigned to you."
            }
            icon={CalendarDays}
            actions={
              (
                <>
                  <Button variant="outline" onClick={openCreatePlan}>
                    <Plus className="mr-2 h-4 w-4" />
                    Monthly Plan
                  </Button>
                  <Button onClick={() => openCreateTask()}>
                    <Plus className="mr-2 h-4 w-4" />
                    Schedule Item
                  </Button>
                </>
              )
            }
          />

          {/* Month navigation and filters */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon" onClick={() => shiftMonth(-1)} aria-label="Previous month">
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <div className="min-w-[180px] text-center font-semibold">
                {MONTH_NAMES[month - 1]} {year}
              </div>
              <Button variant="outline" size="icon" onClick={() => shiftMonth(1)} aria-label="Next month">
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>

            <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as any)}>
              <SelectTrigger className="w-[160px]" aria-label="Filter by status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All items</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
              </SelectContent>
            </Select>

            <div className="flex items-center gap-2">
              <Checkbox
                id="mineOnly"
                checked={mineOnly}
                onCheckedChange={(v) => setMineOnly(v === true)}
              />
              <Label htmlFor="mineOnly" className="cursor-pointer text-sm">Assigned to me</Label>
            </div>
          </div>

          {/* Progress */}
          {canViewProgress && progress && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Users className="h-4 w-4" />
                  Progress — {MONTH_NAMES[progress.month - 1]} {progress.year}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <div className="mb-1 flex justify-between text-sm">
                    <span>
                      {progress.completed} of {progress.total} complete
                    </span>
                    <span className="font-semibold">{progress.completionRate}%</span>
                  </div>
                  <Progress value={progress.completionRate} />
                </div>

                {progress.byAssignee.length > 0 && (
                  <div className="space-y-3">
                    {progress.byAssignee.map((a) => (
                      <div key={a.userId}>
                        <div className="mb-1 flex justify-between text-sm">
                          <span>{a.name ?? a.email ?? "Unknown"}</span>
                          <span className="text-muted-foreground">
                            {a.completed}/{a.total} · {a.completionRate}%
                          </span>
                        </div>
                        <Progress value={a.completionRate} />
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Availability: busy times only, never what the time is spent on */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <Clock className="h-4 w-4" />
                Availability
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <Label htmlFor="availabilityDate">Day</Label>
                  <Input
                    id="availabilityDate"
                    type="date"
                    value={availabilityDate}
                    onChange={(e) => {
                      setAvailabilityDate(e.target.value);
                      setAvailability(null);
                    }}
                    className="w-[170px]"
                  />
                </div>
                {canViewOthers && users.length > 0 && (
                  <div>
                    <Label htmlFor="availabilityOwner">Whose planner</Label>
                    <Select
                      value={availabilityOwner || "me"}
                      onValueChange={(v) => {
                        setAvailabilityOwner(v === "me" ? "" : v);
                        setAvailability(null);
                      }}
                    >
                      <SelectTrigger id="availabilityOwner" className="w-[220px]"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="me">Mine</SelectItem>
                        {users
                          .filter((u) => u._id !== user?._id)
                          .map((u) => (
                            <SelectItem key={u._id} value={u._id}>
                              {u.name ?? u.email ?? u._id}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                <Button
                  variant="outline"
                  onClick={checkAvailability}
                  disabled={checkingAvailability || !availabilityDate}
                >
                  {checkingAvailability && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Check
                </Button>
              </div>
              {availability && (
                <div className="rounded-lg border p-3 text-sm" aria-live="polite">
                  {availability.unavailableAllDay ? (
                    <p className="font-medium text-destructive">Unavailable all day</p>
                  ) : availability.busy.length === 0 ? (
                    <p className="text-success">Free all day</p>
                  ) : (
                    <div className="space-y-1">
                      <p className="font-medium">Busy</p>
                      <ul className="flex flex-wrap gap-2">
                        {availability.busy
                          .filter((b) => b.startTime || b.endTime)
                          .map((b, i) => (
                            <li key={`${b.startTime}-${b.endTime}-${i}`}>
                              <Badge variant="outline">
                                {b.startTime ?? "start of day"}–{b.endTime ?? "end of day"}
                              </Badge>
                            </li>
                          ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Monthly plans */}
          {plans.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Plans for this month</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {plans.map((plan) => (
                  <div key={plan._id} className="flex items-start justify-between gap-3 rounded-lg border p-3">
                    <div className="min-w-0">
                      <p className="font-semibold">{plan.title}</p>
                      {plan.description && (
                        <p className="mt-1 text-sm text-muted-foreground">{plan.description}</p>
                      )}
                    </div>
                    {(canManage || ownsPlan(plan)) && (
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Edit ${plan.title}`}
                          onClick={() => openEditPlan(plan)}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-destructive hover:text-destructive"
                          aria-label={`Delete ${plan.title}`}
                          onClick={() => setPendingDelete({ kind: "plan", plan })}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {/* Month grid */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <CalendarDays className="h-4 w-4" />
                Schedule
              </CardTitle>
            </CardHeader>
            <CardContent>
              {loading ? (
                <div className="flex justify-center py-10">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <div className="min-w-[720px]">
                    <div className="mb-1 grid grid-cols-7 gap-2">
                      {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                        <div key={d} className="px-1 text-xs font-semibold text-muted-foreground">
                          {d}
                        </div>
                      ))}
                    </div>
                    <div className="grid grid-cols-7 gap-2">
                      {monthGrid.map((date, i) => {
                        if (!date) return <div key={`blank-${i}`} />;
                        const key = toLocalDateInput(date);
                        const dayTasks = tasksByDay.get(key) ?? [];
                        const isToday = key === todayInputValue();
                        return (
                          <div
                            key={key}
                            className={`min-h-[104px] rounded-lg border p-2 ${
                              isToday ? "border-primary bg-primary/5" : ""
                            }`}
                          >
                            <div className="mb-1 flex items-center justify-between">
                              <button
                                type="button"
                                className="text-xs font-semibold hover:underline"
                                onClick={() => setOpenDayKey(key)}
                                aria-label={`Show everything scheduled on ${key}`}
                              >
                                {date.getDate()}
                              </button>
                              {(
                                <button
                                  type="button"
                                  className="text-muted-foreground hover:text-foreground"
                                  aria-label={`Schedule an item on ${key}`}
                                  onClick={() => openCreateTask(key)}
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                            <div className="space-y-1">
                              {dayTasks.slice(0, previewCount(dayTasks.length)).map((task) => (
                                <div
                                  key={task._id}
                                  title={hoverDetail(task)}
                                  className={`group rounded border px-1.5 py-1 text-xs ${
                                    task.status === "completed"
                                      ? "bg-success-subtle text-success line-through"
                                      : "bg-muted/50"
                                  }`}
                                >
                                  <div className="flex items-start gap-1">
                                    {canToggle(task) && (
                                      <Checkbox
                                        className="mt-0.5 h-3 w-3"
                                        checked={task.status === "completed"}
                                        onCheckedChange={() => toggleTask(task)}
                                        aria-label={`Mark "${task.title}" ${
                                          task.status === "completed" ? "pending" : "complete"
                                        }`}
                                      />
                                    )}
                                    <span className="flex-1 break-words">{task.title}</span>
                                    {(canManage || ownsTask(task)) && (
                                      <span className="flex items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                                        <button
                                          type="button"
                                          onClick={() => openEditTask(task)}
                                          aria-label={`Edit "${task.title}"`}
                                        >
                                          <Pencil className="h-3 w-3 text-muted-foreground" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setPendingDelete({ kind: "task", task })}
                                          aria-label={`Remove "${task.title}"`}
                                        >
                                          <Trash2 className="h-3 w-3 text-destructive" />
                                        </button>
                                      </span>
                                    )}
                                  </div>
                                  {(task.startTime || assigneeName(task)) && (
                                    <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
                                      {task.startTime && (
                                        <span>
                                          {task.startTime}
                                          {task.endTime ? `–${task.endTime}` : ""}
                                        </span>
                                      )}
                                      {assigneeName(task) && <span>· {assigneeName(task)}</span>}
                                      {task.blocksAvailability && (
                                        <Badge variant="outline" className="px-1 py-0 text-[9px]">
                                          Busy
                                        </Badge>
                                      )}
                                    </div>
                                  )}
                                </div>
                              ))}
                              {dayTasks.length > previewCount(dayTasks.length) && (
                                <button
                                  type="button"
                                  onClick={() => setOpenDayKey(key)}
                                  className="w-full rounded px-1.5 py-0.5 text-left text-[10px] font-medium text-primary hover:underline"
                                >
                                  +{dayTasks.length - previewCount(dayTasks.length)} more
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </PageShell>

      {/* Monthly plan dialog */}
      <Dialog
        open={planDialogOpen}
        onOpenChange={(open) => {
          setPlanDialogOpen(open);
          if (!open) setEditingPlan(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editingPlan ? "Edit Plan" : "Add Plan"} — {MONTH_NAMES[month - 1]} {year}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmitPlan} className="space-y-4">
            <div>
              <Label htmlFor="planTitle">Title <span className="text-destructive">*</span></Label>
              <Input
                id="planTitle"
                value={planForm.title}
                onChange={(e) => setPlanForm({ ...planForm, title: e.target.value })}
                maxLength={200}
                required
              />
            </div>
            <div>
              <Label htmlFor="planDescription">Description</Label>
              <Textarea
                id="planDescription"
                value={planForm.description}
                onChange={(e) => setPlanForm({ ...planForm, description: e.target.value })}
                rows={3}
                maxLength={2000}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setPlanDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {editingPlan ? "Save Plan" : "Create Plan"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Scheduled item dialog */}
      <Dialog
        open={taskDialogOpen}
        onOpenChange={(open) => {
          setTaskDialogOpen(open);
          if (!open) setEditingTask(null);
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingTask ? "Edit Item" : "Schedule Item"}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmitTask} className="space-y-4">
            <div>
              <Label htmlFor="taskTitle">Title <span className="text-destructive">*</span></Label>
              <Input
                id="taskTitle"
                value={taskForm.title}
                onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })}
                maxLength={200}
                required
              />
            </div>
            <div>
              <Label htmlFor="taskDescription">Description</Label>
              <Textarea
                id="taskDescription"
                value={taskForm.description}
                onChange={(e) => setTaskForm({ ...taskForm, description: e.target.value })}
                rows={2}
                maxLength={2000}
              />
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <Label htmlFor="taskDate">Start date <span className="text-destructive">*</span></Label>
                <Input
                  id="taskDate"
                  type="date"
                  value={taskForm.date}
                  onChange={(e) => setTaskForm({ ...taskForm, date: e.target.value })}
                  aria-invalid={!!taskForm.endDate && taskForm.endDate < taskForm.date}
                  required
                />
              </div>
              <div>
                <Label htmlFor="taskEndDate">End date</Label>
                <Input
                  id="taskEndDate"
                  type="date"
                  value={taskForm.endDate}
                  // A run cannot end before it starts, so the picker will not
                  // offer a day the server would reject.
                  min={taskForm.date}
                  onChange={(e) => setTaskForm({ ...taskForm, endDate: e.target.value })}
                  aria-describedby="taskEndDateError"
                />
                {taskForm.endDate && taskForm.endDate < taskForm.date && (
                  <p id="taskEndDateError" className="mt-1 text-xs text-destructive">
                    Ends before it starts
                  </p>
                )}
              </div>
              <div>
                <Label htmlFor="taskStart">Start</Label>
                <Input
                  id="taskStart"
                  type="time"
                  value={taskForm.startTime}
                  onChange={(e) => setTaskForm({ ...taskForm, startTime: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="taskEnd">End</Label>
                <Input
                  id="taskEnd"
                  type="time"
                  value={taskForm.endTime}
                  onChange={(e) => setTaskForm({ ...taskForm, endTime: e.target.value })}
                />
              </div>
            </div>
            {canManage ? (
              <div>
                <Label htmlFor="taskAssignee">Assign to</Label>
                <Select
                  value={taskForm.assignedTo || "unassigned"}
                  onValueChange={(v) =>
                    setTaskForm({ ...taskForm, assignedTo: v === "unassigned" ? "" : v })
                  }
                >
                  <SelectTrigger id="taskAssignee"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="unassigned">My own schedule</SelectItem>
                    {users.map((u) => (
                      <SelectItem key={u._id} value={u._id}>
                        {u.name ?? u.email ?? u._id}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              /* Without `manage_planner` an item can only land on your own day,
                 which is what the server permits — so there is no picker to
                 offer, just a note saying where it will go. */
              <p className="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
                This item goes on your own schedule.
              </p>
            )}
            {!editingTask && plans.length > 0 && (
              <div>
                <Label htmlFor="taskPlan">Part of plan</Label>
                <Select
                  value={taskForm.plan || "none"}
                  onValueChange={(v) => setTaskForm({ ...taskForm, plan: v === "none" ? "" : v })}
                >
                  <SelectTrigger id="taskPlan"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Not part of a plan</SelectItem>
                    {plans.map((p) => (
                      <SelectItem key={p._id} value={p._id}>{p.title}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="flex items-start gap-2.5 rounded-lg border p-3">
              <Checkbox
                id="blocksAvailability"
                checked={taskForm.blocksAvailability}
                onCheckedChange={(v) => setTaskForm({ ...taskForm, blocksAvailability: v === true })}
                className="mt-0.5"
              />
              <div>
                <Label htmlFor="blocksAvailability" className="cursor-pointer">
                  Marks me unavailable
                </Label>
                <p className="text-xs text-muted-foreground">
                  Shown to team members checking your availability before requesting a meeting. Only the
                  times are shared, never what the item is.
                </p>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setTaskDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {editingTask ? "Save" : "Schedule"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Everything on one day. A cell only previews, so this is how the rest
          of a busy day is reached. */}
      <Dialog open={openDayKey !== null} onOpenChange={(open) => !open && setOpenDayKey(null)}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {openDayKey
                ? formatDate(openDayKey, "weekday")
                : ""}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            {(openDayKey ? tasksByDay.get(openDayKey) ?? [] : []).map((task) => (
              <div key={task._id} className="rounded border p-2">
                <div className="flex items-start gap-2">
                  {canToggle(task) && (
                    <Checkbox
                      className="mt-1"
                      checked={task.status === "completed"}
                      onCheckedChange={() => toggleTask(task)}
                      aria-label={`Mark "${task.title}" ${task.status === "completed" ? "pending" : "complete"}`}
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className={`text-sm font-medium ${task.status === "completed" ? "line-through text-muted-foreground" : ""}`}>
                      {task.title}
                    </p>
                    {task.description && (
                      <p className="mt-0.5 text-xs text-muted-foreground">{task.description}</p>
                    )}
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      {task.startTime && (
                        <span>{task.startTime}{task.endTime ? `–${task.endTime}` : ""}</span>
                      )}
                      {task.endDate && (
                        <span>
                          {storedDayKey(task.date)} → {storedDayKey(task.endDate)}
                        </span>
                      )}
                      {assigneeName(task) && <span>· {assigneeName(task)}</span>}
                      {task.blocksAvailability && (
                        <Badge variant="outline" className="px-1 py-0 text-[10px]">Busy</Badge>
                      )}
                    </div>
                  </div>
                  {(canManage || ownsTask(task)) && (
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7"
                        onClick={() => openEditTask(task)}
                        aria-label={`Edit "${task.title}"`}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-destructive hover:text-destructive"
                        onClick={() => setPendingDelete({ kind: "task", task })}
                        aria-label={`Remove "${task.title}"`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            ))}
            {openDayKey && (tasksByDay.get(openDayKey) ?? []).length === 0 && (
              <p className="py-4 text-center text-sm text-muted-foreground">Nothing scheduled</p>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                const day = openDayKey ?? undefined;
                setOpenDayKey(null);
                openCreateTask(day);
              }}
            >
              <Plus className="mr-2 h-4 w-4" />
              Schedule here
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) setPendingDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingDelete?.kind === "plan" ? "Delete this plan?" : "Remove this item?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDelete?.kind === "plan"
                ? `"${pendingDelete.plan.title}" will be deleted. Its scheduled items are kept.`
                : pendingDelete?.kind === "task"
                  ? `"${pendingDelete.task.title}" will be removed from the planner${
                      pendingDelete.task.assignedTo ? ", including from the assignee's schedule" : ""
                    }.`
                  : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                confirmDelete();
              }}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {pendingDelete?.kind === "plan" ? "Delete plan" : "Remove"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
