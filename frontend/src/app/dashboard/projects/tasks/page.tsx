//path: frontend/src/app/dashboard/projects/tasks/page.tsx
"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { DragDropContext, Droppable, Draggable, DropResult } from 'react-beautiful-dnd';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/empty-state';
import { Plus, Search, Calendar, User, MessageSquare, Clock, Edit, Trash2, CheckCircle, AlertCircle, LayoutGrid, List, Download, Filter, X, Copy, FolderKanban, Keyboard, CheckSquare, GripVertical, Inbox } from 'lucide-react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { toast } from '@/components/ui/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { getAllProjects } from '@/lib/api/projectsAPI';
import { tasksAPI, type Task, type CreateTaskData, type UpdateTaskData } from '@/lib/api/tasksAPI';
import usersAPI from '@/lib/api/usersAPI';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import { useSocketEvent } from '@/lib/socket';
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts';
import TaskDetailModal from '@/components/TaskDetailModal';
import TaskFeedbackModal from '@/components/TaskFeedbackModal';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useLateSubmission } from '@/components/tasks/useLateSubmission';
import { useTaskEvents } from '@/components/tasks/useTaskEvents';
import { describeRequestError } from '@/lib/api/requestError';
import { downloadCsv, toCsv } from '@/lib/csvExport';
import { formatDate, toDateInputValue, todayInputValue } from '@/lib/format';
import { IconButton } from '@/components/ui/icon-button';

interface Project {
  _id: string;
  name: string;
  description: string;
  status: 'planning' | 'active' | 'on-hold' | 'completed' | 'cancelled';
  priority: 'low' | 'medium' | 'high' | 'critical';
  startDate: string;
  endDate: string;
  budget: number;
  progress: number;
  manager: { _id: string; firstName: string; lastName: string };
  team: { _id: string; firstName: string; lastName: string }[];
  createdAt: string;
  updatedAt: string;
}



type GroupBy = 'none' | 'project' | 'assignee' | 'dueDate';
type ViewMode = 'kanban' | 'list' | 'calendar';

export default function TaskManagementPage() {
  const { user } = useAuth();
  const { hasPermission } = usePermissions();

  const isRoot = user?.role === 'root';
  const canCreateTask = isRoot || hasPermission('create_task') || hasPermission('assign_tasks');
  const canUpdateAnyTask = isRoot || hasPermission('update_any_task');
  const canDeleteAnyTask = isRoot || hasPermission('delete_any_task');

  const [tasks, setTasks] = useState<Task[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [users, setUsers] = useState<{ _id: string; name: string; email: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [assigneeFilter, setAssigneeFilter] = useState('all');
  const [projectFilter, setProjectFilter] = useState('all');
  const [viewMode, setViewMode] = useState<ViewMode>('kanban');
  const [groupBy, setGroupBy] = useState<GroupBy>('none');
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [detailTask, setDetailTask] = useState<Task | null>(null);
  const [selectedTasks, setSelectedTasks] = useState<Set<string>>(new Set());
  const [showFilters, setShowFilters] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [projectSearchTerm, setProjectSearchTerm] = useState('');
  const [assigneeSearchTerm, setAssigneeSearchTerm] = useState('');
  const [userSearchTerm, setUserSearchTerm] = useState('');
  // Deleting asks first; one task or the bulk selection.
  const [pendingDelete, setPendingDelete] = useState<string[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const [bulkUpdating, setBulkUpdating] = useState(false);
  // Approving submitted work needs a rating, so a drop onto Completed opens the review.
  const [reviewTask, setReviewTask] = useState<Task | null>(null);
  // The edit form as opened, so a save sends only what changed.
  const editSnapshot = useRef<Record<string, string> | null>(null);
  const { submit: submitWithLateReason, dialog: lateReasonDialog } = useLateSubmission();
  const [newTask, setNewTask] = useState({
    title: '',
    description: '',
    project: '',
    assignedTo: '',
    priority: 'medium',
    category: '',
    dueDate: '',
    estimatedHours: ''
  });

  // Keyboard shortcuts
  useKeyboardShortcuts([
    { key: 'n', ctrl: true, callback: () => canCreateTask && setIsCreateDialogOpen(true) },
    { key: 'k', ctrl: true, callback: () => setViewMode('kanban') },
    { key: 'l', ctrl: true, callback: () => setViewMode('list') },
    { key: '/', ctrl: true, callback: () => document.getElementById('search-input')?.focus() },
    { key: '?', shift: true, callback: () => setShowShortcuts(true) },
  ]);

  useEffect(() => {
    fetchData();
  }, []);

  const refreshProjects = useCallback(async () => {
    try {
      setProjects(await getAllProjects());
    } catch {
      // The next full refresh retries; the task board is still usable.
    }
  }, []);

  const refreshTasks = useCallback(async () => {
    try {
      setTasks(await tasksAPI.getAll());
    } catch (error) {
      toast({ title: 'Could not refresh tasks', description: describeRequestError(error, 'Failed to load tasks'), variant: 'destructive' });
    }
  }, []);

  // Task and project events carry ids only; refetch through the REST routes.
  useTaskEvents(() => { refreshTasks(); });
  useSocketEvent('project:created', () => { refreshProjects(); }, [refreshProjects], true);
  useSocketEvent('project:updated', () => { refreshProjects(); }, [refreshProjects], true);
  useSocketEvent('project:deleted', () => { refreshProjects(); }, [refreshProjects], true);

  const fetchData = async () => {
    try {
      const [tasksData, projectsData, usersData] = await Promise.all([
        tasksAPI.getAll(),
        getAllProjects(),
        usersAPI.getAll()
      ]);

      setTasks(tasksData);
      setProjects(projectsData);
      setUsers(Array.isArray(usersData) ? usersData : []);
    } catch (error) {
      setTasks([]);
      setProjects([]);
      setUsers([]);
      toast({ title: 'Could not load tasks', description: describeRequestError(error, 'Failed to load tasks'), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!newTask.project || !newTask.assignedTo || !newTask.title) {
      toast({
        title: "Error",
        description: "Please fill in all required fields",
        variant: "destructive",
      });
      return;
    }

    setCreating(true);
    try {
      const taskData: CreateTaskData = {
        title: newTask.title,
        description: newTask.description,
        project: newTask.project,
        assignedTo: newTask.assignedTo,
        assignedBy: user?._id || '',
        // Required by POST /tasks (validateRequiredFields). Omitting it made
        // every create from this page fail with 400 "Missing required fields".
        taskType: newTask.project ? 'project' : 'general',
        priority: newTask.priority as 'low' | 'medium' | 'high' | 'critical',
        dueDate: newTask.dueDate,
        // The day the work is for. Without it the server has to infer one, and
        // this screen sends no assign date of its own.
        assignDate: newTask.dueDate || undefined,
        estimatedHours: newTask.estimatedHours ? parseFloat(newTask.estimatedHours) : 0
      };

      await tasksAPI.create(taskData);
      refreshTasks();

      setIsCreateDialogOpen(false);
      resetForm();

      toast({
        title: "Success",
        description: "Task created successfully",
      });
    } catch (error) {
      toast({
        title: "Could not create the task",
        description: describeRequestError(error, "Failed to create task"),
        variant: "destructive",
      });
    } finally {
      setCreating(false);
    }
  };

  const handleEditTask = (task: Task) => {
    setEditingTask(task);
    setNewTask({
      title: task.title,
      description: task.description,
      project: typeof task.project === 'object' ? (task.project?._id ?? '') : (task.project ?? ''),
      assignedTo: typeof task.assignedTo === 'object' ? task.assignedTo._id : task.assignedTo,
      priority: task.priority,
      category: task.category || '',
      dueDate: task.dueDate ? toDateInputValue(task.dueDate) : '',
      estimatedHours: task.estimatedHours?.toString() || ''
    });
    editSnapshot.current = {
      title: task.title,
      description: task.description,
      assignedTo: typeof task.assignedTo === 'object' ? task.assignedTo._id : task.assignedTo,
      priority: task.priority,
      category: task.category || '',
      dueDate: task.dueDate ? toDateInputValue(task.dueDate) : '',
      estimatedHours: task.estimatedHours?.toString() || '',
    };
    setIsEditDialogOpen(true);
  };

  const handleUpdateTask = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!editingTask || !newTask.title) {
      toast({
        title: "Error",
        description: "Please fill in required fields",
        variant: "destructive",
      });
      return;
    }

    setCreating(true);
    try {
      // Only what changed: an assignee may not move scheduling fields, and the
      // form re-formats dates, so echoing every field back could be refused.
      const before = editSnapshot.current ?? {};
      const changed = (key: keyof typeof newTask) => (newTask[key] ?? '') !== (before[key] ?? '');
      const updateData: UpdateTaskData = {};
      if (changed('title')) updateData.title = newTask.title;
      if (changed('description')) updateData.description = newTask.description;
      if (changed('assignedTo')) updateData.assignedTo = newTask.assignedTo;
      if (changed('priority')) updateData.priority = newTask.priority as 'low' | 'medium' | 'high' | 'critical';
      if (changed('category')) updateData.category = (newTask.category || undefined) as UpdateTaskData['category'];
      if (changed('dueDate')) updateData.dueDate = newTask.dueDate;
      if (changed('estimatedHours')) updateData.estimatedHours = newTask.estimatedHours ? parseFloat(newTask.estimatedHours) : 0;

      if (Object.keys(updateData).length > 0) {
        await tasksAPI.update(editingTask._id, updateData);
        refreshTasks();
      }

      setIsEditDialogOpen(false);
      setEditingTask(null);
      resetForm();

      toast({
        title: "Success",
        description: "Task updated successfully",
      });
    } catch (error) {
      toast({
        title: "Could not update the task",
        description: describeRequestError(error, "Failed to update task"),
        variant: "destructive",
      });
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteTask = (taskId: string) => setPendingDelete([taskId]);

  const confirmDelete = async () => {
    if (!pendingDelete?.length) return;
    setDeleting(true);
    const ids = pendingDelete;
    const results = await Promise.allSettled(ids.map(id => tasksAPI.delete(id)));
    const failed = results.filter(r => r.status === 'rejected') as PromiseRejectedResult[];
    const deleted = ids.length - failed.length;
    if (deleted > 0) {
      toast({ title: 'Deleted', description: deleted === 1 ? 'Task deleted' : `${deleted} tasks deleted` });
    }
    if (failed.length > 0) {
      toast({
        title: failed.length === ids.length ? 'Could not delete' : `${failed.length} could not be deleted`,
        description: describeRequestError(failed[0].reason, 'Failed to delete'),
        variant: 'destructive',
      });
    }
    setSelectedTasks(new Set());
    setPendingDelete(null);
    setDeleting(false);
    refreshTasks();
  };

  const resetForm = () => {
    setNewTask({
      title: '',
      description: '',
      project: '',
      assignedTo: '',
      priority: 'medium',
      category: '',
      dueDate: '',
      estimatedHours: ''
    });
    // Clear search terms
    setProjectSearchTerm('');
    setUserSearchTerm('');
    setAssigneeSearchTerm('');
  };

  /**
   * Moving work into review (or onto Completed) is the assignee's submission,
   * with the late-reason rule; moving submitted work onto Completed is the
   * reviewer's approval, which needs a rating.
   */
  const updateTaskStatus = async (taskId: string, newStatus: string) => {
    const task = tasks.find(t => t._id === taskId);
    if (!task || !newStatus || task.status === newStatus) return;
    const awaitingDecision = task.status === 'review' || task.status === 'feedback';
    const isAssignee = (typeof task.assignedTo === 'object' ? task.assignedTo?._id : task.assignedTo) === user?._id;

    if (newStatus === 'completed' && awaitingDecision && !isAssignee) {
      setReviewTask(task);
      return;
    }
    const isSubmission = newStatus === 'review' || newStatus === 'feedback' || newStatus === 'completed';
    if (isSubmission && awaitingDecision) {
      toast({ title: 'Already in review', description: `"${task.title}" is waiting for a decision.` });
      return;
    }
    const target = isSubmission ? 'review' : newStatus;

    try {
      const done = await submitWithLateReason((lateSubmissionReason) =>
        tasksAPI.updateStatus(taskId, target, user?._id, undefined,
          lateSubmissionReason ? { lateSubmissionReason } : undefined));
      if (!done) return;
      toast({
        title: isSubmission ? 'Submitted for review' : 'Task updated',
        description: isSubmission ? `"${task.title}" is with its reviewer.` : 'Task status updated successfully',
      });
      refreshTasks();
    } catch (error) {
      toast({
        title: 'Could not update status',
        description: describeRequestError(error, 'Failed to update task status'),
        variant: 'destructive',
      });
    }
  };

  // Filtered lists for searchable dropdowns
  const filteredProjects = useMemo(() => {
    if (!projectSearchTerm) return projects;
    return projects.filter(p => 
      p.name.toLowerCase().includes(projectSearchTerm.toLowerCase())
    );
  }, [projects, projectSearchTerm]);

  const filteredUsers = useMemo(() => {
    if (!assigneeSearchTerm) return users;
    return users.filter(u => 
      u.name.toLowerCase().includes(assigneeSearchTerm.toLowerCase()) ||
      u.email?.toLowerCase().includes(assigneeSearchTerm.toLowerCase())
    );
  }, [users, assigneeSearchTerm]);

  const filteredUsersForCreate = useMemo(() => {
    if (!userSearchTerm) return users;
    return users.filter(u => 
      u.name.toLowerCase().includes(userSearchTerm.toLowerCase()) ||
      u.email?.toLowerCase().includes(userSearchTerm.toLowerCase())
    );
  }, [users, userSearchTerm]);

  const filteredTasks = useMemo(() => {
    return tasks.filter(task => {
      const matchesSearch = task.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
        task.description.toLowerCase().includes(searchTerm.toLowerCase());
      const matchesStatus = statusFilter === 'all' || task.status === statusFilter;
      const matchesPriority = priorityFilter === 'all' || task.priority === priorityFilter;
      const matchesAssignee = assigneeFilter === 'all' ||
        (typeof task.assignedTo === 'object' && task.assignedTo?._id === assigneeFilter);
      const matchesProject = projectFilter === 'all' ||
        (typeof task.project === 'object' && task.project?._id === projectFilter);

      return matchesSearch && matchesStatus && matchesPriority && matchesAssignee && matchesProject;
    });
  }, [tasks, searchTerm, statusFilter, priorityFilter, assigneeFilter, projectFilter]);

  // Bulk actions
  const handleSelectAll = useCallback(() => {
    if (selectedTasks.size === filteredTasks.length) {
      setSelectedTasks(new Set());
    } else {
      setSelectedTasks(new Set(filteredTasks.map(t => t._id)));
    }
  }, [filteredTasks, selectedTasks]);

  const handleSelectTask = useCallback((taskId: string) => {
    const newSelected = new Set(selectedTasks);
    if (newSelected.has(taskId)) {
      newSelected.delete(taskId);
    } else {
      newSelected.add(taskId);
    }
    setSelectedTasks(newSelected);
  }, [selectedTasks]);

  const handleBulkDelete = () => {
    if (selectedTasks.size > 0) setPendingDelete(Array.from(selectedTasks));
  };

  /**
   * Bulk moves between the working states. A bulk submission is refused for
   * any task the server says is late — each of those needs its own reason.
   */
  const handleBulkStatusChange = async (newStatus: string) => {
    const ids = Array.from(selectedTasks);
    setBulkUpdating(true);
    const results = await Promise.allSettled(ids.map(id => tasksAPI.updateStatus(id, newStatus, user?._id)));
    setBulkUpdating(false);
    const failed = results.filter(r => r.status === 'rejected') as PromiseRejectedResult[];
    const updated = ids.length - failed.length;
    if (updated > 0) toast({ title: 'Updated', description: `${updated} task${updated === 1 ? '' : 's'} updated` });
    if (failed.length > 0) {
      toast({
        title: `${failed.length} task${failed.length === 1 ? '' : 's'} not updated`,
        description: describeRequestError(failed[0].reason, 'Some tasks could not be moved; submit late work one task at a time'),
        variant: 'destructive',
      });
    }
    setSelectedTasks(new Set());
    refreshTasks();
  };

  const handleDuplicateTask = async (task: Task) => {
    if (duplicatingId) return;
    setDuplicatingId(task._id);
    try {
      const taskData: CreateTaskData = {
        title: `${task.title} (Copy)`,
        description: task.description,
        project: typeof task.project === 'object' ? task.project._id : task.project,
        assignedTo: typeof task.assignedTo === 'object' ? task.assignedTo._id : task.assignedTo,
        assignedBy: user?._id || '',
        // Same required field as the create path above.
        taskType: task.taskType || (task.project ? 'project' : 'general'),
        priority: task.priority,
        dueDate: task.dueDate,
        assignDate: task.assignDate || task.dueDate || undefined,
        estimatedHours: task.estimatedHours || 0
      };
      await tasksAPI.create(taskData);
      toast({ title: "Success", description: "Task duplicated" });
      fetchData();
    } catch (error) {
      toast({ title: "Could not duplicate the task", description: describeRequestError(error, "Failed to duplicate task"), variant: "destructive" });
    } finally {
      setDuplicatingId(null);
    }
  };

  const handleExportTasks = () => {
    downloadCsv(toCsv(filteredTasks, [
      ['Title', t => t.title],
      ['Status', t => t.status],
      ['Priority', t => t.priority],
      ['Assignee', t => (typeof t.assignedTo === 'object' ? `${t.assignedTo?.firstName} ${t.assignedTo?.lastName}` : '')],
      ['Project', t => (typeof t.project === 'object' ? t.project?.name : '')],
      ['Due Date', t => (t.dueDate ? formatDate(t.dueDate) : '')],
      ['Estimated Hours', t => t.estimatedHours?.toString() || '0'],
    ]), `tasks-${todayInputValue()}`);
  };

  // Drag and drop handler
  const handleDragEnd = async (result: DropResult) => {
    if (!result.destination) return;

    const taskId = result.draggableId;
    const newStatus = result.destination.droppableId;

    if (result.source.droppableId === newStatus) return;

    // updateTaskStatus reports its own failures.
    await updateTaskStatus(taskId, newStatus);
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'todo': return 'bg-muted text-foreground';
      case 'in-progress': return 'bg-info-subtle text-info';
      case 'review': return 'bg-warning-subtle text-warning';
      case 'completed': return 'bg-success-subtle text-success';
      default: return 'bg-muted text-foreground';
    }
  };

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case 'critical': return 'bg-error-subtle text-error';
      case 'high': return 'bg-warning-subtle text-warning';
      case 'medium': return 'bg-warning-subtle text-warning';
      case 'low': return 'bg-success-subtle text-success';
      default: return 'bg-muted text-foreground';
    }
  };

  // Helper function to get assignee display name
  const getAssigneeName = (assignedTo: any): string => {
    if (!assignedTo) return 'Unassigned';
    if (typeof assignedTo === 'string') return 'Unassigned';
    
    // Check for name property first
    if (assignedTo.name) return assignedTo.name;
    
    // Check for firstName/lastName
    if (assignedTo.firstName || assignedTo.lastName) {
      return `${assignedTo.firstName || ''} ${assignedTo.lastName || ''}`.trim() || 'User';
    }
    
    // Check for email as fallback
    if (assignedTo.email) return assignedTo.email;
    
    return 'User';
  };

  const activeFiltersCount = [statusFilter, priorityFilter, assigneeFilter, projectFilter].filter(f => f !== 'all').length;

  const tasksByStatus = useMemo(() => ({
    todo: filteredTasks.filter(t => t.status === 'todo'),
    'in-progress': filteredTasks.filter(t => t.status === 'in-progress'),
    review: filteredTasks.filter(t => t.status === 'review'),
    completed: filteredTasks.filter(t => t.status === 'completed')
  }), [filteredTasks]);

  // Loading skeleton
  if (loading) {
    return (
      <>
        <PageShell>
          <div className="space-y-6">
            <div className="flex justify-between items-center">
              <div>
                <Skeleton className="h-8 w-64 mb-2" />
                <Skeleton className="h-4 w-48" />
              </div>
              <Skeleton className="h-10 w-32" />
            </div>
            <div className="flex gap-4">
              <Skeleton className="h-10 flex-1 max-w-sm" />
              <Skeleton className="h-10 w-40" />
              <Skeleton className="h-10 w-40" />
              <Skeleton className="h-10 w-40" />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {[1, 2, 3, 4].map(i => (
                <Card key={i}>
                  <CardHeader>
                    <Skeleton className="h-6 w-24" />
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {[1, 2, 3].map(j => (
                      <Skeleton key={j} className="h-32 w-full" />
                    ))}
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        </PageShell>
      </>
    );
  }

  return (<>
    <PageShell>
      <div className="space-y-6">
        {/* Header */}
        <PageHeader
          title="Task Management"
          description="Organize, track, and complete your tasks efficiently"
          icon={FolderKanban}
          actions={
            <>
              <Badge variant="outline" className="gap-1.5">
                <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse" aria-hidden="true" />
                {filteredTasks.length} Active
              </Badge>
              <Badge variant="secondary" className="gap-1.5">
                <CheckCircle className="w-3.5 h-3.5" aria-hidden="true" />
                {tasksByStatus.completed.length} Completed
              </Badge>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowShortcuts(true)}
                className="gap-2"
              >
                <Keyboard className="w-4 h-4" />
                <span className="hidden sm:inline">Shortcuts</span>
              </Button>
              {canCreateTask && (
                <Dialog open={isCreateDialogOpen} onOpenChange={setIsCreateDialogOpen}>
                  <DialogTrigger asChild>
                    <Button className="gap-2 shadow-sm hover:shadow-md transition-all">
                      <Plus className="w-4 h-4" />
                      <span className="hidden sm:inline font-semibold">New Task</span>
                    </Button>
                  </DialogTrigger>
                  <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
                    <DialogHeader>
                      <DialogTitle className="text-2xl font-bold">Create New Task</DialogTitle>
                    </DialogHeader>
                    <form onSubmit={handleCreateTask} className="space-y-5">
                      <div className="space-y-2">
                        <Label htmlFor="title" className="text-sm font-semibold">Task Title *</Label>
                        <Input
                          id="title"
                          value={newTask.title}
                          onChange={(e) => setNewTask(prev => ({ ...prev, title: e.target.value }))}
                          placeholder="Enter a clear, descriptive title..."
                          className="h-11"
                          required
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="description" className="text-sm font-semibold">Description</Label>
                        <Textarea
                          id="description"
                          value={newTask.description}
                          onChange={(e) => setNewTask(prev => ({ ...prev, description: e.target.value }))}
                          placeholder="Add details, requirements, or notes..."
                          rows={4}
                          className="resize-none"
                        />
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label htmlFor="create-project" className="text-sm font-semibold">Project *</Label>
                          <Select onValueChange={(value) => setNewTask(prev => ({ ...prev, project: value }))} value={newTask.project}>
                            <SelectTrigger id="create-project" className="h-11">
                              <SelectValue placeholder="Select project" />
                            </SelectTrigger>
                            <SelectContent className="z-[100] max-h-[300px]">
                              <div className="sticky top-0 bg-card p-2 border-b z-10">
                                <div className="relative">
                                  <Search className="w-4 h-4 absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
                                  <Input
                                    placeholder="Search projects..."
                                    aria-label="Search projects"
                                    value={projectSearchTerm}
                                    onChange={(e) => setProjectSearchTerm(e.target.value)}
                                    className="pl-8 h-9"
                                    onClick={(e) => e.stopPropagation()}
                                  />
                                </div>
                              </div>
                              {filteredProjects.length > 0 ? (
                                filteredProjects.map((project) => (
                                  <SelectItem key={project._id} value={project._id}>
                                    {project.name}
                                  </SelectItem>
                                ))
                              ) : (
                                <div className="px-2 py-6 text-center text-sm text-muted-foreground">
                                  No projects found
                                </div>
                              )}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="create-assignee" className="text-sm font-semibold">Assign To *</Label>
                          <Select onValueChange={(value) => setNewTask(prev => ({ ...prev, assignedTo: value }))} value={newTask.assignedTo}>
                            <SelectTrigger id="create-assignee" className="h-11">
                              <SelectValue placeholder="Select team member" />
                            </SelectTrigger>
                            <SelectContent className="z-[100] max-h-[300px]">
                              <div className="sticky top-0 bg-card p-2 border-b z-10">
                                <div className="relative">
                                  <Search className="w-4 h-4 absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
                                  <Input
                                    placeholder="Search users..."
                                    aria-label="Search users"
                                    value={userSearchTerm}
                                    onChange={(e) => setUserSearchTerm(e.target.value)}
                                    className="pl-8 h-9"
                                    onClick={(e) => e.stopPropagation()}
                                  />
                                </div>
                              </div>
                              {filteredUsersForCreate.length > 0 ? (
                                filteredUsersForCreate.map((u) => (
                                  <SelectItem key={u._id} value={u._id}>
                                    <div className="flex items-center gap-2">
                                      <div className="w-6 h-6 rounded-full bg-gradient-to-br from-blue-400 to-blue-600 flex items-center justify-center text-white text-xs font-bold">
                                        {u.name.charAt(0).toUpperCase()}
                                      </div>
                                      {u.name}
                                    </div>
                                  </SelectItem>
                                ))
                              ) : (
                                <div className="px-2 py-6 text-center text-sm text-muted-foreground">
                                  No users found
                                </div>
                              )}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div className="space-y-2">
                          <Label htmlFor="create-priority" className="text-sm font-semibold">Priority</Label>
                          <Select onValueChange={(value) => setNewTask(prev => ({ ...prev, priority: value }))} value={newTask.priority}>
                            <SelectTrigger id="create-priority" className="h-11">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="low">🟢 Low</SelectItem>
                              <SelectItem value="medium">🟡 Medium</SelectItem>
                              <SelectItem value="high">🟠 High</SelectItem>
                              <SelectItem value="critical">🔴 Critical</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="estimatedHours" className="text-sm font-semibold">Est. Hours</Label>
                          <Input
                            id="estimatedHours"
                            type="number"
                            value={newTask.estimatedHours}
                            onChange={(e) => setNewTask(prev => ({ ...prev, estimatedHours: e.target.value }))}
                            placeholder="0"
                            className="h-11"
                            min="0"
                            step="0.5"
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="dueDate" className="text-sm font-semibold">Due Date</Label>
                          <Input
                            id="dueDate"
                            type="date"
                            value={newTask.dueDate}
                            onChange={(e) => setNewTask(prev => ({ ...prev, dueDate: e.target.value }))}
                            className="h-11"
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-3 pt-4 border-t">
                        <Button type="button" variant="outline" onClick={() => setIsCreateDialogOpen(false)} disabled={creating} className="min-w-[100px]">
                          Cancel
                        </Button>
                        <Button type="submit" disabled={creating} className="min-w-[100px] bg-blue-600 hover:bg-blue-700">
                          {creating ? (
                            <><Clock className="w-4 h-4 animate-spin mr-2" />Creating...</>
                          ) : (
                            <><Plus className="w-4 h-4 mr-2" />Create Task</>
                          )}
                        </Button>
                      </div>
                    </form>
                  </DialogContent>
                </Dialog>
              )}
            </>
          }
        />

        {/* Enhanced Filters and Search Bar */}
        <div className="space-y-4">
          <div className="flex flex-col lg:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-5 h-5 absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="search-input"
                placeholder="Search tasks by title or description... (Ctrl+/)"
                aria-label="Search tasks"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="pl-12 h-12 text-base border-2 focus:border-blue-500 rounded-xl shadow-sm"
              />
            </div>
            <div className="flex gap-2">
              <Button
                variant={showFilters ? 'default' : 'outline'}
                size="lg"
                onClick={() => setShowFilters(!showFilters)}
                className="gap-2 min-w-[120px] rounded-xl"
              >
                <Filter className="w-4 h-4" />
                Filters
                {activeFiltersCount > 0 && (
                  <Badge variant="secondary" className="ml-1 h-5 min-w-[20px] px-1.5 rounded-full bg-blue-600 text-white">
                    {activeFiltersCount}
                  </Badge>
                )}
              </Button>
              <Button variant="outline" size="lg" onClick={handleExportTasks} className="gap-2 rounded-xl">
                <Download className="w-4 h-4" />
                <span className="hidden sm:inline">Export</span>
              </Button>
            </div>
          </div>

          {/* Enhanced Filter Panel */}
          {showFilters && (
            <Card className="border-2 shadow-lg rounded-xl overflow-visible animate-in slide-in-from-top-2 duration-300">
              <div className="bg-muted/50 px-6 py-4 border-b">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Filter className="w-5 h-5 text-muted-foreground" />
                    <h3 className="font-bold text-lg text-foreground">Filter Tasks</h3>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setStatusFilter('all');
                      setPriorityFilter('all');
                      setAssigneeFilter('all');
                      setProjectFilter('all');
                    }}
                    className="text-primary hover:text-primary hover:bg-accent"
                  >
                    <X className="w-4 h-4 mr-1" />
                    Clear All
                  </Button>
                </div>
              </div>
              <div className="p-6">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="filter-status" className="text-sm font-semibold text-muted-foreground flex items-center gap-2">
                      <CheckSquare className="w-4 h-4" />
                      Status
                    </Label>
                    <Select value={statusFilter} onValueChange={setStatusFilter}>
                      <SelectTrigger id="filter-status" className="h-11 border-2 hover:border-blue-300 transition-colors">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="z-[100]">
                        <SelectItem value="all">All Status</SelectItem>
                        <SelectItem value="todo">🗒 To Do</SelectItem>
                        <SelectItem value="in-progress">🔄 In Progress</SelectItem>
                        <SelectItem value="review">👀 Review</SelectItem>
                        <SelectItem value="completed">✅ Completed</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="filter-priority" className="text-sm font-semibold text-muted-foreground flex items-center gap-2">
                      <AlertCircle className="w-4 h-4" />
                      Priority
                    </Label>
                    <Select value={priorityFilter} onValueChange={setPriorityFilter}>
                      <SelectTrigger id="filter-priority" className="h-11 border-2 hover:border-blue-300 transition-colors">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="z-[100]">
                        <SelectItem value="all">All Priority</SelectItem>
                        <SelectItem value="critical">🔴 Critical</SelectItem>
                        <SelectItem value="high">🟠 High</SelectItem>
                        <SelectItem value="medium">🟡 Medium</SelectItem>
                        <SelectItem value="low">🟢 Low</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="filter-assignee" className="text-sm font-semibold text-muted-foreground flex items-center gap-2">
                      <User className="w-4 h-4" />
                      Assignee
                    </Label>
                    <Select value={assigneeFilter} onValueChange={setAssigneeFilter}>
                      <SelectTrigger id="filter-assignee" className="h-11 border-2 hover:border-blue-300 transition-colors">
                        <SelectValue placeholder="All Assignees" />
                      </SelectTrigger>
                      <SelectContent className="z-[100] max-h-[300px]">
                        <div className="sticky top-0 bg-card p-2 border-b z-10">
                          <div className="relative">
                            <Search className="w-4 h-4 absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
                            <Input
                              placeholder="Search assignees..."
                              aria-label="Search assignees"
                              value={assigneeSearchTerm}
                              onChange={(e) => setAssigneeSearchTerm(e.target.value)}
                              className="pl-8 h-9"
                              onClick={(e) => e.stopPropagation()}
                            />
                          </div>
                        </div>
                        <SelectItem value="all">All Assignees</SelectItem>
                        {filteredUsers.length > 0 ? (
                          filteredUsers.map((u) => (
                            <SelectItem key={u._id} value={u._id}>
                              <div className="flex items-center gap-2">
                                <div className="w-6 h-6 rounded-full bg-gradient-to-br from-blue-400 to-blue-600 flex items-center justify-center text-white text-xs font-bold">
                                  {u.name.charAt(0).toUpperCase()}
                                </div>
                                {u.name}
                              </div>
                            </SelectItem>
                          ))
                        ) : (
                          <div className="px-2 py-6 text-center text-sm text-muted-foreground">
                            No assignees found
                          </div>
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="filter-project" className="text-sm font-semibold text-muted-foreground flex items-center gap-2">
                      <FolderKanban className="w-4 h-4" />
                      Project
                    </Label>
                    <Select value={projectFilter} onValueChange={setProjectFilter}>
                      <SelectTrigger id="filter-project" className="h-11 border-2 hover:border-blue-300 transition-colors">
                        <SelectValue placeholder="All Projects" />
                      </SelectTrigger>
                      <SelectContent className="z-[100] max-h-[300px]">
                        <div className="sticky top-0 bg-card p-2 border-b z-10">
                          <div className="relative">
                            <Search className="w-4 h-4 absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
                            <Input
                              placeholder="Search projects..."
                                    aria-label="Search projects"
                              value={projectSearchTerm}
                              onChange={(e) => setProjectSearchTerm(e.target.value)}
                              className="pl-8 h-9"
                              onClick={(e) => e.stopPropagation()}
                            />
                          </div>
                        </div>
                        <SelectItem value="all">All Projects</SelectItem>
                        {filteredProjects.length > 0 ? (
                          filteredProjects.map((p) => (
                            <SelectItem key={p._id} value={p._id}>
                              {p.name}
                            </SelectItem>
                          ))
                        ) : (
                          <div className="px-2 py-6 text-center text-sm text-muted-foreground">
                            No projects found
                          </div>
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                {activeFiltersCount > 0 && (
                  <div className="flex flex-wrap gap-2 mt-6 pt-6 border-t">
                    {statusFilter !== 'all' && (
                      <Badge variant="secondary" className="gap-2 px-3 py-1.5 text-sm bg-info-subtle text-info transition-colors">
                        Status: <span className="font-semibold">{statusFilter}</span>
                        <button type="button" aria-label="Clear status filter" className="rounded-sm hover:opacity-70" onClick={() => setStatusFilter('all')}><X className="w-3.5 h-3.5" aria-hidden="true" /></button>
                      </Badge>
                    )}
                    {priorityFilter !== 'all' && (
                      <Badge variant="secondary" className="gap-2 px-3 py-1.5 text-sm bg-warning-subtle text-warning transition-colors">
                        Priority: <span className="font-semibold">{priorityFilter}</span>
                        <button type="button" aria-label="Clear priority filter" className="rounded-sm hover:opacity-70" onClick={() => setPriorityFilter('all')}><X className="w-3.5 h-3.5" aria-hidden="true" /></button>
                      </Badge>
                    )}
                    {assigneeFilter !== 'all' && (
                      <Badge variant="secondary" className="gap-2 px-3 py-1.5 text-sm bg-primary/10 text-primary transition-colors">
                        Assignee: <span className="font-semibold">{users.find(u => u._id === assigneeFilter)?.name}</span>
                        <button type="button" aria-label="Clear assignee filter" className="rounded-sm hover:opacity-70" onClick={() => setAssigneeFilter('all')}><X className="w-3.5 h-3.5" aria-hidden="true" /></button>
                      </Badge>
                    )}
                    {projectFilter !== 'all' && (
                      <Badge variant="secondary" className="gap-2 px-3 py-1.5 text-sm bg-success-subtle text-success transition-colors">
                        Project: <span className="font-semibold">{projects.find(p => p._id === projectFilter)?.name}</span>
                        <button type="button" aria-label="Clear project filter" className="rounded-sm hover:opacity-70" onClick={() => setProjectFilter('all')}><X className="w-3.5 h-3.5" aria-hidden="true" /></button>
                      </Badge>
                    )}
                  </div>
                )}
              </div>
            </Card>
          )}

          {/* Enhanced View Mode and Bulk Actions Bar */}
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-card rounded-xl p-4 shadow-sm border-2">
            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex items-center gap-2 px-3 py-1.5 bg-muted rounded-lg">
                <span className="text-sm font-semibold text-foreground">
                  {filteredTasks.length}
                </span>
                <span className="text-sm text-muted-foreground">
                  {filteredTasks.length === 1 ? 'task' : 'tasks'}
                </span>
              </div>
              {selectedTasks.size > 0 && (
                <>
                  <div className="h-6 w-px bg-border" />
                  <Badge variant="default" className="px-3 py-1.5 bg-blue-600 text-white font-semibold">
                    {selectedTasks.size} selected
                  </Badge>
                  <Button 
                    variant="outline" 
                    size="sm" 
                    onClick={handleBulkDelete}
                    disabled={deleting}
                    className="gap-2 border-error text-error hover:bg-error-subtle hover:border-error"
                  >
                    <Trash2 className="w-4 h-4" />
                    Delete
                  </Button>
                  <Select onValueChange={handleBulkStatusChange} disabled={bulkUpdating}>
                    <SelectTrigger className="h-9 w-[160px] border-2" aria-label="Change status of selected tasks">
                      <SelectValue placeholder="Change status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="todo">🗒 To Do</SelectItem>
                      <SelectItem value="in-progress">🔄 In Progress</SelectItem>
                      <SelectItem value="review">👀 Submit for Review</SelectItem>
                    </SelectContent>
                  </Select>
                </>
              )}
            </div>
            <div className="flex gap-2">
              <Button
                variant={viewMode === 'list' ? 'default' : 'outline'}
                size="sm"
                onClick={() => setViewMode('list')}
                className="gap-2 min-w-[100px] rounded-lg transition-all"
              >
                <List className="w-4 h-4" />
                <span>List</span>
              </Button>
              <Button
                variant={viewMode === 'kanban' ? 'default' : 'outline'}
                size="sm"
                onClick={() => setViewMode('kanban')}
                className="gap-2 min-w-[100px] rounded-lg transition-all"
              >
                <LayoutGrid className="w-4 h-4" />
                <span>Kanban</span>
              </Button>
            </div>
          </div>
        </div>

        {/* List View */}
        {viewMode === 'list' && (
          <Card>
            {filteredTasks.length === 0 ? (
              <EmptyState
                icon={Inbox}
                title="No tasks found"
                description="Try adjusting your filters or create a new task to get started."
                action={canCreateTask ? {
                  label: "Create Task",
                  onClick: () => setIsCreateDialogOpen(true)
                } : undefined}
              />
            ) : (
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-12">
                        <Checkbox
                          checked={selectedTasks.size === filteredTasks.length && filteredTasks.length > 0}
                          onCheckedChange={handleSelectAll}
                          aria-label="Select all tasks"
                        />
                      </TableHead>
                      <TableHead>Task</TableHead>
                      <TableHead className="hidden md:table-cell">Project</TableHead>
                      <TableHead className="hidden lg:table-cell">Category</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="hidden sm:table-cell">Priority</TableHead>
                      <TableHead className="hidden md:table-cell">Assignee</TableHead>
                      <TableHead className="hidden lg:table-cell">Due Date</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredTasks.map(task => (
                      <TableRow key={task._id} className="cursor-pointer hover:bg-muted/50">
                        <TableCell onClick={(e) => e.stopPropagation()}>
                          <Checkbox
                            checked={selectedTasks.has(task._id)}
                            onCheckedChange={() => handleSelectTask(task._id)}
                            aria-label={`Select ${task.title}`}
                          />
                        </TableCell>
                        <TableCell onClick={() => setDetailTask(task)}>
                          <div className="font-medium text-sm">{task.title}</div>
                          <div className="text-xs text-muted-foreground md:hidden mt-1">
                            {typeof task.project === 'object' ? task.project?.name : ''}
                          </div>
                        </TableCell>
                        <TableCell className="hidden md:table-cell" onClick={() => setDetailTask(task)}>
                          <span className="text-xs text-muted-foreground">{typeof task.project === 'object' ? task.project?.name || '-' : '-'}</span>
                        </TableCell>
                        <TableCell className="hidden lg:table-cell" onClick={() => setDetailTask(task)}>
                          <span className="text-xs text-muted-foreground">{task.category || '-'}</span>
                        </TableCell>
                        <TableCell onClick={() => setDetailTask(task)}>
                          <Badge className={`font-normal text-xs ${getStatusColor(task.status)}`}>{task.status.replace('-', ' ')}</Badge>
                        </TableCell>
                        <TableCell className="hidden sm:table-cell" onClick={() => setDetailTask(task)}>
                          <Badge variant="outline" className={`font-normal text-xs ${getPriorityColor(task.priority)}`}>{task.priority}</Badge>
                        </TableCell>
                        <TableCell className="hidden md:table-cell" onClick={() => setDetailTask(task)}>
                           <div className="flex items-center gap-1.5 text-muted-foreground">
                             <User className="h-3.5 w-3.5" />
                             <span className="text-xs">{getAssigneeName(task.assignedTo)}</span>
                           </div>
                        </TableCell>
                        <TableCell className="hidden lg:table-cell" onClick={() => setDetailTask(task)}>
                          {task.dueDate ? (
                            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                              <Calendar className="h-3.5 w-3.5" />
                              {formatDate(task.dueDate)}
                            </div>
                          ) : <span className="text-muted-foreground text-xs">-</span>}
                        </TableCell>
                        <TableCell>
                           <div className="flex justify-end items-center gap-1" onClick={(e) => e.stopPropagation()}>
                             {(canUpdateAnyTask || (typeof task.assignedBy === 'object' && task.assignedBy?._id === user?._id)) && (
                               <IconButton label={`Duplicate ${task.title}`} icon={<Copy className="h-3.5 w-3.5" />} className="h-8 w-8 hover:bg-muted" disabled={duplicatingId === task._id} onClick={() => handleDuplicateTask(task)} />
                             )}
                             {(canUpdateAnyTask || (typeof task.assignedBy === 'object' && task.assignedBy?._id === user?._id)) && (
                               <IconButton label={`Edit ${task.title}`} icon={<Edit className="h-4 w-4" />} className="h-8 w-8 hover:bg-muted" onClick={() => handleEditTask(task)} />
                             )}
                             {(canDeleteAnyTask || (typeof task.assignedBy === 'object' && task.assignedBy?._id === user?._id)) && (
                               <IconButton label={`Delete ${task.title}`} icon={<Trash2 className="h-4 w-4" />} className="h-8 w-8 text-error hover:text-error hover:bg-error-subtle" onClick={() => handleDeleteTask(task._id)} />
                             )}
                           </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </Card>
        )}
        {/* Enhanced Kanban View with Drag and Drop */}
        {viewMode === 'kanban' && (
          filteredTasks.length === 0 ? (
            <EmptyState
              icon={FolderKanban}
              title="No tasks found"
              description="Try adjusting your filters or create a new task to get started."
              action={canCreateTask ? {
                label: "Create Task",
                onClick: () => setIsCreateDialogOpen(true)
              } : undefined}
            />
          ) : (
            <DragDropContext onDragEnd={handleDragEnd}>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {Object.entries(tasksByStatus).map(([status, statusTasks]) => {
                  const statusConfig = {
                    'todo': { color: 'bg-muted', textColor: 'text-muted-foreground', icon: '📋', label: 'To Do' },
                    'in-progress': { color: 'bg-info-subtle', textColor: 'text-info', icon: '🔄', label: 'In Progress' },
                    'review': { color: 'bg-warning-subtle', textColor: 'text-warning', icon: '👀', label: 'Review' },
                    'completed': { color: 'bg-success-subtle', textColor: 'text-success', icon: '✅', label: 'Completed' }
                  }[status] || { color: 'bg-muted', textColor: 'text-muted-foreground', icon: '📋', label: status };

                  return (
                    <Droppable key={status} droppableId={status}>
                      {(provided, snapshot) => (
                        <div className="flex flex-col h-full">
                          <Card className={`flex-1 transition-all duration-200 border-2 ${
                            snapshot.isDraggingOver ? 'ring-4 ring-blue-200 border-blue-400 shadow-xl' : 'shadow-md hover:shadow-lg'
                          }`}>
                            <CardHeader className={`pb-3 ${statusConfig.color} border-b-2`}>
                              <CardTitle className="text-sm font-bold capitalize flex items-center justify-between">
                                <span className={`flex items-center gap-2 ${statusConfig.textColor}`}>
                                  <span className="text-lg">{statusConfig.icon}</span>
                                  {statusConfig.label}
                                </span>
                                <Badge variant="secondary" className="text-xs font-bold px-2.5 py-1 bg-background/80">
                                  {statusTasks.length}
                                </Badge>
                              </CardTitle>
                            </CardHeader>
                            <CardContent
                              ref={provided.innerRef}
                              {...provided.droppableProps}
                              className="space-y-3 min-h-[400px] p-4 bg-muted/50"
                            >
                              {statusTasks.map((task, index) => (
                                <Draggable key={task._id} draggableId={task._id} index={index}>
                                  {(provided, snapshot) => (
                                    <Card
                                      ref={provided.innerRef}
                                      {...provided.draggableProps}
                                      className={`group transition-all duration-200 border-2 bg-card ${
                                        snapshot.isDragging 
                                          ? 'shadow-2xl ring-4 ring-blue-300 scale-105 rotate-2' 
                                          : 'hover:shadow-lg hover:-translate-y-1'
                                      } ${selectedTasks.has(task._id) ? 'ring-2 ring-blue-500 border-blue-400' : 'border-border'}`}
                                    >
                                      <div className="p-4 space-y-3">
                                        <div className="flex items-start gap-3">
                                          <div {...provided.dragHandleProps} className="mt-1 cursor-grab active:cursor-grabbing hover:bg-muted rounded p-1 transition-colors">
                                            <GripVertical className="w-5 h-5 text-muted-foreground" />
                                          </div>
                                          <div className="flex-1 min-w-0 space-y-2">
                                            <div className="flex justify-between items-start gap-2">
                                              <h4
                                                className="font-semibold text-sm cursor-pointer hover:text-blue-600 flex-1 leading-snug transition-colors"
                                                onClick={() => setDetailTask(task)}
                                              >
                                                {task.title}
                                              </h4>
                                              <div className="flex items-center gap-1 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
                                                <Checkbox
                                                  checked={selectedTasks.has(task._id)}
                                                  onCheckedChange={() => handleSelectTask(task._id)}
                                                  onClick={(e) => e.stopPropagation()}
                                                  aria-label={`Select ${task.title}`}
                                                  className="data-[state=checked]:bg-blue-600"
                                                />
                                                {(canUpdateAnyTask || (typeof task.assignedBy === 'object' && task.assignedBy?._id === user?._id)) && (
                                                  <>
                                                    <button
                                                      type="button"
                                                      className="p-1.5 rounded-md hover:bg-info-subtle text-info transition-colors disabled:opacity-50"
                                                      onClick={(e) => { e.stopPropagation(); handleDuplicateTask(task); }}
                                                      disabled={duplicatingId === task._id}
                                                      title="Duplicate task"
                                                      aria-label={`Duplicate ${task.title}`}
                                                    >
                                                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                                                    </button>
                                                    <button
                                                      type="button"
                                                      className="p-1.5 rounded-md hover:bg-muted text-muted-foreground transition-colors"
                                                      onClick={(e) => { e.stopPropagation(); handleEditTask(task); }}
                                                      title="Edit task"
                                                      aria-label={`Edit ${task.title}`}
                                                    >
                                                      <Edit className="w-3.5 h-3.5" aria-hidden="true" />
                                                    </button>
                                                  </>
                                                )}
                                                {(canDeleteAnyTask || (typeof task.assignedBy === 'object' && task.assignedBy?._id === user?._id)) && (
                                                  <button
                                                    type="button"
                                                    className="p-1.5 rounded-md hover:bg-error-subtle text-error transition-colors"
                                                    onClick={(e) => { e.stopPropagation(); handleDeleteTask(task._id); }}
                                                    title="Delete task"
                                                    aria-label={`Delete ${task.title}`}
                                                  >
                                                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                                  </button>
                                                )}
                                              </div>
                                            </div>
                                            <Badge className={`${getPriorityColor(task.priority)} text-xs font-semibold px-2 py-0.5`} variant="secondary">
                                              {task.priority}
                                            </Badge>
                                          </div>
                                        </div>

                                        {task.description && (
                                          <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">{task.description}</p>
                                        )}

                                        <div className="space-y-2 pt-2 border-t">
                                          {task.dueDate && (
                                            <div className="flex items-center gap-2 text-xs text-muted-foreground">
                                              <Calendar className="w-3.5 h-3.5 text-muted-foreground" />
                                              <span className="font-medium">{formatDate(task.dueDate)}</span>
                                            </div>
                                          )}

                                          <div className="flex items-center gap-2 text-xs text-muted-foreground">
                                            <div className="w-6 h-6 rounded-full bg-gradient-to-br from-blue-400 to-blue-600 flex items-center justify-center text-white text-[10px] font-bold">
                                              {getAssigneeName(task.assignedTo).charAt(0).toUpperCase()}
                                            </div>
                                            <span className="font-medium">{getAssigneeName(task.assignedTo)}</span>
                                          </div>

                                          {typeof task.project === 'object' && task.project?.name && (
                                            <div className="flex items-center gap-2 text-xs text-muted-foreground">
                                              <FolderKanban className="w-3.5 h-3.5 text-muted-foreground" />
                                              <span className="font-medium truncate">{task.project.name}</span>
                                            </div>
                                          )}

                                          <div className="flex items-center justify-between text-xs text-muted-foreground pt-2">
                                            <div className="flex items-center gap-1">
                                              <Clock className="w-3.5 h-3.5" />
                                              <span>{task.estimatedHours || 0}h</span>
                                            </div>
                                            <div className="flex items-center gap-1">
                                              <MessageSquare className="w-3.5 h-3.5" />
                                              <span>{task.comments?.length || 0}</span>
                                            </div>
                                          </div>
                                        </div>
                                      </div>
                                    </Card>
                                  )}
                                </Draggable>
                              ))}
                              {provided.placeholder}
                              {statusTasks.length === 0 && (
                                <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
                                  <Inbox className="w-12 h-12 mb-3 opacity-50" />
                                  <p className="text-sm font-medium">No tasks</p>
                                </div>
                              )}
                            </CardContent>
                          </Card>
                        </div>
                      )}
                    </Droppable>
                  );
                })}
              </div>
            </DragDropContext>
          )
        )}
        {/* Edit Task Dialog */}
        <Dialog open={isEditDialogOpen} onOpenChange={setIsEditDialogOpen}>
          <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Edit Task</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleUpdateTask} className="space-y-4">
              <div>
                <Label htmlFor="edit-title">Title *</Label>
                <Input
                  id="edit-title"
                  value={newTask.title}
                  onChange={(e) => setNewTask(prev => ({ ...prev, title: e.target.value }))}
                  required
                />
              </div>
              <div>
                <Label htmlFor="edit-description">Description</Label>
                <Textarea
                  id="edit-description"
                  value={newTask.description}
                  onChange={(e) => setNewTask(prev => ({ ...prev, description: e.target.value }))}
                  rows={3}
                />
              </div>
              <div>
                <Label htmlFor="edit-assignee">Assigned To *</Label>
                <Select value={newTask.assignedTo} onValueChange={(value) => setNewTask(prev => ({ ...prev, assignedTo: value }))}>
                  <SelectTrigger id="edit-assignee">
                    <SelectValue placeholder="Select user" />
                  </SelectTrigger>
                  <SelectContent className="z-[100] max-h-[300px]">
                    <div className="sticky top-0 bg-card p-2 border-b z-10">
                      <div className="relative">
                        <Search className="w-4 h-4 absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
                        <Input
                          placeholder="Search users..."
                                    aria-label="Search users"
                          value={userSearchTerm}
                          onChange={(e) => setUserSearchTerm(e.target.value)}
                          className="pl-8 h-9"
                          onClick={(e) => e.stopPropagation()}
                        />
                      </div>
                    </div>
                    {filteredUsersForCreate.length > 0 ? (
                      filteredUsersForCreate.map((u) => (
                        <SelectItem key={u._id} value={u._id}>
                          <div className="flex items-center gap-2">
                            <div className="w-6 h-6 rounded-full bg-gradient-to-br from-blue-400 to-blue-600 flex items-center justify-center text-white text-xs font-bold">
                              {u.name.charAt(0).toUpperCase()}
                            </div>
                            {u.name}
                          </div>
                        </SelectItem>
                      ))
                    ) : (
                      <div className="px-2 py-6 text-center text-sm text-muted-foreground">
                        No users found
                      </div>
                    )}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="edit-priority">Priority</Label>
                  <Select value={newTask.priority} onValueChange={(value) => setNewTask(prev => ({ ...prev, priority: value }))}>
                    <SelectTrigger id="edit-priority">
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
                  <Label htmlFor="edit-estimatedHours">Est. Hours</Label>
                  <Input
                    id="edit-estimatedHours"
                    type="number"
                    value={newTask.estimatedHours}
                    onChange={(e) => setNewTask(prev => ({ ...prev, estimatedHours: e.target.value }))}
                  />
                </div>
              </div>
              <div>
                <Label htmlFor="edit-dueDate">Due Date</Label>
                <Input
                  id="edit-dueDate"
                  type="date"
                  value={newTask.dueDate}
                  onChange={(e) => setNewTask(prev => ({ ...prev, dueDate: e.target.value }))}
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setIsEditDialogOpen(false);
                    setEditingTask(null);
                    resetForm();
                  }}
                  disabled={creating}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={creating}>
                  {creating ? 'Updating...' : 'Update Task'}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>

        {/* Keyboard Shortcuts Modal */}
        <Dialog open={showShortcuts} onOpenChange={setShowShortcuts}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Keyboard className="w-5 h-5" />
                Keyboard Shortcuts
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-3">
              <div className="flex justify-between items-center py-2 border-b">
                <span className="text-sm">Create new task</span>
                <kbd className="px-2 py-1 text-xs bg-muted rounded">Ctrl + N</kbd>
              </div>
              <div className="flex justify-between items-center py-2 border-b">
                <span className="text-sm">Switch to Kanban view</span>
                <kbd className="px-2 py-1 text-xs bg-muted rounded">Ctrl + K</kbd>
              </div>
              <div className="flex justify-between items-center py-2 border-b">
                <span className="text-sm">Switch to List view</span>
                <kbd className="px-2 py-1 text-xs bg-muted rounded">Ctrl + L</kbd>
              </div>
              <div className="flex justify-between items-center py-2 border-b">
                <span className="text-sm">Focus search</span>
                <kbd className="px-2 py-1 text-xs bg-muted rounded">Ctrl + /</kbd>
              </div>
              <div className="flex justify-between items-center py-2">
                <span className="text-sm">Show shortcuts</span>
                <kbd className="px-2 py-1 text-xs bg-muted rounded">Shift + ?</kbd>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        <AlertDialog open={!!pendingDelete} onOpenChange={(open) => { if (!open && !deleting) setPendingDelete(null); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {pendingDelete && pendingDelete.length > 1 ? `Delete ${pendingDelete.length} tasks?` : 'Delete this task?'}
              </AlertDialogTitle>
              <AlertDialogDescription>
                This cannot be undone. Comments, attachments and feedback on the task go with it.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={(event) => { event.preventDefault(); confirmDelete(); }}
                disabled={deleting}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              >
                {deleting ? 'Deleting…' : 'Delete'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {lateReasonDialog}

        <TaskFeedbackModal
          taskId={reviewTask?._id || ''}
          taskTitle={reviewTask?.title || ''}
          open={!!reviewTask}
          onClose={() => setReviewTask(null)}
          onSuccess={() => { setReviewTask(null); refreshTasks(); }}
        />

        {/* Task Detail Modal */}
        <TaskDetailModal
          task={detailTask as any}
          open={!!detailTask}
          onClose={() => setDetailTask(null)}
          onUpdate={() => fetchData()}
          onDelete={(taskId) => {
            setTasks(prev => prev.filter(t => t._id !== taskId));
            setDetailTask(null);
          }}
        />
      </div>
    </PageShell>
  </>
  );
}