"use client";

import React, { useState, useEffect, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CalendarIcon, Edit, Trash2, Clock, User, Search, LayoutGrid, List, TrendingUp, CheckCircle2, AlertCircle, Loader2 } from "lucide-react";
import { tasksAPI, Task, UpdateTaskData } from "@/lib/api/tasksAPI";
import { getAllTeamMembers } from "@/lib/api/unified";
import { toast } from "@/components/ui/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import ProjectTaskCreator from "@/components/projects/ProjectTaskCreator";
import TaskDetailModal from "@/components/TaskDetailModal";
import TaskFeedbackModal from "@/components/TaskFeedbackModal";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useLateSubmission } from "@/components/tasks/useLateSubmission";
import { useTaskEvents } from "@/components/tasks/useTaskEvents";
import { describeRequestError } from "@/lib/api/requestError";
import { formatDate } from "@/lib/format";
import { IconButton } from "@/components/ui/icon-button";

interface TaskManagementProps {
  projectId?: string;
  showProjectTasks?: boolean;
}

interface TeamMember {
  _id: string;
  firstName: string;
  lastName: string;
}

const TaskManagement: React.FC<TaskManagementProps> = ({ projectId, showProjectTasks = false }) => {
  const { user } = useAuth();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<string>("all");
  const [priorityFilter, setPriorityFilter] = useState<string>("all");
  const [assigneeFilter, setAssigneeFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [draggedTask, setDraggedTask] = useState<Task | null>(null);
  const [dragOverColumn, setDragOverColumn] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"list" | "kanban">("kanban");
  const [detailTask, setDetailTask] = useState<Task | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  // Approving submitted work needs a rating, so a drop onto Completed opens the review.
  const [reviewTask, setReviewTask] = useState<Task | null>(null);
  const { submit: submitWithLateReason, dialog: lateReasonDialog } = useLateSubmission();

  const [taskForm, setTaskForm] = useState({
    title: "",
    description: "",
    status: "todo" as Task["status"],
    priority: "medium" as Task["priority"],
    assignedTo: "",
    dueDate: undefined as Date | undefined,
    estimatedHours: 0,
    tags: [] as string[]
  });

  useEffect(() => {
    fetchTasks();
    fetchTeamMembers();
  }, [projectId]);

  const fetchTasks = async (options?: { quiet?: boolean }) => {
    try {
      if (!options?.quiet) setLoading(true);
      const data = projectId && showProjectTasks
        ? await tasksAPI.getByProject(projectId)
        : await tasksAPI.getAll();
      setTasks(data);
    } catch (error) {
      toast({
        title: "Could not load tasks",
        description: describeRequestError(error, "Failed to load tasks"),
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  // Task events carry ids only; refetch whatever changed.
  useTaskEvents(() => { fetchTasks({ quiet: true }); });

  const fetchTeamMembers = async () => {
    try {
      const data = await getAllTeamMembers();
      setTeamMembers(data);
    } catch (error) {
      toast({ title: "Could not load team members", description: describeRequestError(error, "The assignee filter is empty."), variant: "destructive" });
    }
  };

  const handleTaskCreated = (newTask: Task) => {
    fetchTasks();
  };

  const handleUpdateTask = async () => {
    if (!selectedTask) return;

    try {
      const taskData: UpdateTaskData = {
        title: taskForm.title,
        description: taskForm.description,
        priority: taskForm.priority,
        assignedTo: taskForm.assignedTo,
        dueDate: taskForm.dueDate?.toISOString(),
        estimatedHours: taskForm.estimatedHours
      };

      await tasksAPI.update(selectedTask._id, taskData as any);
      toast({
        title: "Success",
        description: "Task updated successfully",
      });

      setIsEditDialogOpen(false);
      setSelectedTask(null);
      resetForm();
      fetchTasks();
    } catch (error) {
      toast({
        title: "Could not update the task",
        description: describeRequestError(error, "Failed to update task"),
        variant: "destructive",
      });
    }
  };

  const handleDeleteTask = (taskId: string) => setPendingDeleteId(taskId);

  const confirmDeleteTask = async () => {
    if (!pendingDeleteId) return;
    setDeleting(true);
    try {
      await tasksAPI.delete(pendingDeleteId);
      toast({ title: "Success", description: "Task deleted successfully" });
      setPendingDeleteId(null);
      fetchTasks({ quiet: true });
    } catch (error) {
      toast({
        title: "Could not delete",
        description: describeRequestError(error, "Failed to delete task"),
        variant: "destructive",
      });
    } finally {
      setDeleting(false);
    }
  };

  const handleDragStart = (e: React.DragEvent, task: Task) => {
    setDraggedTask(task);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/html', e.currentTarget.innerHTML);
    if (e.currentTarget instanceof HTMLElement) {
      e.currentTarget.style.opacity = '0.4';
    }
  };

  const handleDragEnd = (e: React.DragEvent) => {
    if (e.currentTarget instanceof HTMLElement) {
      e.currentTarget.style.opacity = '1';
    }
    setDraggedTask(null);
    setDragOverColumn(null);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };

  const handleDragEnter = (status: string) => {
    setDragOverColumn(status);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget === e.target) {
      setDragOverColumn(null);
    }
  };

  const handleDrop = async (e: React.DragEvent, newStatus: Task["status"]) => {
    e.preventDefault();
    setDragOverColumn(null);

    if (!draggedTask || draggedTask.status === newStatus) {
      setDraggedTask(null);
      return;
    }

    try {
      await handleStatusChange(draggedTask._id, newStatus);
      setDraggedTask(null);
    } catch (error) {
      setDraggedTask(null);
    }
  };

  /**
   * Moving work into review (or onto Completed) is the assignee's submission,
   * with the late-reason rule; moving submitted work onto Completed is the
   * reviewer's approval, which needs a rating.
   */
  const handleStatusChange = async (taskId: string, newStatus: Task["status"]) => {
    const task = tasks.find(t => t._id === taskId);
    if (!task || task.status === newStatus) return;
    const previousStatus = task.status;
    const awaitingDecision = previousStatus === "review" || previousStatus === "feedback";
    const isAssignee = task.assignedTo?._id === user?._id;

    if (newStatus === "completed" && awaitingDecision && !isAssignee) {
      setReviewTask(task);
      return;
    }
    const isSubmission = newStatus === "review" || newStatus === "feedback" || newStatus === "completed";
    if (isSubmission && awaitingDecision) {
      toast({ title: "Already in review", description: `"${task.title}" is waiting for a decision.` });
      return;
    }
    const target: Task["status"] = isSubmission ? "review" : newStatus;

    // Optimistic update
    setTasks(prev => prev.map(t => (t._id === taskId ? { ...t, status: target } : t)));
    const rollBack = () => setTasks(prev => prev.map(t => (t._id === taskId ? { ...t, status: previousStatus } : t)));

    try {
      const done = await submitWithLateReason((lateSubmissionReason) =>
        tasksAPI.updateStatus(taskId, target, user?._id, undefined,
          lateSubmissionReason ? { lateSubmissionReason } : undefined));
      if (!done) {
        rollBack();
        return;
      }
      toast({
        title: isSubmission ? "Submitted for review" : "Success",
        description: isSubmission ? `"${task.title}" is with its reviewer.` : "Task status updated",
      });
      fetchTasks({ quiet: true });
    } catch (error) {
      rollBack();
      toast({
        title: "Could not update status",
        description: describeRequestError(error, "Failed to update task status"),
        variant: "destructive",
      });
    }
  };

  /** Working states are picked; review and completion are shown, not chosen. */
  const renderStatusControl = (task: Task, triggerClassName: string) => {
    if (task.status === "review" || task.status === "feedback" || task.status === "completed") {
      return (
        <span className="text-xs text-muted-foreground">
          {task.status === "completed" ? "Completed" : "Waiting for review"}
        </span>
      );
    }
    return (
      <Select value={task.status} onValueChange={(value) => handleStatusChange(task._id, value as Task["status"])}>
        <SelectTrigger className={triggerClassName} aria-label={`Status of ${task.title}`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="todo">To Do</SelectItem>
          <SelectItem value="in-progress">In Progress</SelectItem>
          <SelectItem value="review">Submit for Review</SelectItem>
        </SelectContent>
      </Select>
    );
  };

  const resetForm = () => {
    setTaskForm({
      title: "",
      description: "",
      status: "todo",
      priority: "medium",
      assignedTo: "",
      dueDate: undefined,
      estimatedHours: 0,
      tags: []
    });
  };

  const openEditDialog = (task: Task) => {
    setEditingTask(task);
    setIsEditDialogOpen(true);
  };

  const handleTaskUpdated = (updatedTask: Task) => {
    fetchTasks();
    setIsEditDialogOpen(false);
    setEditingTask(null);
  };

  const getStatusColor = (status: Task["status"]) => {
    switch (status) {
      case 'completed': return 'bg-success-subtle text-success';
      case 'in-progress': return 'bg-info-subtle text-info';
      case 'review': return 'bg-warning-subtle text-warning';
      default: return 'bg-muted text-muted-foreground';
    }
  };

  const getPriorityColor = (priority: Task["priority"]) => {
    switch (priority) {
      case 'critical': return 'bg-error-subtle text-error';
      case 'high': return 'bg-warning-subtle text-warning';
      case 'medium': return 'bg-warning-subtle text-warning';
      case 'low': return 'bg-success-subtle text-success';
      default: return 'bg-muted text-muted-foreground';
    }
  };

  const filteredTasks = useMemo(() => {
    return tasks.filter(task => {
      const matchesStatus = filter === "all" || task.status === filter;
      const matchesPriority = priorityFilter === "all" || task.priority === priorityFilter;
      const matchesAssignee = assigneeFilter === "all" ||
        task.assignedTo?._id === assigneeFilter;
      const matchesSearch = !searchQuery ||
        task.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
        task.description.toLowerCase().includes(searchQuery.toLowerCase());
      return matchesStatus && matchesPriority && matchesAssignee && matchesSearch;
    });
  }, [tasks, filter, priorityFilter, assigneeFilter, searchQuery]);

  const taskStats = useMemo(() => {
    const total = tasks.length;
    const completed = tasks.filter(t => t.status === 'completed').length;
    const inProgress = tasks.filter(t => t.status === 'in-progress').length;
    const todo = tasks.filter(t => t.status === 'todo').length;
    const review = tasks.filter(t => t.status === 'review').length;
    return { total, completed, inProgress, todo, review, completionRate: total ? Math.round((completed / total) * 100) : 0 };
  }, [tasks]);

  const kanbanColumns = useMemo(() => {
    return {
      todo: filteredTasks.filter(t => t.status === 'todo'),
      'in-progress': filteredTasks.filter(t => t.status === 'in-progress'),
      review: filteredTasks.filter(t => t.status === 'review'),
      completed: filteredTasks.filter(t => t.status === 'completed')
    };
  }, [filteredTasks]);

  const TaskCard = ({ task }: { task: Task }) => {
    const checklist = task.checklist || [];
    const completedChecklist = checklist.filter(i => i.completed).length;
    const checklistProgress = checklist.length > 0 ? Math.round((completedChecklist / checklist.length) * 100) : -1;
    const isTimerActive = !!(task.activeTimerSession?.startedAt);

    return (
      <Card
        draggable
        onDragStart={(e) => handleDragStart(e, task)}
        onDragEnd={handleDragEnd}
        className="hover:shadow-lg transition-all duration-200 border-l-4 cursor-grab active:cursor-grabbing"
        style={{
          borderLeftColor: task.priority === 'critical' ? '#ef4444' :
            task.priority === 'high' ? '#f97316' :
              task.priority === 'medium' ? '#eab308' : '#22c55e'
        }}>
        <CardContent className="p-4">
          <div className="space-y-3">
            <div className="flex justify-between items-start gap-2">
              <button
                type="button"
                className="font-semibold text-sm line-clamp-2 text-left hover:text-primary transition-colors"
                onClick={() => setDetailTask(task)}
              >
                {task.title}
              </button>
              <div className="flex gap-1 shrink-0">
                <IconButton label={`Open ${task.title}`} icon={<Edit className="h-4 w-4" />} size="sm" onClick={() => setDetailTask(task)} />
                <IconButton label={`Delete ${task.title}`} icon={<Trash2 className="h-4 w-4 text-error" />} size="sm" onClick={() => handleDeleteTask(task._id)} />
              </div>
            </div>

            {task.description && (
              <p className="text-sm text-muted-foreground line-clamp-2">{task.description}</p>
            )}

            {/* Tags */}
            {task.tags && task.tags.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {task.tags.slice(0, 3).map(tag => (
                  <span key={tag} className="inline-flex items-center gap-0.5 text-xs bg-secondary text-secondary-foreground rounded px-1.5 py-0.5">
                    #{tag}
                  </span>
                ))}
                {task.tags.length > 3 && (
                  <span className="text-xs text-muted-foreground">+{task.tags.length - 3}</span>
                )}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <Badge className={getStatusColor(task.status)}>
                {task.status.replace('-', ' ')}
              </Badge>
              <Badge variant="outline" className={getPriorityColor(task.priority)}>
                {task.priority}
              </Badge>
            </div>

            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              {task.dueDate && (
                <div className="flex items-center gap-1">
                  <CalendarIcon className="h-3 w-3" />
                  {formatDate(task.dueDate, "dayMonth")}
                </div>
              )}
              {task.estimatedHours && (
                <div className="flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  {task.estimatedHours}h
                </div>
              )}
              {/* Checklist progress */}
              {checklistProgress >= 0 && (
                <div className="flex items-center gap-1">
                  <CheckCircle2 className="h-3 w-3" />
                  {completedChecklist}/{checklist.length}
                </div>
              )}
              {/* Timer dot */}
              {isTimerActive && (
                <span className="flex items-center gap-1 text-orange-500">
                  <span className="w-2 h-2 rounded-full bg-orange-500 animate-pulse" />
                  Active
                </span>
              )}
            </div>

            {renderStatusControl(task, "w-full h-8 text-xs")}
          </div>
        </CardContent>
      </Card>
    );
  };

  const KanbanColumn = ({ status, title, tasks }: { status: string; title: string; tasks: Task[] }) => {
    const isOver = dragOverColumn === status;
    const canDrop = draggedTask && draggedTask.status !== status;

    return (
      <div
        className="flex-1 min-w-[280px]"
        onDragOver={handleDragOver}
        onDragEnter={() => handleDragEnter(status)}
        onDragLeave={handleDragLeave}
        onDrop={(e) => handleDrop(e, status as Task["status"])}
      >
        <Card className={`transition-all duration-200 ${isOver && canDrop ? 'ring-2 ring-primary shadow-lg scale-[1.02]' : ''
          }`}>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm font-medium">{title}</CardTitle>
              <Badge variant="secondary">{tasks.length}</Badge>
            </div>
          </CardHeader>
          <CardContent className={`space-y-3 max-h-[600px] overflow-y-auto min-h-[200px] transition-colors ${isOver && canDrop ? 'bg-primary/5' : ''
            }`}>
            {tasks.length === 0 ? (
              <div className={`text-sm text-center py-12 rounded-lg border-2 border-dashed transition-all ${isOver && canDrop ? 'border-primary bg-primary/10 text-primary' : 'border-muted-foreground/20 text-muted-foreground'
                }`}>
                {isOver && canDrop ? (
                  <div className="space-y-2">
                    <div className="text-2xl">📥</div>
                    <p className="font-medium">Drop here</p>
                  </div>
                ) : (
                  'No tasks'
                )}
              </div>
            ) : (
              tasks.map(task => <TaskCard key={task._id} task={task} />)
            )}
          </CardContent>
        </Card>
      </div>
    );
  };

  const TaskDialog = ({ isOpen, onOpenChange, onSubmit, title }: {
    isOpen: boolean;
    onOpenChange: (open: boolean) => void;
    onSubmit: () => void;
    title: string;
  }) => (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 py-4">
          <div className="grid grid-cols-1 sm:grid-cols-4 items-center gap-2 sm:gap-4">
            <Label htmlFor="title" className="sm:text-right">Title</Label>
            <Input
              id="title"
              value={taskForm.title}
              onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })}
              className="sm:col-span-3"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 items-center gap-2 sm:gap-4">
            <Label htmlFor="description" className="sm:text-right">Description</Label>
            <Textarea
              id="description"
              value={taskForm.description}
              onChange={(e) => setTaskForm({ ...taskForm, description: e.target.value })}
              className="sm:col-span-3"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 items-center gap-2 sm:gap-4">
            <Label htmlFor="tm-status" className="sm:text-right">Status</Label>
            <Select value={taskForm.status} onValueChange={(value) => setTaskForm({ ...taskForm, status: value as Task["status"] })}>
              <SelectTrigger id="tm-status" className="sm:col-span-3">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="todo">To Do</SelectItem>
                <SelectItem value="in-progress">In Progress</SelectItem>
                <SelectItem value="review">Review</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 items-center gap-2 sm:gap-4">
            <Label htmlFor="tm-priority" className="sm:text-right">Priority</Label>
            <Select value={taskForm.priority} onValueChange={(value) => setTaskForm({ ...taskForm, priority: value as Task["priority"] })}>
              <SelectTrigger id="tm-priority" className="sm:col-span-3">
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

          <div className="grid grid-cols-1 sm:grid-cols-4 items-center gap-2 sm:gap-4">
            <Label htmlFor="tm-assignee" className="sm:text-right">Assigned To</Label>
            <Select value={taskForm.assignedTo} onValueChange={(value) => setTaskForm({ ...taskForm, assignedTo: value })}>
              <SelectTrigger id="tm-assignee" className="sm:col-span-3">
                <SelectValue placeholder="Select team member" />
              </SelectTrigger>
              <SelectContent>
                {teamMembers.map((teamMember) => (
                  <SelectItem key={teamMember._id} value={teamMember._id}>
                    {teamMember.firstName} {teamMember.lastName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 items-center gap-2 sm:gap-4">
            <Label htmlFor="tm-dueDate" className="sm:text-right">Due Date</Label>
            <Popover>
              <PopoverTrigger asChild>
                <Button id="tm-dueDate" variant="outline" className="sm:col-span-3 justify-start text-left font-normal">
                  <CalendarIcon className="mr-2 h-4 w-4" />
                  {taskForm.dueDate ? formatDate(taskForm.dueDate, "long") : "Pick a date"}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0">
                <Calendar
                  mode="single"
                  selected={taskForm.dueDate}
                  onSelect={(date) => setTaskForm({ ...taskForm, dueDate: date })}
                  initialFocus
                />
              </PopoverContent>
            </Popover>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 items-center gap-2 sm:gap-4">
            <Label htmlFor="estimatedHours" className="sm:text-right">Estimated Hours</Label>
            <Input
              id="estimatedHours"
              type="number"
              value={taskForm.estimatedHours}
              onChange={(e) => setTaskForm({ ...taskForm, estimatedHours: parseInt(e.target.value) || 0 })}
              className="sm:col-span-3"
            />
          </div>
        </div>

        <div className="flex justify-end space-x-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={onSubmit}>Save Task</Button>
        </div>
      </DialogContent>
    </Dialog>
  );

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center p-12 space-y-4">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
        <p className="text-muted-foreground">Loading tasks...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Stats Cards */}
      <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-muted-foreground">Total Tasks</p>
                <p className="text-2xl font-bold">{taskStats.total}</p>
              </div>
              <LayoutGrid className="h-8 w-8 text-blue-600" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-muted-foreground">To Do</p>
                <p className="text-2xl font-bold">{taskStats.todo}</p>
              </div>
              <AlertCircle className="h-8 w-8 text-muted-foreground" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-muted-foreground">In Progress</p>
                <p className="text-2xl font-bold">{taskStats.inProgress}</p>
              </div>
              <TrendingUp className="h-8 w-8 text-blue-600" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-muted-foreground">Completed</p>
                <p className="text-2xl font-bold">{taskStats.completed}</p>
              </div>
              <CheckCircle2 className="h-8 w-8 text-green-600" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-muted-foreground">Completion</p>
                <p className="text-2xl font-bold">{taskStats.completionRate}%</p>
              </div>
              <div className="w-12 h-12 rounded-full border-4 border-green-600 flex items-center justify-center">
                <span className="text-xs font-bold">{taskStats.completionRate}%</span>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-3xl font-bold">Task Management</h2>
          <p className="text-muted-foreground">Manage and track project tasks efficiently</p>
        </div>
        {projectId && (
          <ProjectTaskCreator
            projectId={projectId}
            projectName="Project"
            onTaskCreated={handleTaskCreated}
          />
        )}
      </div>

      {/* Filters and Search */}
      <Card>
        <CardContent className="p-4">
          <div className="flex flex-col lg:flex-row gap-4">
            <div className="flex-1 relative">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search tasks by title or description..."
                aria-label="Search tasks"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-10"
              />
            </div>

            <Select value={filter} onValueChange={setFilter}>
              <SelectTrigger className="w-full lg:w-48" aria-label="Filter by status">
                <SelectValue placeholder="Filter by status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                <SelectItem value="todo">To Do</SelectItem>
                <SelectItem value="in-progress">In Progress</SelectItem>
                <SelectItem value="review">Review</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
              </SelectContent>
            </Select>

            <Select value={priorityFilter} onValueChange={setPriorityFilter}>
              <SelectTrigger className="w-full lg:w-40" aria-label="Filter by priority">
                <SelectValue placeholder="Filter by priority" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Priority</SelectItem>
                <SelectItem value="low">Low</SelectItem>
                <SelectItem value="medium">Medium</SelectItem>
                <SelectItem value="high">High</SelectItem>
                <SelectItem value="critical">Critical</SelectItem>
              </SelectContent>
            </Select>

            {/* Assignee filter */}
            <Select value={assigneeFilter} onValueChange={setAssigneeFilter}>
              <SelectTrigger className="w-full lg:w-48" aria-label="Filter by assignee">
                <SelectValue placeholder="Filter by team member" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All team members</SelectItem>
                {teamMembers.map((emp) => (
                  <SelectItem key={emp._id} value={emp._id}>
                    {emp.firstName} {emp.lastName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <div className="flex gap-2">
              <Button
                variant={viewMode === "list" ? "default" : "outline"}
                size="icon"
                aria-label="List view"
                aria-pressed={viewMode === "list"}
                onClick={() => setViewMode("list")}
              >
                <List className="h-4 w-4" />
              </Button>
              <Button
                variant={viewMode === "kanban" ? "default" : "outline"}
                size="icon"
                aria-label="Board view"
                aria-pressed={viewMode === "kanban"}
                onClick={() => setViewMode("kanban")}
              >
                <LayoutGrid className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Tasks Display */}
      {viewMode === "list" ? (
        <Card>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Task</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Priority</TableHead>
                  <TableHead>Assignee</TableHead>
                  <TableHead>Due Date</TableHead>
                  <TableHead>Est. Hours</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredTasks.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="h-32 text-center text-muted-foreground">
                      <AlertCircle className="h-8 w-8 mx-auto mb-2 opacity-50" />
                      <p>No tasks found</p>
                      <p className="text-xs">Try adjusting your filters</p>
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredTasks.map(task => (
                    <TableRow key={task._id} className="cursor-pointer hover:bg-muted/50" onClick={() => setDetailTask(task)}>
                      <TableCell>
                        <div className="font-medium text-sm">{task.title}</div>
                        {task.tags && task.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {task.tags.slice(0, 2).map((tag: string) => (
                              <span key={tag} className="text-[10px] bg-secondary text-secondary-foreground rounded px-1.5 py-0.5">#{tag}</span>
                            ))}
                            {task.tags.length > 2 && <span className="text-[10px] text-muted-foreground">+{task.tags.length - 2}</span>}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        <span className="text-xs text-muted-foreground">{task.category || '-'}</span>
                      </TableCell>
                      <TableCell>
                        <Badge className={`font-normal ${getStatusColor(task.status)}`}>{task.status.replace('-', ' ')}</Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={`font-normal ${getPriorityColor(task.priority)}`}>{task.priority}</Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col">
                          <div className="flex items-center gap-1.5 text-foreground font-medium">
                            <User className="h-3.5 w-3.5" />
                            <span className="text-xs">
                              {typeof task.assignedTo === 'object' && task.assignedTo !== null && 'firstName' in task.assignedTo 
                                ? `${(task.assignedTo as any).firstName} ${(task.assignedTo as any).lastName}` 
                                : 'Assigned'}
                            </span>
                          </div>
                          {typeof task.assignedTo === 'object' && task.assignedTo !== null && (task.assignedTo as any).userId && (
                            <div className="text-[10px] text-muted-foreground ml-5">
                              User ID: {(task.assignedTo as any).userId}
                            </div>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        {task.dueDate ? (
                          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <CalendarIcon className="h-3.5 w-3.5" />
                            {formatDate(task.dueDate, "dayMonth")}
                          </div>
                        ) : <span className="text-muted-foreground text-xs">-</span>}
                      </TableCell>
                      <TableCell>
                        <span className="text-xs text-muted-foreground">{task.estimatedHours ? `${task.estimatedHours}h` : '-'}</span>
                      </TableCell>
                      <TableCell>
                         <div className="flex justify-end items-center gap-2" onClick={(e) => e.stopPropagation()}>
                           {renderStatusControl(task, "w-[120px] h-8 text-xs")}
                           <IconButton label={`Delete ${task.title}`} icon={<Trash2 className="h-4 w-4" />} className="h-8 w-8 text-error hover:text-error hover:bg-error-subtle" onClick={(e) => { e.stopPropagation(); handleDeleteTask(task._id); }} />
                         </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </Card>
      ) : (
        <div className="flex gap-4 overflow-x-auto pb-4">
          <KanbanColumn status="todo" title="To Do" tasks={kanbanColumns.todo} />
          <KanbanColumn status="in-progress" title="In Progress" tasks={kanbanColumns['in-progress']} />
          <KanbanColumn status="review" title="Review" tasks={kanbanColumns.review} />
          <KanbanColumn status="completed" title="Completed" tasks={kanbanColumns.completed} />
        </div>
      )}

      {isEditDialogOpen && editingTask && (
        <ProjectTaskCreator
          projectId={projectId || ''}
          projectName="Project"
          onTaskCreated={handleTaskUpdated}
          editMode={true}
          taskToEdit={editingTask}
          isOpen={isEditDialogOpen}
          onClose={() => {
            setIsEditDialogOpen(false);
            setEditingTask(null);
          }}
        />
      )}

      <AlertDialog open={!!pendingDeleteId} onOpenChange={(open) => { if (!open && !deleting) setPendingDeleteId(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this task?</AlertDialogTitle>
            <AlertDialogDescription>
              This cannot be undone. Comments, attachments and feedback on the task go with it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => { event.preventDefault(); confirmDeleteTask(); }}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {lateReasonDialog}

      <TaskFeedbackModal
        taskId={reviewTask?._id || ""}
        taskTitle={reviewTask?.title || ""}
        open={!!reviewTask}
        onClose={() => setReviewTask(null)}
        onSuccess={() => { setReviewTask(null); fetchTasks({ quiet: true }); }}
      />

      {/* Rich task detail modal */}
      <TaskDetailModal
        task={detailTask}
        open={!!detailTask}
        onClose={() => setDetailTask(null)}
        onUpdate={() => { fetchTasks(); }}
        onDelete={(taskId) => {
          setTasks(prev => prev.filter(t => t._id !== taskId));
          setDetailTask(null);
        }}
      />
    </div>
  );
};

export default TaskManagement;
