"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import { useRouter, useParams } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import SkeletonLoader from "@/components/shared/SkeletonLoader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { ArrowLeft, Save, AlertCircle, Plus, X, FileText, Clock, Users } from "lucide-react";
import { toast } from "@/components/ui/use-toast";
import tasksAPI, { UpdateTaskData, TaskCategory } from "@/lib/api/tasksAPI";
import usersAPI from "@/lib/api/usersAPI";
import { useTaskSubmissionWindow } from "@/hooks/useTaskSubmissionWindow";
import { formatDate, toDateInputValue, todayInputValue } from "@/lib/format";

interface AssignableUser {
  _id: string;
  name: string;
  email?: string;
}

interface ValidationErrors {
  title?: string;
  assignedTo?: string;
  dueDate?: string;
  estimatedHours?: string;
}

const TASK_CATEGORIES: TaskCategory[] = [
  "Coordination", "Documentation", "Execution", "Planning",
  "Monitoring", "Field Work", "Communication", "Procurement",
  "Training", "Research", "Design", "Follow up",
];

export default function EditTaskPage() {
  const { isAuthenticated } = useAuth();
  const router = useRouter();
  const params = useParams();
  const taskId = params?.id as string;

  const [users, setUsers] = useState<AssignableUser[]>([]);
  const [loadingTask, setLoadingTask] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [errors, setErrors] = useState<ValidationErrors>({});
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");
  const { submissionWindow } = useTaskSubmissionWindow();

  const [taskData, setTaskData] = useState({
    title: "",
    description: "",
    taskType: "general" as "general" | "project",
    projectName: "",
    assignedTo: "",
    priority: "medium",
    status: "todo",
    category: "",
    dueDate: "",
    assignDate: "",
    estimatedHours: "",
  });
  // The status the task had when loaded; only working states are editable here.
  const [loadedStatus, setLoadedStatus] = useState("todo");
  // The form as loaded, in payload shape, to diff against on save.
  const loadedSnapshot = useRef<UpdateTaskData | null>(null);

  const minDate = useMemo(() => todayInputValue(), []);

  useEffect(() => {
    if (!isAuthenticated || !taskId) return;
    fetchData();
  }, [isAuthenticated, taskId]);

  const fetchData = async () => {
    setLoadingTask(true);
    try {
      const [task, usersData] = await Promise.all([
        tasksAPI.getById(taskId),
        usersAPI.getAll(),
      ]);

      if (!task) {
        setNotFound(true);
        return;
      }

      setUsers(Array.isArray(usersData) ? usersData : []);

      const assignedId = typeof task.assignedTo === "string" ? task.assignedTo : task.assignedTo?._id;
      setLoadedStatus(task.status || "todo");
      setTaskData({
        title: task.title || "",
        description: task.description || "",
        taskType: task.taskType || "general",
        projectName: task.project?.name || "",
        assignedTo: assignedId || "",
        priority: task.priority || "medium",
        status: task.status || "todo",
        category: task.category || "",
        dueDate: task.dueDate ? toDateInputValue(task.dueDate) : "",
        assignDate: task.assignDate ? toDateInputValue(task.assignDate) : "",
        estimatedHours: task.estimatedHours?.toString() || "",
      });
      setTags(Array.isArray(task.tags) ? task.tags : []);
      loadedSnapshot.current = {
        title: (task.title || "").trim(),
        description: (task.description || "").trim(),
        assignedTo: assignedId || "",
        priority: task.priority || "medium",
        status: (task.status === "todo" || task.status === "in-progress" ? task.status : undefined) as UpdateTaskData["status"],
        category: (task.category || undefined) as TaskCategory | undefined,
        dueDate: task.dueDate ? toDateInputValue(task.dueDate) : undefined,
        assignDate: task.assignDate ? toDateInputValue(task.assignDate) : undefined,
        estimatedHours: task.estimatedHours ? parseFloat(String(task.estimatedHours)) : 0,
        tags: Array.isArray(task.tags) && task.tags.length > 0 ? task.tags : undefined,
      };
    } catch (error: any) {
      if (error?.response?.status === 404) {
        setNotFound(true);
      } else {
        toast({ title: "Error", description: "Failed to load task", variant: "destructive" });
      }
    } finally {
      setLoadingTask(false);
    }
  };

  const validateField = (name: string, value: string): string | undefined => {
    if (name === "title") {
      if (!value.trim()) return "Title is required";
      if (value.length < 3) return "Title must be at least 3 characters";
      if (value.length > 100) return "Title must be less than 100 characters";
    }
    if (name === "assignedTo" && !value) return "Please assign the task to a user";
    if (name === "dueDate" && value && new Date(value) < new Date(minDate)) {
      return "Due date cannot be in the past";
    }
    if (name === "estimatedHours" && value) {
      const hrs = parseFloat(value);
      if (hrs < 0 || hrs > 1000) return "Hours must be between 0 and 1000";
    }
    return undefined;
  };

  const handleFieldChange = (name: keyof typeof taskData, value: string) => {
    setTaskData((prev) => ({ ...prev, [name]: value }));
    const error = validateField(name, value);
    setErrors((prev) => ({ ...prev, [name]: error }));
  };

  const addTag = () => {
    const trimmed = tagInput.trim();
    if (trimmed && !tags.includes(trimmed) && tags.length < 5) {
      setTags([...tags, trimmed]);
      setTagInput("");
    }
  };

  const removeTag = (tag: string) => setTags(tags.filter((t) => t !== tag));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!submissionWindow.canSubmit) {
      toast({
        title: "Submission window closed",
        description: "Tasks cannot be edited until next month begins.",
        variant: "destructive",
      });
      return;
    }

    const fieldErrors: ValidationErrors = {
      title: validateField("title", taskData.title),
      assignedTo: validateField("assignedTo", taskData.assignedTo),
      dueDate: validateField("dueDate", taskData.dueDate),
      estimatedHours: validateField("estimatedHours", taskData.estimatedHours),
    };

    if (Object.values(fieldErrors).some((e) => e)) {
      setErrors(fieldErrors);
      toast({ title: "Validation Error", description: "Please fix the errors before submitting", variant: "destructive" });
      return;
    }

    setSaving(true);
    try {
      const full: UpdateTaskData = {
        title: taskData.title.trim(),
        description: taskData.description.trim(),
        assignedTo: taskData.assignedTo,
        priority: taskData.priority as UpdateTaskData["priority"],
        // Only working states move here; submission and approval happen on the task.
        status: (loadedStatus === "todo" || loadedStatus === "in-progress" ? taskData.status : undefined) as UpdateTaskData["status"],
        category: (taskData.category || undefined) as TaskCategory | undefined,
        dueDate: taskData.dueDate || undefined,
        assignDate: taskData.assignDate || undefined,
        estimatedHours: taskData.estimatedHours ? parseFloat(taskData.estimatedHours) : 0,
        tags: tags.length > 0 ? tags : undefined,
      };
      // Send only what changed. The form re-formats dates and numbers, and an
      // assignee may not touch scheduling fields at all, so echoing unchanged
      // values back could be refused as an edit that was never made.
      const before = loadedSnapshot.current;
      const payload: UpdateTaskData = {};
      (Object.keys(full) as Array<keyof UpdateTaskData>).forEach((key) => {
        const now = full[key];
        const was = before ? (before as Record<string, unknown>)[key] : undefined;
        if (before && JSON.stringify(now ?? null) === JSON.stringify(was ?? null)) return;
        (payload as Record<string, unknown>)[key] = now;
      });
      if (Object.keys(payload).length === 0) {
        toast({ title: "No changes", description: "Nothing was changed." });
        router.push(`/dashboard/tasks`);
        return;
      }

      await tasksAPI.update(taskId, payload);
      toast({ title: "Success", description: "Task updated successfully" });
      router.push(`/dashboard/tasks`);
    } catch (error: any) {
      const message = error?.response?.data?.message || error?.response?.data?.error || error?.message || "Unknown error";
      toast({ title: "Error", description: message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <>
        <PageShell>
          <div className="flex h-[60vh] items-center justify-center">
            <Card>
              <CardContent className="pt-6 text-center">
                <h2 className="text-xl font-semibold mb-2">Access Required</h2>
                <p className="text-muted-foreground mb-4">Please log in to edit tasks</p>
                <Button onClick={() => router.push("/login")}>Login</Button>
              </CardContent>
            </Card>
          </div>
        </PageShell>
      </>
    );
  }

  if (loadingTask) {
    return (
      <>
        <PageShell>
          <div className="space-y-6">
            <PageHeader title="Edit Task" description="Update task details" icon={FileText} />
            <SkeletonLoader type="card" count={2} />
          </div>
        </PageShell>
      </>
    );
  }

  if (notFound) {
    return (
      <>
        <PageShell>
          <div className="flex h-[60vh] items-center justify-center">
            <Card>
              <CardContent className="pt-6 text-center">
                <h2 className="text-xl font-semibold mb-2">Task not found</h2>
                <p className="text-muted-foreground mb-4">The task you’re trying to edit doesn’t exist or has been removed.</p>
                <Button onClick={() => router.push("/dashboard/tasks")}>Back to Tasks</Button>
              </CardContent>
            </Card>
          </div>
        </PageShell>
      </>
    );
  }

  return (
    <>
      <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="Edit Task"
            description={
              taskData.taskType === "project" && taskData.projectName
                ? `Project: ${taskData.projectName}`
                : "Update task details"
            }
            icon={FileText}
            breadcrumb={
              <Button variant="outline" size="sm" onClick={() => router.push("/dashboard/tasks")}>
                <ArrowLeft className="h-4 w-4 mr-2" />
                Back to Tasks
              </Button>
            }
          />

          {!submissionWindow.canSubmit && (
            <div
              className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/40"
              role="status"
            >
              <AlertCircle className="mt-0.5 h-5 w-5 flex-shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="text-sm">
                <p className="font-semibold text-amber-900 dark:text-amber-200">
                  Monthly submission window closed
                </p>
                <p className="mt-1 text-amber-800 dark:text-amber-300">
                  Submitted tasks can no longer be edited for this month
                  {submissionWindow.reopensAt
                    ? `. Editing reopens on ${formatDate(submissionWindow.reopensAt)}.`
                    : "."}{" "}
                  Contact an administrator if this needs to be overridden.
                </p>
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <FileText className="w-5 h-5 text-blue-600" />
                    Task Details
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <Label htmlFor="title">Task Title *</Label>
                    <Input
                      id="title"
                      value={taskData.title}
                      onChange={(e) => handleFieldChange("title", e.target.value)}
                      disabled={saving}
                      className={errors.title ? "border-error" : ""}
                    />
                    {errors.title && (
                      <p className="text-sm text-error flex items-center gap-1 mt-1">
                        <AlertCircle className="w-3 h-3" />
                        {errors.title}
                      </p>
                    )}
                  </div>

                  <div>
                    <Label htmlFor="description">Description</Label>
                    <Textarea
                      id="description"
                      value={taskData.description}
                      onChange={(e) => handleFieldChange("description", e.target.value)}
                      rows={5}
                      disabled={saving}
                    />
                  </div>

                  <div>
                    <Label htmlFor="category">Category</Label>
                    <Select
                      value={taskData.category}
                      onValueChange={(val) => handleFieldChange("category", val)}
                      disabled={saving}
                    >
                      <SelectTrigger id="category">
                        <SelectValue placeholder="Select a category (optional)" />
                      </SelectTrigger>
                      <SelectContent>
                        {TASK_CATEGORIES.map((cat) => (
                          <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Users className="w-5 h-5 text-green-600" />
                    Assignment & Priority
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <Label htmlFor="assignedTo">Assign To *</Label>
                    <Select
                      value={taskData.assignedTo}
                      onValueChange={(val) => handleFieldChange("assignedTo", val)}
                      disabled={saving}
                    >
                      <SelectTrigger id="assignedTo" className={errors.assignedTo ? "border-error" : ""}>
                        <SelectValue placeholder="Select user" />
                      </SelectTrigger>
                      <SelectContent>
                        {users.map((u) => (
                          <SelectItem key={u._id} value={u._id}>
                            {u.name}{u.email ? ` (${u.email})` : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {errors.assignedTo && (
                      <p className="text-sm text-error flex items-center gap-1 mt-1">
                        <AlertCircle className="w-3 h-3" />
                        {errors.assignedTo}
                      </p>
                    )}
                  </div>

                  <div>
                    <Label htmlFor="priority">Priority</Label>
                    <Select
                      value={taskData.priority}
                      onValueChange={(val) => handleFieldChange("priority", val)}
                      disabled={saving}
                    >
                      <SelectTrigger id="priority">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="low">Low</SelectItem>
                        <SelectItem value="medium">Medium</SelectItem>
                        <SelectItem value="high">High</SelectItem>
                        <SelectItem value="critical">Critical</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <Label htmlFor="status">Status</Label>
                    {/* Editing moves work between the working states only;
                        submission and approval happen on the task itself. */}
                    {loadedStatus === "todo" || loadedStatus === "in-progress" ? (
                      <Select
                        value={taskData.status}
                        onValueChange={(val) => handleFieldChange("status", val)}
                        disabled={saving}
                      >
                        <SelectTrigger id="status">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="todo">To Do</SelectItem>
                          <SelectItem value="in-progress">In Progress</SelectItem>
                        </SelectContent>
                      </Select>
                    ) : (
                      <p className="pt-2 text-sm text-muted-foreground capitalize">{loadedStatus.replace("-", " ")}</p>
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Clock className="w-5 h-5 text-orange-600" />
                  Timeline & Effort
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <Label htmlFor="assignDate">Assign Date</Label>
                    <Input
                      id="assignDate"
                      type="date"
                      value={taskData.assignDate}
                      onChange={(e) => handleFieldChange("assignDate", e.target.value)}
                      disabled={saving}
                    />
                  </div>

                  <div>
                    <Label htmlFor="dueDate">Due Date</Label>
                    <Input
                      id="dueDate"
                      type="date"
                      value={taskData.dueDate}
                      onChange={(e) => handleFieldChange("dueDate", e.target.value)}
                      disabled={saving}
                      className={errors.dueDate ? "border-error" : ""}
                    />
                    {errors.dueDate && (
                      <p className="text-sm text-error flex items-center gap-1 mt-1">
                        <AlertCircle className="w-3 h-3" />
                        {errors.dueDate}
                      </p>
                    )}
                  </div>

                  <div>
                    <Label htmlFor="estimatedHours">Estimated Hours</Label>
                    <Input
                      id="estimatedHours"
                      type="number"
                      min="0"
                      max="1000"
                      step="0.5"
                      value={taskData.estimatedHours}
                      onChange={(e) => handleFieldChange("estimatedHours", e.target.value)}
                      disabled={saving}
                      className={errors.estimatedHours ? "border-error" : ""}
                    />
                    {errors.estimatedHours && (
                      <p className="text-sm text-error flex items-center gap-1 mt-1">
                        <AlertCircle className="w-3 h-3" />
                        {errors.estimatedHours}
                      </p>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Tags <span className="text-sm font-normal text-muted-foreground">(Optional, max 5)</span></CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex gap-2">
                  <Input
                    placeholder="e.g., frontend, urgent, bug"
                    aria-label="Add a tag"
                    value={tagInput}
                    onChange={(e) => setTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addTag();
                      }
                    }}
                    disabled={saving || tags.length >= 5}
                  />
                  <Button type="button" variant="outline" onClick={addTag} disabled={!tagInput.trim() || tags.length >= 5 || saving} aria-label="Add tag">
                    <Plus className="w-4 h-4" aria-hidden="true" />
                  </Button>
                </div>
                {tags.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {tags.map((tag) => (
                      <Badge key={tag} variant="secondary" className="gap-1 py-1 px-3">
                        {tag}
                        <button type="button" aria-label={`Remove tag ${tag}`} className="rounded-sm hover:text-error" onClick={() => removeTag(tag)} disabled={saving}>
                          <X className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </Badge>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <div className="flex justify-end gap-4">
              <Button type="button" variant="outline" onClick={() => router.push("/dashboard/tasks")} disabled={saving}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !submissionWindow.canSubmit}>
                <Save className="h-4 w-4 mr-2" />
                {saving ? "Saving..." : "Save Changes"}
              </Button>
            </div>
          </form>
        </div>
      </PageShell>
    </>
  );
}
