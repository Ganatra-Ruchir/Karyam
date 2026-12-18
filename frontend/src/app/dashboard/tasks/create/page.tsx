"use client";

import React, { useState, useEffect, useMemo, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { ArrowLeft, Save, AlertCircle, Plus, X, Sparkles, FileText, Clock, Users } from "lucide-react";
import { toast } from "@/components/ui/use-toast";
import tasksAPI, { CreateTaskData, TaskCategory } from "@/lib/api/tasksAPI";
import { createProjectTask, getAllProjects } from "@/lib/api/projectsAPI";
import usersAPI from "@/lib/api/usersAPI";
import { useTaskSubmissionWindow } from "@/hooks/useTaskSubmissionWindow";
import { formatDate, todayInputValue } from "@/lib/format";

interface AssignableUser {
  _id: string;
  name: string;
  email?: string;
}

interface ProjectOption {
  _id: string;
  name: string;
}

interface ValidationErrors {
  title?: string;
  assignedTo?: string;
  reviewer?: string;
  dueDate?: string;
  estimatedHours?: string;
  project?: string;
}

const TASK_TEMPLATES = [
  { name: "Bug Fix", title: "Fix: ", priority: "high", estimatedHours: "4" },
  { name: "Feature", title: "Feature: ", priority: "medium", estimatedHours: "8" },
  { name: "Documentation", title: "Docs: ", priority: "low", estimatedHours: "2" },
  { name: "Testing", title: "Test: ", priority: "medium", estimatedHours: "3" },
];

const TASK_CATEGORIES: TaskCategory[] = [
  "Coordination", "Documentation", "Execution", "Planning",
  "Monitoring", "Field Work", "Communication", "Procurement",
  "Training", "Research", "Design", "Follow up",
];

function CreateTaskPageInner() {
  const { user, isAuthenticated } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const presetProjectId = searchParams.get("project") || "";

  const [users, setUsers] = useState<AssignableUser[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<ValidationErrors>({});
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");
  const { submissionWindow } = useTaskSubmissionWindow();

  const [taskData, setTaskData] = useState({
    title: "",
    description: "",
    taskType: presetProjectId ? "project" : "general",
    project: presetProjectId,
    assignedTo: "",
    reviewer: "",
    priority: "medium",
    status: "todo",
    category: "",
    dueDate: "",
    assignDate: todayInputValue(),
    estimatedHours: "",
  });

  const minDate = useMemo(() => todayInputValue(), []);

  useEffect(() => {
    if (!isAuthenticated) return;
    fetchInitialData();
  }, [isAuthenticated]);

  const fetchInitialData = async () => {
    setLoading(true);
    try {
      // Load users and projects independently so a 403 on the user list still
      // leaves a usable form rather than an empty one.
      const [usersResult, projectsResult] = await Promise.allSettled([
        usersAPI.getAll(),
        getAllProjects(),
      ]);

      const usersData = usersResult.status === "fulfilled" ? usersResult.value : [];
      const projectsData = projectsResult.status === "fulfilled" ? projectsResult.value : [];

      // Nobody may assign a task to themselves — the assigner is the default
      // reviewer, so a self-assigned task is a self-awarded rating. The server
      // refuses it; leaving yourself in the list would only offer a choice that
      // comes back 403. Personal to-dos belong in the Planner.
      const assignable: AssignableUser[] = (Array.isArray(usersData) ? usersData : [])
        .filter((u) => u._id !== user?._id);

      setUsers(assignable);
      setProjects(Array.isArray(projectsData) ? projectsData : []);

      if (projectsResult.status === "rejected" && usersResult.status === "rejected") {
        toast({ title: "Error", description: "Failed to load form data", variant: "destructive" });
      }
    } finally {
      setLoading(false);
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
    if (name === "project" && taskData.taskType === "project" && !value) {
      return "Please select a project";
    }
    return undefined;
  };

  const handleFieldChange = (name: keyof typeof taskData, value: string) => {
    setTaskData((prev) => ({ ...prev, [name]: value }));
    const error = validateField(name, value);
    setErrors((prev) => ({ ...prev, [name]: error }));
  };

  const applyTemplate = (template: typeof TASK_TEMPLATES[0]) => {
    setTaskData((prev) => ({
      ...prev,
      title: template.title,
      priority: template.priority,
      estimatedHours: template.estimatedHours,
    }));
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
        description: "New tasks cannot be created until next month begins.",
        variant: "destructive",
      });
      return;
    }

    const fieldErrors: ValidationErrors = {
      title: validateField("title", taskData.title),
      assignedTo: validateField("assignedTo", taskData.assignedTo),
      dueDate: validateField("dueDate", taskData.dueDate),
      estimatedHours: validateField("estimatedHours", taskData.estimatedHours),
      project: validateField("project", taskData.project),
    };

    if (Object.values(fieldErrors).some((e) => e)) {
      setErrors(fieldErrors);
      toast({ title: "Validation Error", description: "Please fix the errors before submitting", variant: "destructive" });
      return;
    }

    setSaving(true);
    try {
      const payload: CreateTaskData = {
        title: taskData.title.trim(),
        description: taskData.description.trim(),
        assignedTo: taskData.assignedTo,
        assignedBy: user?._id || "",
        // Blank means "me" — the server defaults an omitted reviewer to the assigner.
        reviewer: taskData.reviewer || undefined,
        priority: taskData.priority as CreateTaskData["priority"],
        status: taskData.status as CreateTaskData["status"],
        taskType: taskData.taskType as CreateTaskData["taskType"],
        category: (taskData.category || undefined) as TaskCategory | undefined,
        dueDate: taskData.dueDate || undefined,
        assignDate: taskData.assignDate || undefined,
        estimatedHours: taskData.estimatedHours ? parseFloat(taskData.estimatedHours) : 0,
        project: taskData.project || undefined,
        tags: tags.length > 0 ? tags : undefined,
      };

      if (taskData.taskType === "project" && taskData.project) {
        await createProjectTask(taskData.project, payload);
      } else {
        await tasksAPI.create(payload);
      }

      toast({ title: "Success", description: `Task "${taskData.title}" created successfully` });
      // There is no `/dashboard/tasks/[id]` route, only `[id]/edit`, so the id-based
      // push 404'd on every assignment. The list refetches on mount, which is what
      // makes the new task visible without a manual reload.
      router.push("/dashboard/tasks");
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
                <p className="text-muted-foreground mb-4">Please log in to create tasks</p>
                <Button onClick={() => router.push("/login")}>Login</Button>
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
            title="Create New Task"
            description="Fill in the details below to create and assign a task"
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
                  Tasks can no longer be created or edited for this month
                  {submissionWindow.reopensAt
                    ? `. Submissions reopen on ${formatDate(submissionWindow.reopensAt)}.`
                    : "."}{" "}
                  Contact an administrator if this needs to be overridden.
                </p>
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-purple-600" />
                  Quick Start Templates
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {TASK_TEMPLATES.map((template) => (
                    <Button
                      key={template.name}
                      type="button"
                      variant="outline"
                      onClick={() => applyTemplate(template)}
                      disabled={saving}
                      className="h-auto py-3 flex flex-col items-start gap-1"
                    >
                      <span className="font-semibold text-sm">{template.name}</span>
                      <span className="text-xs text-muted-foreground">{template.estimatedHours}h • {template.priority}</span>
                    </Button>
                  ))}
                </div>
              </CardContent>
            </Card>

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
                      placeholder="e.g., Implement user authentication"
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
                      placeholder="Describe objectives, requirements, acceptance criteria..."
                      value={taskData.description}
                      onChange={(e) => handleFieldChange("description", e.target.value)}
                      rows={5}
                      disabled={saving}
                    />
                    <p className="text-xs text-muted-foreground mt-1">{taskData.description.length}/500 characters</p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <Label htmlFor="taskType">Task Type *</Label>
                      <Select
                        value={taskData.taskType}
                        onValueChange={(val) => {
                          handleFieldChange("taskType", val);
                          if (val === "general") handleFieldChange("project", "");
                        }}
                        disabled={saving || !!presetProjectId}
                      >
                        <SelectTrigger id="taskType">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="general">General Task</SelectItem>
                          <SelectItem value="project">Project Task</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    {taskData.taskType === "project" && (
                      <div>
                        <Label htmlFor="project">Project *</Label>
                        <Select
                          value={taskData.project}
                          onValueChange={(val) => handleFieldChange("project", val)}
                          disabled={saving || !!presetProjectId}
                        >
                          <SelectTrigger id="project" className={errors.project ? "border-error" : ""}>
                            <SelectValue placeholder="Select project" />
                          </SelectTrigger>
                          <SelectContent>
                            {projects.length === 0 ? (
                              <SelectItem value="none" disabled>No active projects</SelectItem>
                            ) : (
                              projects.map((p) => (
                                <SelectItem key={p._id} value={p._id}>{p.name}</SelectItem>
                              ))
                            )}
                          </SelectContent>
                        </Select>
                        {errors.project && (
                          <p className="text-sm text-error flex items-center gap-1 mt-1">
                            <AlertCircle className="w-3 h-3" />
                            {errors.project}
                          </p>
                        )}
                      </div>
                    )}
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
                      disabled={saving || loading}
                    >
                      <SelectTrigger id="assignedTo" className={errors.assignedTo ? "border-error" : ""}>
                        <SelectValue placeholder={loading ? "Loading users..." : "Select user"} />
                      </SelectTrigger>
                      <SelectContent>
                        {users.length === 0 ? (
                          <div className="px-2 py-3 text-sm text-muted-foreground">
                            {loading ? "Loading..." : "Nobody available to assign to."}
                          </div>
                        ) : (
                          users.map((u) => (
                            <SelectItem key={u._id} value={u._id}>
                              {u.name}{u.email ? ` (${u.email})` : ""}
                            </SelectItem>
                          ))
                        )}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground mt-1">
                      A task always goes to someone else. Use the Planner for your own to-dos.
                    </p>
                    {errors.assignedTo && (
                      <p className="text-sm text-error flex items-center gap-1 mt-1">
                        <AlertCircle className="w-3 h-3" />
                        {errors.assignedTo}
                      </p>
                    )}
                  </div>

                  <div>
                    <Label htmlFor="reviewer">Reviewer</Label>
                    <Select
                      value={taskData.reviewer || "__self"}
                      onValueChange={(val) => handleFieldChange("reviewer", val === "__self" ? "" : val)}
                      disabled={saving || loading}
                    >
                      <SelectTrigger id="reviewer">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__self">Me (default)</SelectItem>
                        {users
                          .filter((u) => u._id !== taskData.assignedTo)
                          .map((u) => (
                            <SelectItem key={u._id} value={u._id}>
                              {u.name}{u.email ? ` (${u.email})` : ""}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground mt-1">
                      Reviews the work when it is submitted. Defaults to you; the person
                      doing the task cannot review it.
                    </p>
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
                    <Label htmlFor="status">Initial Status</Label>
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
                      min={minDate}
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
                      placeholder="e.g., 8"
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
              <Button type="submit" disabled={saving || loading || !submissionWindow.canSubmit}>
                <Save className="h-4 w-4 mr-2" />
                {saving ? "Creating..." : "Create Task"}
              </Button>
            </div>
          </form>
        </div>
      </PageShell>
    </>
  );
}

export default function CreateTaskPage() {
  return (
    <Suspense fallback={<PageShell>Loading…</PageShell>}>
      <CreateTaskPageInner />
    </Suspense>
  );
}
