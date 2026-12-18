"use client";

import React, { useState, useEffect, useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Plus, AlertCircle, Clock, User, FileText, Loader2, X, Sparkles, Users } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { createProjectTask, getAllProjects } from '@/lib/api/projectsAPI';
import { CreateTaskData, tasksAPI } from '@/lib/api/tasksAPI';
import usersAPI from '@/lib/api/usersAPI';
import { toDateInputValue, todayInputValue } from '@/lib/format';

/** The states a task can be put in directly. Review and completion go through the review flow. */
const WORKING_STATUSES = ['todo', 'in-progress'];

interface AssignableUser {
  _id: string;
  name: string;
  email?: string;
  role?: string;
}

interface ValidationErrors {
  title?: string;
  assignedTo?: string;
  dueDate?: string;
  estimatedHours?: string;
}

interface ProjectTaskCreatorProps {
  projectId?: string;
  projectName?: string;
  onTaskCreated: (task: any) => void;
  editMode?: boolean;
  taskToEdit?: any;
  isOpen?: boolean;
  onClose?: () => void;
}

export default function ProjectTaskCreator({ projectId, projectName, onTaskCreated, editMode = false, taskToEdit, isOpen: externalIsOpen, onClose }: ProjectTaskCreatorProps) {
  const { user } = useAuth();
  const [users, setUsers] = useState<AssignableUser[]>([]);
  const [internalOpen, setInternalOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errors, setErrors] = useState<ValidationErrors>({});
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [assignedUsers, setAssignedUsers] = useState<string[]>([]);
  const [availableProjects, setAvailableProjects] = useState<any[]>([]);
  const [taskData, setTaskData] = useState({
    title: '',
    description: '',
    taskType: projectId ? 'project' : 'general',
    project: projectId || '',
    priority: 'medium',
    status: 'todo',
    category: '',
    dueDate: '',
    assignDate: todayInputValue(),
    estimatedHours: ''
  });

  const minDate = useMemo(() => todayInputValue(), []);
  const originalStatus = taskToEdit?.status as string | undefined;

  const taskTemplates = [
    { name: 'Bug Fix', title: 'Fix: ', priority: 'high', estimatedHours: '4' },
    { name: 'Feature', title: 'Feature: ', priority: 'medium', estimatedHours: '8' },
    { name: 'Documentation', title: 'Docs: ', priority: 'low', estimatedHours: '2' },
    { name: 'Testing', title: 'Test: ', priority: 'medium', estimatedHours: '3' },
  ];

  // Controlled vs uncontrolled: if externalIsOpen is provided, use it; otherwise use internal state
  const isControlled = externalIsOpen !== undefined;
  const dialogOpen = isControlled ? externalIsOpen : internalOpen;

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      if (isControlled && onClose) {
        onClose();
      } else {
        setInternalOpen(false);
      }
      resetForm();
    } else if (!isControlled) {
      setInternalOpen(true);
    }
  };

  const hasInitialized = React.useRef(false);
  const prevTaskToEditId = React.useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!dialogOpen) {
      hasInitialized.current = false;
      return;
    }
    // Only run initialization once per open, or when taskToEdit changes
    const taskId = taskToEdit?._id;
    if (hasInitialized.current && prevTaskToEditId.current === taskId) return;
    hasInitialized.current = true;
    prevTaskToEditId.current = taskId;

    fetchUsers();
    if (!projectId) {
      fetchProjects();
    }
    if (editMode && taskToEdit) {
      setTaskData({
        title: taskToEdit.title || '',
        description: taskToEdit.description || '',
        taskType: taskToEdit.taskType || (projectId ? 'project' : 'general'),
        project: taskToEdit.project?._id || taskToEdit.project || projectId || '',
        priority: taskToEdit.priority || 'medium',
        status: taskToEdit.status || 'todo',
        category: taskToEdit.category || '',
        dueDate: taskToEdit.dueDate ? toDateInputValue(taskToEdit.dueDate) : '',
        assignDate: taskToEdit.assignDate ? toDateInputValue(taskToEdit.assignDate) : '',
        estimatedHours: taskToEdit.estimatedHours?.toString() || ''
      });
      const assignedId = typeof taskToEdit.assignedTo === 'string' ? taskToEdit.assignedTo : taskToEdit.assignedTo?._id;
      if (assignedId) {
        setAssignedUsers([assignedId]);
      }
      setTags(taskToEdit.tags || []);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogOpen]);

  const fetchUsers = async () => {
    setLoading(true);
    try {
      const data = await usersAPI.getAll();
      setUsers(Array.isArray(data) ? data : []);
    } catch {
      setUsers([]);
      toast({ title: "Could not load people to assign", variant: "destructive" });
    } finally {
      if (projectId) setLoading(false);
    }
  };

  const fetchProjects = async () => {
    try {
      const data = await getAllProjects();
      setAvailableProjects(Array.isArray(data) ? data : []);
    } catch {
      toast({ title: "Could not load projects", description: "Choose a general task or try again later", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const validateField = (name: string, value: string | string[]): string | undefined => {
    if (name === 'title' && typeof value === 'string') {
      if (!value.trim()) return 'Title is required';
      if (value.length < 3) return 'Title must be at least 3 characters';
      if (value.length > 100) return 'Title must be less than 100 characters';
    }
    if (name === 'assignedTo' && Array.isArray(value) && value.length === 0) {
      return 'Choose who will do this task';
    }
    if (name === 'dueDate' && typeof value === 'string' && value && new Date(value) < new Date(minDate)) {
      return 'Due date cannot be in the past';
    }
    if (name === 'estimatedHours' && typeof value === 'string' && value && (parseFloat(value) < 0 || parseFloat(value) > 1000)) {
      return 'Hours must be between 0 and 1000';
    }
    if (name === 'project' && taskData.taskType === 'project' && !value && !projectId) {
      return 'Please select a project';
    }
    return undefined;
  };

  const handleFieldChange = (name: string, value: string) => {
    setTaskData(prev => ({ ...prev, [name]: value }));
    const error = validateField(name, value);
    setErrors(prev => ({ ...prev, [name]: error }));
  };

  // A task has exactly one assignee; picking someone replaces the choice.
  const toggleUser = (userId: string) => {
    setAssignedUsers(prev => (prev[0] === userId ? [] : [userId]));
    setErrors(prev => ({ ...prev, assignedTo: undefined }));
  };

  const addTag = () => {
    const trimmedTag = tagInput.trim();
    if (trimmedTag && !tags.includes(trimmedTag) && tags.length < 5) {
      setTags([...tags, trimmedTag]);
      setTagInput('');
    }
  };

  const removeTag = (tagToRemove: string) => {
    setTags(tags.filter(tag => tag !== tagToRemove));
  };

  const resetForm = () => {
    setTaskData({
      title: '',
      description: '',
      taskType: projectId ? 'project' : 'general',
      project: projectId || '',
      priority: 'medium',
      status: 'todo',
      category: '',
      dueDate: '',
      assignDate: todayInputValue(),
      estimatedHours: ''
    });
    setAssignedUsers([]);
    setTags([]);
    setTagInput('');
    setErrors({});
  };

  const applyTemplate = (template: typeof taskTemplates[0]) => {
    setTaskData(prev => ({
      ...prev,
      title: template.title,
      priority: template.priority,
      estimatedHours: template.estimatedHours
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const validationErrors: ValidationErrors = {
      title: validateField('title', taskData.title),
      assignedTo: validateField('assignedTo', assignedUsers),
      dueDate: validateField('dueDate', taskData.dueDate),
      estimatedHours: validateField('estimatedHours', taskData.estimatedHours),
      ...(taskData.taskType === 'project' && !projectId && { project: validateField('project', taskData.project) })
    };

    const hasErrors = Object.values(validationErrors).some(error => error !== undefined);

    if (hasErrors) {
      setErrors(validationErrors);
      toast({
        title: "Validation Error",
        description: "Please fix the errors before submitting",
        variant: "destructive",
      });
      return;
    }

    setCreating(true);
    try {
      if (editMode && taskToEdit) {
        const statusChanged = taskData.status !== originalStatus && WORKING_STATUSES.includes(taskData.status);
        const updateData = {
          title: taskData.title.trim(),
          description: taskData.description.trim(),
          assignedTo: assignedUsers[0],
          priority: taskData.priority as 'low' | 'medium' | 'high' | 'critical',
          ...(statusChanged ? { status: taskData.status as 'todo' | 'in-progress' } : {}),
          category: taskData.category as any || undefined,
          dueDate: taskData.dueDate,
          assignDate: taskData.assignDate || undefined,
          estimatedHours: taskData.estimatedHours ? parseFloat(taskData.estimatedHours) : 0
        };
        const updatedTask = await tasksAPI.update(taskToEdit._id, updateData);
        toast({
          title: "Success",
          description: `Task "${taskData.title}" updated successfully`,
        });
        onTaskCreated(updatedTask);
      } else {
        const newTaskData: CreateTaskData = {
          title: taskData.title.trim(),
          description: taskData.description.trim(),
          assignedTo: assignedUsers[0],
          priority: taskData.priority as 'low' | 'medium' | 'high' | 'critical',
          status: taskData.status === 'in-progress' ? 'in-progress' : 'todo',
          category: taskData.category as any || undefined,
          dueDate: taskData.dueDate,
          assignDate: taskData.assignDate || undefined,
          estimatedHours: taskData.estimatedHours ? parseFloat(taskData.estimatedHours) : 0,
          assignedBy: user?._id || '',
          taskType: taskData.taskType as 'general' | 'project',
          project: taskData.project || undefined,
          tags: tags.length > 0 ? tags : undefined
        };

        let createdTask;
        if (taskData.taskType === 'project' && taskData.project) {
          createdTask = await createProjectTask(taskData.project, newTaskData);
        } else {
          createdTask = await tasksAPI.create(newTaskData);
        }

        toast({
          title: "Success",
          description: `Task "${taskData.title}" created`,
        });

        onTaskCreated(createdTask);
      }

      resetForm();
      if (onClose) {
        onClose();
      } else {
        setInternalOpen(false);
      }
    } catch (error: any) {
      const errorMessage = error?.response?.data?.message || error?.response?.data?.error || error?.message || 'Unknown error';
      toast({
        title: "Error",
        description: errorMessage,
        variant: "destructive",
      });
    } finally {
      setCreating(false);
    }
  };

  return (
    <>
      {!editMode && !isControlled && (
        <Button onClick={() => handleOpenChange(true)} className="gap-2 shadow-lg hover:shadow-xl transition-all">
          <Plus className="w-4 h-4" />
          <span className="hidden sm:inline">New Task</span>
        </Button>
      )}

      <Dialog open={dialogOpen} onOpenChange={(open) => { if (!creating) handleOpenChange(open); }}>
        <DialogContent className="max-w-4xl max-h-[95vh] p-0 gap-0 flex flex-col overflow-hidden">
          <DialogHeader className="px-6 pt-6 pb-4 pr-12 border-b border-border bg-muted/50 text-left">
            <DialogTitle className="flex items-center gap-2 text-2xl font-semibold">
              <span className="p-2 bg-primary/10 rounded-lg">
                <FileText className="w-5 h-5 text-primary" />
              </span>
              {editMode ? 'Edit Task' : 'Create New Task'}
            </DialogTitle>
            <DialogDescription className="text-base">
              {editMode ? `Update task details${projectName ? ` for ${projectName}` : ''}` : `Add a new task${projectName ? ` to ${projectName}` : ''} • Fill in the details below`}
            </DialogDescription>
          </DialogHeader>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-4">
          <div className="space-y-6">
            {!editMode && (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-primary" />
                  <Label className="text-base font-semibold">Quick Start Templates</Label>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {taskTemplates.map((template) => (
                    <Button
                      key={template.name}
                      type="button"
                      variant="outline"
                      onClick={() => applyTemplate(template)}
                      disabled={creating}
                      className="h-auto py-3 flex flex-col items-start gap-1 hover:bg-primary/5 hover:border-primary transition-all"
                    >
                      <span className="font-semibold text-sm">{template.name}</span>
                      <span className="text-xs text-muted-foreground">{template.estimatedHours}h • {template.priority}</span>
                    </Button>
                  ))}
                </div>
              </div>
            )}

            {!editMode && <div className="border-t" />}

            <div className="space-y-4">
              <div className="flex items-center gap-2 mb-2">
                <FileText className="w-4 h-4 text-primary" />
                <Label className="text-base font-semibold">Task Details</Label>
              </div>

              <div className="grid gap-4">
                <div className="space-y-2">
                  <Label htmlFor="title" className="text-sm font-medium flex items-center gap-2">
                    Task Title *
                    <span className="text-xs text-muted-foreground font-normal">(3-100 characters)</span>
                  </Label>
                  <Input
                    id="title"
                    placeholder="e.g., Implement user authentication"
                    value={taskData.title}
                    onChange={(e) => handleFieldChange('title', e.target.value)}
                    className={`h-11 ${errors.title ? 'border-error focus-visible:ring-error' : 'focus-visible:ring-2'}`}
                    disabled={creating}
                  />
                  {errors.title && (
                    <p className="text-sm text-error flex items-center gap-1 animate-in slide-in-from-top-1">
                      <AlertCircle className="w-3 h-3" />
                      {errors.title}
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="description" className="text-sm font-medium">
                    Description
                    <span className="text-xs text-muted-foreground font-normal ml-2">(Optional)</span>
                  </Label>
                  <Textarea
                    id="description"
                    placeholder="Describe the task objectives, requirements, and acceptance criteria..."
                    value={taskData.description}
                    onChange={(e) => handleFieldChange('description', e.target.value)}
                    rows={4}
                    disabled={creating}
                    className="resize-none focus-visible:ring-2"
                  />
                  <div className="flex justify-between items-center">
                    <p className="text-xs text-muted-foreground">
                      {taskData.description.length}/500 characters
                    </p>
                    {taskData.description.length > 450 && (
                      <p className="text-xs text-warning">Approaching limit</p>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {!projectId && !editMode && (
              <div className="space-y-4">
                <div className="flex items-center gap-2 mb-2">
                  <FileText className="w-4 h-4 text-primary" />
                  <Label className="text-base font-semibold">Context</Label>
                </div>
                <div className="grid gap-4 sm:grid-cols-2 border rounded-lg p-4 bg-muted">
                  <div className="space-y-2">
                    <Label htmlFor="ptc-taskType">Task Type *</Label>
                    <Select
                      value={taskData.taskType}
                      onValueChange={(val) => {
                        handleFieldChange('taskType', val);
                        if (val === 'general') handleFieldChange('project', '');
                      }}
                      disabled={creating}
                    >
                      <SelectTrigger id="ptc-taskType" className="bg-card">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="general">General Task</SelectItem>
                        <SelectItem value="project">Project Task</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {taskData.taskType === 'project' && (
                    <div className="space-y-2 animate-in fade-in slide-in-from-top-1">
                      <Label htmlFor="ptc-project">Project *</Label>
                      <Select
                        value={taskData.project}
                        onValueChange={(val) => handleFieldChange('project', val)}
                        disabled={creating}
                      >
                        <SelectTrigger id="ptc-project" className={`bg-card ${(errors as any).project ? 'border-error' : ''}`}>
                          <SelectValue placeholder="Select project" />
                        </SelectTrigger>
                        <SelectContent>
                          {availableProjects.length === 0 ? (
                            <SelectItem value="none" disabled>No active projects</SelectItem>
                          ) : (
                            availableProjects.map(p => (
                              <SelectItem key={p._id} value={p._id}>{p.name}</SelectItem>
                            ))
                          )}
                        </SelectContent>
                      </Select>
                      {(errors as any).project && (
                        <p className="text-sm text-error flex items-center gap-1">
                          <AlertCircle className="w-3 h-3" />
                          {(errors as any).project}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="space-y-4">
              <div className="flex items-center gap-2 mb-2">
                <Users className="w-4 h-4 text-primary" />
                <Label className="text-base font-semibold">Assignment & Priority</Label>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label className="text-sm font-medium flex items-center gap-2">
                    Assign To *
                  </Label>
                  <div role="radiogroup" aria-label="Assignee" className={`border rounded-lg p-3 max-h-48 overflow-y-auto space-y-2 ${errors.assignedTo ? 'border-error' : 'border-border'}`}>
                    {loading ? (
                      <div className="text-sm text-muted-foreground text-center py-4">Loading Users...</div>
                    ) : users.length === 0 ? (
                      <div className="text-sm text-muted-foreground text-center py-4">No Users available</div>
                    ) : (
                      users.map((u) => (
                        <div
                          key={u._id}
                          role="radio"
                          aria-checked={assignedUsers.includes(u._id)}
                          tabIndex={0}
                          className="flex items-center gap-3 p-2 rounded hover:bg-accent cursor-pointer transition-colors"
                          onClick={() => { if (!creating) toggleUser(u._id); }}
                          onKeyDown={(e) => { if (!creating && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggleUser(u._id); } }}
                        >
                          <input
                            type="radio"
                            name="task-assignee"
                            checked={assignedUsers.includes(u._id)}
                            readOnly
                            disabled={creating}
                            tabIndex={-1}
                            className="h-4 w-4 border-input text-primary focus:ring-primary pointer-events-none"
                          />
                          <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                            <User className="w-4 h-4 text-primary" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="font-medium text-sm truncate">{u.name}</p>
                            {u.email && (
                              <p className="text-xs text-muted-foreground truncate">{u.email}</p>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                  {errors.assignedTo && (
                    <p className="text-sm text-error flex items-center gap-1 animate-in slide-in-from-top-1">
                      <AlertCircle className="w-3 h-3" />
                      {errors.assignedTo}
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="priority" className="text-sm font-medium">
                    Priority Level
                  </Label>
                  <Select
                    onValueChange={(value) => handleFieldChange('priority', value)}
                    value={taskData.priority}
                    disabled={creating}
                  >
                    <SelectTrigger id="priority" className="h-11">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="low" className="py-3">
                        <div className="flex items-center gap-2">
                          <div className="w-3 h-3 rounded-full bg-success" />
                          <span className="font-medium">Low</span>
                          <span className="text-xs text-muted-foreground">- Can wait</span>
                        </div>
                      </SelectItem>
                      <SelectItem value="medium" className="py-3">
                        <div className="flex items-center gap-2">
                          <div className="w-3 h-3 rounded-full bg-warning" />
                          <span className="font-medium">Medium</span>
                          <span className="text-xs text-muted-foreground">- Normal priority</span>
                        </div>
                      </SelectItem>
                      <SelectItem value="high" className="py-3">
                        <div className="flex items-center gap-2">
                          <div className="w-3 h-3 rounded-full bg-warning" />
                          <span className="font-medium">High</span>
                          <span className="text-xs text-muted-foreground">- Important</span>
                        </div>
                      </SelectItem>
                      <SelectItem value="critical" className="py-3">
                        <div className="flex items-center gap-2">
                          <div className="w-3 h-3 rounded-full bg-error" />
                          <span className="font-medium">Critical</span>
                          <span className="text-xs text-muted-foreground">- Urgent!</span>
                        </div>
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>

            {/* Category */}
            <div className="space-y-2">
              <Label htmlFor="category" className="text-sm font-medium flex items-center gap-2">
                Category
                <span className="text-xs text-muted-foreground font-normal">(Optional)</span>
              </Label>
              <Select
                value={taskData.category}
                onValueChange={(value) => handleFieldChange('category', value)}
                disabled={creating}
              >
                <SelectTrigger id="category" className="h-11">
                  <SelectValue placeholder="Select a category" />
                </SelectTrigger>
                <SelectContent>
                  {[
                    'Coordination', 'Documentation', 'Execution', 'Planning',
                    'Monitoring', 'Field Work', 'Communication', 'Procurement',
                    'Training', 'Research', 'Design', 'Follow up'
                  ].map((cat) => (
                    <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Timeline & Effort */}
            <div className="space-y-4">
              <div className="flex items-center gap-2 mb-2">
                <Clock className="w-4 h-4 text-primary" />
                <Label className="text-base font-semibold">Timeline & Effort</Label>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="status" className="text-sm font-medium">
                    {editMode ? 'Status' : 'Initial Status'}
                  </Label>
                  {WORKING_STATUSES.includes(taskData.status) ? (
                    <Select
                      onValueChange={(value) => handleFieldChange('status', value)}
                      value={taskData.status}
                      disabled={creating}
                    >
                      <SelectTrigger id="status" className="h-11">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="todo">To Do</SelectItem>
                        <SelectItem value="in-progress">In Progress</SelectItem>
                      </SelectContent>
                    </Select>
                  ) : (
                    <p id="status" className="h-11 flex items-center text-sm text-muted-foreground">
                      {taskData.status === 'completed' ? 'Completed' : 'In review'} — changed through the review, not here
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="estimatedHours" className="text-sm font-medium">
                    Estimated Hours
                  </Label>
                  <Input
                    id="estimatedHours"
                    type="number"
                    min="0"
                    max="1000"
                    step="0.5"
                    placeholder="e.g., 8"
                    value={taskData.estimatedHours}
                    onChange={(e) => handleFieldChange('estimatedHours', e.target.value)}
                    disabled={creating}
                    className={`h-11 ${errors.estimatedHours ? 'border-error' : ''}`}
                  />
                  {errors.estimatedHours && (
                    <p className="text-sm text-error flex items-center gap-1 animate-in slide-in-from-top-1">
                      <AlertCircle className="w-3 h-3" />
                      {errors.estimatedHours}
                    </p>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="dueDate" className="text-sm font-medium">
                  Due Date
                  <span className="text-xs text-muted-foreground font-normal ml-2">(Optional)</span>
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="dueDate"
                    type="date"
                    min={minDate}
                    value={taskData.dueDate}
                    onChange={(e) => handleFieldChange('dueDate', e.target.value)}
                    disabled={creating}
                    className={`flex-1 h-11 ${errors.dueDate ? 'border-error' : ''}`}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      handleFieldChange('dueDate', toDateInputValue(new Date(Date.now() + 86_400_000)));
                    }}
                    disabled={creating}
                    className="h-11"
                  >
                    Tomorrow
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="assignDate" className="text-sm font-medium">
                  Assign Date
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="assignDate"
                    type="date"
                    value={taskData.assignDate}
                    onChange={(e) => handleFieldChange('assignDate', e.target.value)}
                    disabled={creating}
                    className="flex-1 h-11"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      handleFieldChange('assignDate', todayInputValue());
                    }}
                    disabled={creating}
                    className="h-11"
                  >
                    Today
                  </Button>
                </div>
              </div>
            </div>

            {/* Tags */}
            <div className="space-y-3">
              <Label htmlFor="tags" className="text-sm font-medium">
                Tags
                <span className="text-xs text-muted-foreground font-normal ml-2">(Optional, max 5)</span>
              </Label>
              <div className="flex gap-2">
                <Input
                  id="tags"
                  placeholder="e.g., frontend, urgent, bug"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addTag();
                    }
                  }}
                  disabled={creating || tags.length >= 5}
                  className="h-11"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={addTag}
                  disabled={!tagInput.trim() || tags.length >= 5 || creating}
                  className="h-11"
                >
                  Add
                </Button>
              </div>
              {tags.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {tags.map((tag) => (
                    <Badge key={tag} variant="secondary" className="gap-1 py-1 px-3">
                      {tag}
                      <button
                        type="button"
                        aria-label={`Remove tag ${tag}`}
                        className="rounded-sm hover:text-error transition-colors"
                        onClick={() => removeTag(tag)}
                        disabled={creating}
                      >
                        <X className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          </div>
        </form>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-border bg-muted flex justify-between items-center">
          <div className="text-sm text-muted-foreground">
            <span className="hidden sm:inline">* Required fields</span>
          </div>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (onClose) {
                  onClose();
                } else {
                  setInternalOpen(false);
                }
                resetForm();
              }}
              disabled={creating}
              className="h-11"
            >
              Cancel
            </Button>
            <Button
              onClick={handleSubmit}
              disabled={creating || loading}
              className="h-11 min-w-[120px] shadow-lg hover:shadow-xl transition-all"
            >
              {creating ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Creating...
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4 mr-2" />
                  {editMode ? 'Update Task' : 'Create Task'}
                </>
              )}
            </Button>
          </div>
        </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
