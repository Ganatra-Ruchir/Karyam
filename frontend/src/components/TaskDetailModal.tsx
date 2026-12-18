"use client";

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Progress } from '@/components/ui/progress';
import { Checkbox } from '@/components/ui/checkbox';
import { toast } from '@/components/ui/use-toast';
import {
  Calendar, Clock, User, MessageSquare, Paperclip,
  Edit, Trash2, Send, X, Download, AlertCircle,
  CheckSquare, Square, Timer, Play, StopCircle,
  Activity, ListTree, Plus, Tag, Loader2,
  ChevronDown, ChevronRight, GitBranch, Sparkles, Star, ExternalLink
} from 'lucide-react';
import tasksAPI, { Task, ChecklistItem, TimerSession, ActivityLogEntry } from '@/lib/api/tasksAPI';
import { feedbackAPI } from '@/lib/api/feedbackAPI';
import { useAuth } from '@/contexts/AuthContext';
import { getAllTeamMembers } from '@/lib/api/unified';
import TaskFeedbackModal from './TaskFeedbackModal';
import { useLateSubmission } from '@/components/tasks/useLateSubmission';
import { safeHref } from '@/lib/safeUrl';
import { describeRequestError } from '@/lib/api/requestError';
import { cn } from '@/lib/utils';
import { formatDate, formatDateTime, toDateInputValue } from '@/lib/format';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { BadgeCheck, OctagonAlert } from 'lucide-react';

// ─── Types ────────────────────────────────────────────────────────────────────

interface TeamMember {
  _id: string;
  firstName: string;
  lastName: string;
  name?: string;
}

interface TaskDetailModalProps {
  task: Task | null;
  open: boolean;
  onClose: () => void;
  onUpdate: () => void;
  onDelete: (taskId: string) => void;
}

type TabId = 'details' | 'checklist' | 'timer' | 'attachments' | 'comments' | 'activity' | 'subtasks';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const getPriorityColor = (priority: string) => {
  switch (priority) {
    case 'critical': return 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300';
    case 'high': return 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300';
    case 'medium': return 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300';
    case 'low': return 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300';
    default: return 'bg-muted text-foreground';
  }
};

const getStatusColor = (status: string) => {
  switch (status) {
    case 'todo': return 'bg-muted text-foreground';
    case 'in-progress': return 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300';
    case 'review': return 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300';
    case 'feedback': return 'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300';
    case 'completed': return 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300';
    default: return 'bg-muted text-foreground';
  }
};

const formatFileSize = (bytes: number) => {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
};

/** What a task's submitted output is called in the list: its size, or its host. */
const describeAttachment = (att: { url: string; size?: number; kind?: string }): string => {
  if (att.kind === 'link') {
    try {
      return new URL(att.url).hostname;
    } catch {
      return 'Link';
    }
  }
  return att.size != null ? formatFileSize(att.size) : 'File';
};

const formatDuration = (seconds: number) => {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
};

const getActivityIcon = (action: string) => {
  if (action.includes('timer')) return '⏱';
  if (action.includes('checklist')) return '☑';
  if (action.includes('comment')) return '💬';
  if (action.includes('attachment')) return '📎';
  if (action.includes('status')) return '🔄';
  if (action.includes('subtask')) return '🌿';
  return '📝';
};

const getUserDisplayName = (user: any): string => {
  if (!user) return 'Unknown';
  let name = 'Unknown';
  if (user.name) name = user.name;
  else if (user.firstName) name = `${user.firstName} ${user.lastName || ''}`.trim();
  
  if (user.userId) return `${name} (${user.userId})`;
  return name;
};

// ─── Tab Button ───────────────────────────────────────────────────────────────

const TabButton: React.FC<{ id: TabId; active: TabId; label: string; icon: React.ReactNode; count?: number; onClick: (id: TabId) => void }> =
  ({ id, active, label, icon, count, onClick }) => (
    <button
      type="button"
      aria-pressed={active === id}
      onClick={() => onClick(id)}
      className={`flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap
        ${active === id
          ? 'bg-primary text-primary-foreground'
          : 'text-muted-foreground hover:text-foreground hover:bg-muted'
        }`}
    >
      {icon}
      <span>{label}</span>
      {count !== undefined && count > 0 && (
        <span className={`text-xs rounded-full px-1.5 py-0.5 ${active === id ? 'bg-primary-foreground/20 text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>
          {count}
        </span>
      )}
    </button>
  );

// ─── Main Component ───────────────────────────────────────────────────────────

export default function TaskDetailModal({ task: initialTask, open, onClose, onUpdate, onDelete }: TaskDetailModalProps) {
  const { user } = useAuth();
  const confirm = useConfirm();
  const [task, setTask] = useState<Task | null>(initialTask);
  const [activeTab, setActiveTab] = useState<TabId>('details');
  const [loading, setLoading] = useState(false);

  // Details tab
  const [isEditing, setIsEditing] = useState(false);
  const [editedTask, setEditedTask] = useState<Partial<Task>>({});
  const [tagInput, setTagInput] = useState('');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  // Checklist tab
  const [newChecklistItem, setNewChecklistItem] = useState('');
  const [checklistLoading, setChecklistLoading] = useState(false);

  // Timer tab
  const [isTimerRunning, setIsTimerRunning] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [timerLoading, setTimerLoading] = useState(false);
  const timerIntervalRef = useRef<NodeJS.Timeout | null>(null);

  // Comments tab
  const [newComment, setNewComment] = useState('');
  const [mentionedUsers, setMentionedUsers] = useState<TeamMember[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionDropdownOpen, setMentionDropdownOpen] = useState(false);
  const [allTeamMembers, setAllTeamMembers] = useState<TeamMember[]>([]);
  const commentTextareaRef = useRef<HTMLTextAreaElement>(null);

  // Sub-tasks tab
  const [subTasks, setSubTasks] = useState<Task[]>([]);
  const [subTasksLoading, setSubTasksLoading] = useState(false);
  const [showSubTaskForm, setShowSubTaskForm] = useState(false);
  const [newSubTask, setNewSubTask] = useState({ title: '', assignedTo: '', priority: 'medium' as Task['priority'] });
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);

  // Assignee's own completion claim, pre-submission
  const [claimsOwnCompletion, setClaimsOwnCompletion] = useState(false);
  const [submittingCompletion, setSubmittingCompletion] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const { submit: submitWithLateReason, dialog: lateReasonDialog } = useLateSubmission();

  // Feedback
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  const [taskFeedback, setTaskFeedback] = useState<any[]>([]);
  const [feedbackLoading, setFeedbackLoading] = useState(false);

  // Delay management
  const [delayReason, setDelayReason] = useState('');
  const [delayLoading, setDelayLoading] = useState(false);
  const [showDelayForm, setShowDelayForm] = useState(false);

  // Sync task when prop changes
  useEffect(() => {
    if (initialTask) {
      setTask(initialTask);
      setEditedTask({
        title: initialTask.title,
        description: initialTask.description,
        priority: initialTask.priority,
        status: initialTask.status,
        dueDate: initialTask.dueDate,
        estimatedHours: initialTask.estimatedHours,
        actualHours: initialTask.actualHours,
        tags: initialTask.tags ? [...initialTask.tags] : [],
        assignDate: initialTask.assignDate,
      });
      setIsTimerRunning(!!(initialTask.activeTimerSession?.startedAt));
      if (initialTask.activeTimerSession?.startedAt) {
        const elapsed = Math.floor((Date.now() - new Date(initialTask.activeTimerSession.startedAt).getTime()) / 1000);
        setElapsedSeconds(elapsed > 0 ? elapsed : 0);
      } else {
        setElapsedSeconds(0);
      }
    }
  }, [initialTask]);

  // Timer tick
  useEffect(() => {
    if (isTimerRunning) {
      timerIntervalRef.current = setInterval(() => {
        setElapsedSeconds(prev => prev + 1);
      }, 1000);
    } else {
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    }
    return () => { if (timerIntervalRef.current) clearInterval(timerIntervalRef.current); };
  }, [isTimerRunning]);

  // Load sub-tasks when tab is opened
  useEffect(() => {
    if (activeTab === 'subtasks' && task) {
      fetchSubTasks();
      fetchTeamMembers();
    }
  }, [activeTab, task?._id]);

  // Load team members for mention when comments tab is opened
  useEffect(() => {
    if (activeTab === 'comments' && allTeamMembers.length === 0) {
      getAllTeamMembers()
        .then(setAllTeamMembers)
        .catch((err) => toast({ title: "Could not load people to mention", description: describeRequestError(err, "Mentions are unavailable."), variant: "destructive" }));
    }
  }, [activeTab]);

  // ── Attachments: file, link, or both ──────────────────────────────────────
  const attachmentFileRef = useRef<HTMLInputElement | null>(null);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkName, setLinkName] = useState('');
  const [addingLink, setAddingLink] = useState(false);

  // ── Refresh task from server ──────────────────────────────────────────────
  const refreshTask = useCallback(async () => {
    if (!task) return;
    setFeedbackLoading(true);
    try {
      const updated = await tasksAPI.getById(task._id);
      setTask(updated);
      
      const feedback = await feedbackAPI.getTaskFeedback(task._id);
      setTaskFeedback(feedback);
      
      onUpdate();
    } catch (error) {
      toast({ title: "Could not refresh the task", description: describeRequestError(error, "Reopen it to see the latest."), variant: "destructive" });
    } finally {
      setFeedbackLoading(false);
    }
  }, [task, onUpdate]);

  if (!task) return null;

  const canEdit = task.assignedTo?._id === user?._id || task.assignedBy?._id === user?._id;
  const canDelete = task.assignedBy?._id === user?._id;
  const totalTimerSeconds = (task.totalTimerSeconds || 0) + (isTimerRunning ? elapsedSeconds : 0);

  const checklist = task.checklist || [];
  const completedCount = checklist.filter(i => i.completed).length;
  const checklistProgress = checklist.length > 0 ? Math.round((completedCount / checklist.length) * 100) : 0;

  // ── Attachment Handlers ───────────────────────────────────────────────────
  const uploadAttachment = async (file: File) => {
    setUploadingAttachment(true);
    setUploadProgress(0);
    try {
      await tasksAPI.uploadAttachmentFile(task._id, file, setUploadProgress);
      toast({ title: 'Attached', description: `“${file.name}” was added to this task.` });
      await refreshTask();
    } catch (error: any) {
      // The server distinguishes too-large from unsupported; say which.
      toast({
        title: 'Could not attach the file',
        description: error?.response?.data?.message || 'The upload did not complete.',
        variant: 'destructive',
      });
    } finally {
      setUploadingAttachment(false);
      setUploadProgress(0);
      // Clear the input so the same file can be retried after a failure.
      if (attachmentFileRef.current) attachmentFileRef.current.value = '';
    }
  };

  const addLink = async () => {
    const url = linkUrl.trim();
    if (!url) return;
    setAddingLink(true);
    try {
      await tasksAPI.addAttachment(task._id, { url, name: linkName.trim() || undefined });
      setLinkUrl('');
      setLinkName('');
      toast({ title: 'Attached', description: 'The link was added to this task.' });
      await refreshTask();
    } catch (error: any) {
      toast({
        title: 'Could not attach the link',
        description: error?.response?.data?.message || 'The link was not accepted.',
        variant: 'destructive',
      });
    } finally {
      setAddingLink(false);
    }
  };

  // ── Details Tab Handlers ──────────────────────────────────────────────────

  const handleSave = async () => {
    setLoading(true);
    try {
      await tasksAPI.update(task._id, editedTask as any);
      toast({ title: "Success", description: "Task updated" });
      setIsEditing(false);
      refreshTask();
    } catch (error: any) {
      toast({ title: "Error", description: error?.response?.data?.message || "Failed to update task", variant: "destructive" });
    } finally { setLoading(false); }
  };

  // Submitting the assignee's own completion claim. The backend maps a
  // 'completed' status into the 'feedback' review stage, so this hands the task
  // to the reviewer rather than closing it outright.
  const handleSubmitOwnCompletion = async () => {
    setSubmittingCompletion(true);
    try {
      const submitted = await submitWithLateReason((lateSubmissionReason) =>
        tasksAPI.updateStatus(task._id, 'review', user?._id, true,
          lateSubmissionReason ? { lateSubmissionReason } : undefined));
      if (!submitted) return;
      toast({ title: "Submitted", description: "Task sent for review." });
      setClaimsOwnCompletion(false);
      refreshTask();
    } catch (error: any) {
      toast({
        title: "Error",
        description: error?.response?.data?.message || "Failed to submit task",
        variant: "destructive",
      });
    } finally { setSubmittingCompletion(false); }
  };

  const handleDelete = async () => {
    setLoading(true);
    try {
      await tasksAPI.delete(task._id);
      toast({ title: "Success", description: "Task deleted" });
      onDelete(task._id);
      onClose();
    } catch (error: any) {
      toast({ title: "Error", description: error?.response?.data?.message || "Failed to delete task", variant: "destructive" });
    } finally { setLoading(false); setShowDeleteConfirm(false); }
  };

  const addTag = () => {
    const tag = tagInput.trim();
    if (!tag) return;
    const currentTags = editedTask.tags || [];
    if (!currentTags.includes(tag)) {
      setEditedTask({ ...editedTask, tags: [...currentTags, tag] });
    }
    setTagInput('');
  };

  const removeTag = (tag: string) => {
    setEditedTask({ ...editedTask, tags: (editedTask.tags || []).filter(t => t !== tag) });
  };

  // ── Checklist Handlers ────────────────────────────────────────────────────

  const handleAddChecklistItem = async () => {
    if (!newChecklistItem.trim()) return;
    setChecklistLoading(true);
    try {
      await tasksAPI.addChecklistItem(task._id, newChecklistItem.trim());
      setNewChecklistItem('');
      refreshTask();
    } catch (error: any) {
      toast({ title: "Error", description: "Failed to add item", variant: "destructive" });
    } finally { setChecklistLoading(false); }
  };

  const handleToggleChecklistItem = async (item: ChecklistItem) => {
    setChecklistLoading(true);
    try {
      await tasksAPI.updateChecklistItem(task._id, item._id, { completed: !item.completed });
      refreshTask();
    } catch (error: any) {
      toast({ title: "Error", description: "Failed to update item", variant: "destructive" });
    } finally { setChecklistLoading(false); }
  };

  const handleDeleteChecklistItem = async (itemId: string) => {
    setChecklistLoading(true);
    try {
      await tasksAPI.deleteChecklistItem(task._id, itemId);
      refreshTask();
    } catch (error: any) {
      toast({ title: "Could not delete the item", description: describeRequestError(error, "Failed to delete item"), variant: "destructive" });
    } finally { setChecklistLoading(false); }
  };

  // ── Timer Handlers ────────────────────────────────────────────────────────

  const handleStartTimer = async () => {
    setTimerLoading(true);
    try {
      await tasksAPI.startTimer(task._id);
      setIsTimerRunning(true);
      setElapsedSeconds(0);
      refreshTask();
    } catch (error: any) {
      toast({ title: "Error", description: error?.response?.data?.message || "Failed to start timer", variant: "destructive" });
    } finally { setTimerLoading(false); }
  };

  const handleStopTimer = async () => {
    setTimerLoading(true);
    try {
      await tasksAPI.stopTimer(task._id);
      setIsTimerRunning(false);
      setElapsedSeconds(0);
      refreshTask();
    } catch (error: any) {
      toast({ title: "Error", description: error?.response?.data?.message || "Failed to stop timer", variant: "destructive" });
    } finally { setTimerLoading(false); }
  };

  // ── Comment Handler ───────────────────────────────────────────────────────

  const handleCommentInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setNewComment(val);
    const cursor = e.target.selectionStart;
    const textUpToCursor = val.slice(0, cursor);
    const atIndex = textUpToCursor.lastIndexOf('@');
    if (atIndex !== -1 && (atIndex === 0 || /\s/.test(textUpToCursor[atIndex - 1]))) {
      const query = textUpToCursor.slice(atIndex + 1);
      if (!query.includes(' ')) {
        setMentionQuery(query);
        setMentionDropdownOpen(true);
        return;
      }
    }
    setMentionDropdownOpen(false);
    setMentionQuery(null);
  };

  const handleSelectMention = (emp: TeamMember) => {
    const cursor = commentTextareaRef.current?.selectionStart ?? newComment.length;
    const textUpToCursor = newComment.slice(0, cursor);
    const atIndex = textUpToCursor.lastIndexOf('@');
    const displayName = emp.name || `${emp.firstName} ${emp.lastName}`;
    const before = newComment.slice(0, atIndex);
    const after = newComment.slice(cursor);
    setNewComment(`${before}@${displayName} ${after}`);
    if (!mentionedUsers.find(u => u._id === emp._id)) {
      setMentionedUsers(prev => [...prev, emp]);
    }
    setMentionDropdownOpen(false);
    setMentionQuery(null);
    setTimeout(() => commentTextareaRef.current?.focus(), 0);
  };

  const handleAddComment = async () => {
    if (!newComment.trim()) return;
    setLoading(true);
    try {
      await tasksAPI.addComment(task._id, newComment, user?._id || '', mentionedUsers.map(u => u._id));
      setNewComment('');
      setMentionedUsers([]);
      refreshTask();
    } catch (error: any) {
      toast({ title: "Error", description: error?.response?.data?.message || "Failed to add comment", variant: "destructive" });
    } finally { setLoading(false); }
  };

  // ── Sub-task Handlers ─────────────────────────────────────────────────────

  const fetchSubTasks = async () => {
    if (!task) return;
    setSubTasksLoading(true);
    try {
      const data = await tasksAPI.getSubTasks(task._id);
      setSubTasks(data);
    } catch (error) {
      toast({ title: "Could not load sub-tasks", description: describeRequestError(error, "Please try again."), variant: "destructive" });
    } finally { setSubTasksLoading(false); }
  };

  const fetchTeamMembers = async () => {
    try {
      const data = await getAllTeamMembers();
      setTeamMembers(data);
    } catch (error) {
      toast({ title: "Could not load team members", description: describeRequestError(error, "The assignee list is empty."), variant: "destructive" });
    }
  };

  const handleCreateSubTask = async () => {
    if (!newSubTask.title.trim() || !newSubTask.assignedTo) {
      toast({ title: "Error", description: "Title and assignee are required", variant: "destructive" });
      return;
    }
    setSubTasksLoading(true);
    try {
      await tasksAPI.createSubTask(task._id, {
        title: newSubTask.title,
        assignedTo: newSubTask.assignedTo,
        assignedBy: user?._id || '',
        priority: newSubTask.priority,
        description: '',
        taskType: task.taskType,
      } as any);
      setNewSubTask({ title: '', assignedTo: '', priority: 'medium' });
      setShowSubTaskForm(false);
      fetchSubTasks();
      refreshTask();
      toast({ title: "Sub-task created" });
    } catch (error: any) {
      toast({ title: "Error", description: error?.response?.data?.message || "Failed to create sub-task", variant: "destructive" });
    } finally { setSubTasksLoading(false); }
  };

  // ── Timer display ─────────────────────────────────────────────────────────

  const timerDisplay = (() => {
    const s = isTimerRunning ? elapsedSeconds : 0;
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  })();

  const handleAddDelay = async () => {
    if (!delayReason.trim()) return;
    setDelayLoading(true);
    try {
      await tasksAPI.addDelay(task._id, { reason: delayReason.trim(), status: task.status });
      setDelayReason('');
      setShowDelayForm(false);
      refreshTask();
      toast({ title: "Delay recorded" });
    } catch (error: any) {
      toast({ title: "Error", description: error?.response?.data?.message || "Failed to record delay", variant: "destructive" });
    } finally { setDelayLoading(false); }
  };

  const handleUnarchive = async () => {
    setLoading(true);
    try {
      await tasksAPI.unarchive(task._id);
      toast({ title: "Success", description: "Task unarchived" });
      refreshTask();
    } catch (error: any) {
      toast({ title: "Could not unarchive", description: describeRequestError(error, "Failed to unarchive task"), variant: "destructive" });
    } finally { setLoading(false); }
  };

  // ─── Render ───────────────────────────────────────────────────────────────

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-5xl h-[92vh] flex flex-col p-0 gap-0">
        {/* Header */}
        <div className="flex items-start px-6 pt-5 pb-3 border-b gap-4">
          <div className="flex-1 min-w-0">
            {isEditing ? (
              <Input
                value={editedTask.title || ''}
                onChange={(e) => setEditedTask({ ...editedTask, title: e.target.value })}
                aria-label="Task title"
                className="text-xl font-bold h-auto py-1"
              />
            ) : (
              <DialogTitle className="text-xl font-bold leading-tight">{task.title}</DialogTitle>
            )}
            <div className="flex flex-wrap items-center gap-2 mt-2">
              <Badge className={getStatusColor(task.status)}>{task.status.replace('-', ' ')}</Badge>
              <Badge className={getPriorityColor(task.priority)}>{task.priority}</Badge>
              <Badge variant="outline" className="text-xs">{task.taskType === 'general' ? '📋 General' : '📁 Project'}</Badge>
              {task.isOverdue && <Badge variant="destructive" className="text-xs">⚠ Overdue</Badge>}
              {task.delays && task.delays.length > 0 && (
                <Badge variant="outline" className="text-xs bg-warning-subtle text-warning border-warning">
                  ⚠ Delayed x{task.delays.length}
                </Badge>
              )}
              {task.parentTask && <Badge variant="outline" className="text-xs">🌿 Sub-task</Badge>}
              {task.isArchived && <Badge className="bg-muted text-muted-foreground border-none">Archived</Badge>}
              {/* Timer dot */}
              {isTimerRunning && (
                <span className="flex items-center gap-1 text-xs text-orange-600 font-medium">
                  <span className="w-2 h-2 rounded-full bg-orange-500 animate-pulse" />
                  {timerDisplay}
                </span>
              )}
            </div>
          </div>
          <div className="flex gap-2 shrink-0">
            {canEdit && !isEditing && (
              <Button variant="outline" size="sm" onClick={() => setIsEditing(true)}>
                <Edit className="w-4 h-4 mr-1" /> Edit
              </Button>
            )}
            {canDelete && !isEditing && (
              <Button variant="outline" size="sm" onClick={() => setShowDeleteConfirm(true)} className="text-destructive hover:text-destructive">
                <Trash2 className="w-4 h-4 mr-1" /> Delete
              </Button>
            )}
            {isEditing && (
              <>
                <Button size="sm" onClick={handleSave} disabled={loading}>{loading ? 'Saving…' : 'Save'}</Button>
                <Button size="sm" variant="outline" onClick={() => setIsEditing(false)} disabled={loading}>Cancel</Button>
              </>
            )}
            {task.isArchived && !isEditing && (
              <Button size="sm" variant="default" onClick={handleUnarchive} disabled={loading}>
                <Activity className="w-4 h-4 mr-1" /> Unarchive
              </Button>
            )}
          </div>
        </div>

        {/* Delete confirm */}
        {showDeleteConfirm && (
          <div className="mx-6 mt-3 bg-error-subtle border border-error/30 rounded-lg p-3 flex items-start gap-3" role="alert">
            <AlertCircle className="w-5 h-5 text-error mt-0.5 shrink-0" />
            <div className="flex-1">
              <p className="font-medium text-error">Delete this task?</p>
              <p className="text-sm text-error mt-1">This action cannot be undone.</p>
              <div className="flex gap-2 mt-2">
                <Button size="sm" variant="destructive" onClick={handleDelete} disabled={loading}>{loading ? 'Deleting…' : 'Delete'}</Button>
                <Button size="sm" variant="outline" onClick={() => setShowDeleteConfirm(false)} disabled={loading}>Cancel</Button>
              </div>
            </div>
          </div>
        )}

        {/* Tabs */}
        <div className="flex items-center gap-1 px-6 py-2 border-b overflow-x-auto shrink-0">
          <TabButton id="details" active={activeTab} label="Details" icon={<Edit className="w-3.5 h-3.5" />} onClick={setActiveTab} />
          <TabButton id="checklist" active={activeTab} label="Checklist" icon={<CheckSquare className="w-3.5 h-3.5" />} count={checklist.length} onClick={setActiveTab} />
          <TabButton id="timer" active={activeTab} label="Timer" icon={<Timer className="w-3.5 h-3.5" />} onClick={setActiveTab} />
          <TabButton id="attachments" active={activeTab} label="Attachments" icon={<Paperclip className="w-3.5 h-3.5" />} count={task.attachments?.length} onClick={setActiveTab} />
          <TabButton id="comments" active={activeTab} label="Comments" icon={<MessageSquare className="w-3.5 h-3.5" />} count={task.comments?.length} onClick={setActiveTab} />
          <TabButton id="activity" active={activeTab} label="Activity" icon={<Activity className="w-3.5 h-3.5" />} count={task.activityLog?.length} onClick={setActiveTab} />
          <TabButton id="subtasks" active={activeTab} label="Sub-Tasks" icon={<GitBranch className="w-3.5 h-3.5" />} count={subTasks.length} onClick={setActiveTab} />
        </div>

        {/* Tab content */}
        <div className="flex-1 overflow-y-auto px-6 py-4">

          {/* ── DETAILS ─────────────────────────────────────────────────── */}
          {activeTab === 'details' && (
            <div className="space-y-5">
              {/* Description */}
              <div className="space-y-1.5">
                <Label htmlFor="tdm-description">Description</Label>
                {isEditing ? (
                  <Textarea id="tdm-description" value={editedTask.description || ''} onChange={(e) => setEditedTask({ ...editedTask, description: e.target.value })} rows={4} />
                ) : (
                  <p className="text-sm text-muted-foreground whitespace-pre-wrap">{task.description || <span className="italic">No description</span>}</p>
                )}
              </div>

              <Separator />

              {/* Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <Label className="flex items-center gap-1.5"><User className="w-3.5 h-3.5" />Assigned To</Label>
                  <p className="text-sm">{getUserDisplayName(task.assignedTo)}</p>
                </div>
                <div className="space-y-1">
                  <Label className="flex items-center gap-1.5"><User className="w-3.5 h-3.5" />Assigned By</Label>
                  <p className="text-sm">{getUserDisplayName(task.assignedBy)}</p>
                </div>
                {task.project && (
                  <div className="space-y-1">
                    <Label>Project</Label>
                    <p className="text-sm">{task.project.name}</p>
                  </div>
                )}

                <div className="space-y-1">
                  <Label htmlFor="tdm-dueDate" className="flex items-center gap-1.5"><Calendar className="w-3.5 h-3.5" />Due Date</Label>
                  {isEditing ? (
                    <Input id="tdm-dueDate" type="date" value={editedTask.dueDate ? toDateInputValue(editedTask.dueDate) : ''} onChange={(e) => setEditedTask({ ...editedTask, dueDate: e.target.value })} />
                  ) : (
                    <p className="text-sm">{task.dueDate ? formatDate(task.dueDate) : 'Not set'}</p>
                  )}
                </div>

                <div className="space-y-1">
                  <Label htmlFor="tdm-assignDate" className="flex items-center gap-1.5"><Calendar className="w-3.5 h-3.5" />Assign Date</Label>
                  {isEditing ? (
                    <Input id="tdm-assignDate" type="date" value={editedTask.assignDate ? toDateInputValue(editedTask.assignDate) : ''} onChange={(e) => setEditedTask({ ...editedTask, assignDate: e.target.value })} />
                  ) : (
                    <p className="text-sm">{task.assignDate ? formatDate(task.assignDate) : 'Not set'}</p>
                  )}
                </div>

                <div className="space-y-1">
                  <Label htmlFor="tdm-estimatedHours" className="flex items-center gap-1.5"><Clock className="w-3.5 h-3.5" />Estimated Hours</Label>
                  {isEditing ? (
                    <Input id="tdm-estimatedHours" type="number" value={editedTask.estimatedHours || ''} onChange={(e) => setEditedTask({ ...editedTask, estimatedHours: parseFloat(e.target.value) })} min="0" step="0.5" />
                  ) : (
                    <p className="text-sm">{task.estimatedHours ? `${task.estimatedHours}h` : 'Not set'}</p>
                  )}
                </div>

                <div className="space-y-1">
                  <Label htmlFor="tdm-actualHours" className="flex items-center gap-1.5"><Clock className="w-3.5 h-3.5" />Actual Hours</Label>
                  {isEditing ? (
                    <Input id="tdm-actualHours" type="number" value={editedTask.actualHours || ''} onChange={(e) => setEditedTask({ ...editedTask, actualHours: parseFloat(e.target.value) })} min="0" step="0.5" />
                  ) : (
                    <p className="text-sm">{task.actualHours ? `${task.actualHours}h` : 'Not set'}</p>
                  )}
                </div>

                {isEditing ? (
                  <>
                    <div className="space-y-1">
                      <Label htmlFor="tdm-status">Status</Label>
                      {/* An edit moves work between the working states only. Submitting
                          is the assignee's "Submit for Review"; completion is the
                          reviewer's approval. */}
                      {task.status === 'todo' || task.status === 'in-progress' ? (
                        <Select value={editedTask.status} onValueChange={(v) => setEditedTask({ ...editedTask, status: v as Task['status'] })}>
                          <SelectTrigger id="tdm-status"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="todo">To Do</SelectItem>
                            <SelectItem value="in-progress">In Progress</SelectItem>
                          </SelectContent>
                        </Select>
                      ) : (
                        <p className="text-sm text-muted-foreground capitalize">{task.status.replace('-', ' ')}</p>
                      )}
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="tdm-priority">Priority</Label>
                      <Select value={editedTask.priority} onValueChange={(v) => setEditedTask({ ...editedTask, priority: v as Task['priority'] })}>
                        <SelectTrigger id="tdm-priority"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="low">Low</SelectItem>
                          <SelectItem value="medium">Medium</SelectItem>
                          <SelectItem value="high">High</SelectItem>
                          <SelectItem value="critical">Critical</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </>
                ) : (
                   <div className="space-y-1">
                      <Label>Timeline</Label>
                      <div className="flex flex-col gap-1 text-xs text-muted-foreground">
                        <span className="flex items-center gap-1"><Calendar className="w-3 h-3" /> Assigned: {task.assignedAt ? formatDateTime(task.assignedAt) : 'N/A'}</span>
                        <span>Created: {formatDateTime(task.createdAt)}</span>
                        <span>Updated: {formatDateTime(task.updatedAt)}</span>
                      </div>
                   </div>
                )}
              </div>

              <Separator />

              {/* Tags */}
              <div className="space-y-2">
                <Label className="flex items-center gap-1.5"><Tag className="w-3.5 h-3.5" />Tags</Label>
                <div className="flex flex-wrap gap-2">
                  {(isEditing ? editedTask.tags : task.tags)?.map(tag => (
                    <Badge key={tag} variant="secondary" className="gap-1">
                      #{tag}
                      {isEditing && (
                        <button type="button" onClick={() => removeTag(tag)} className="ml-1 hover:text-destructive" aria-label={`Remove tag ${tag}`}>
                          <X className="w-3 h-3" aria-hidden="true" />
                        </button>
                      )}
                    </Badge>
                  ))}
                  {(!isEditing && (!task.tags || task.tags.length === 0)) && (
                    <p className="text-sm text-muted-foreground italic">No tags</p>
                  )}
                </div>
                {isEditing && (
                  <div className="flex gap-2">
                    <Input
                      placeholder="Add tag..."
                      aria-label="Add a tag"
                      value={tagInput}
                      onChange={(e) => setTagInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } }}
                      className="max-w-xs"
                    />
                    <Button variant="outline" size="sm" onClick={addTag} type="button">Add</Button>
                  </div>
                )}
              </div>

              <Separator />

              {/* Rework notice — what the reviewer sent it back for. */}
              {task.review?.decision === 'rework' && task.review.reason && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 dark:border-red-900 dark:bg-red-950/30">
                  <p className="text-xs font-semibold uppercase text-red-700 dark:text-red-300">
                    Rework requested
                  </p>
                  <p className="mt-1 text-sm text-red-900 dark:text-red-200">{task.review.reason}</p>
                </div>
              )}

              {/* Assignee's own completion attestation. Only the assigned team
                  member sees it — the server rejects the claim from anyone else. */}
              {task.assignedTo?._id === user?._id
                && task.status !== 'review'
                && task.status !== 'feedback'
                && task.status !== 'completed' && (
                <div className="space-y-3 rounded-lg border p-4">
                  <div className="flex items-start gap-2.5">
                    <Checkbox
                      id="completedFromMySide"
                      checked={claimsOwnCompletion}
                      onCheckedChange={(v) => setClaimsOwnCompletion(v === true)}
                      className="mt-0.5"
                    />
                    <div className="space-y-1 leading-none">
                      <Label htmlFor="completedFromMySide" className="cursor-pointer font-semibold">
                        Completed from my side
                      </Label>
                      <p className="text-xs text-muted-foreground">
                        Confirms your part of the work is finished and hands the task to your
                        reviewer. They will approve it with a rating or send it back for rework.
                      </p>
                    </div>
                  </div>
                  {claimsOwnCompletion && (
                    <Button
                      size="sm"
                      onClick={handleSubmitOwnCompletion}
                      disabled={submittingCompletion}
                      className="w-full"
                    >
                      {submittingCompletion
                        ? <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        : <BadgeCheck className="mr-2 h-4 w-4" />}
                      Submit for Review
                    </Button>
                  )}
                </div>
              )}

              {/* Delay Section */}
              <div className="space-y-4 pt-2">
                <div className="flex items-center justify-between">
                  <Label className="flex items-center gap-1.5 font-bold p-1 px-3 bg-orange-50 dark:bg-orange-900/20 text-orange-700 dark:text-orange-300 rounded-md">
                    <OctagonAlert className="w-3.5 h-3.5" /> Delay Log
                  </Label>
                  {canEdit && task.status !== 'completed' && (
                    <Button 
                      variant="ghost" 
                      size="sm" 
                      onClick={() => setShowDelayForm(!showDelayForm)}
                      className="text-xs h-7 gap-1.5 text-warning hover:text-warning hover:bg-warning-subtle"
                    >
                      {showDelayForm ? <X className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                      {showDelayForm ? 'Cancel' : 'Record Delay'}
                    </Button>
                  )}
                </div>

                {showDelayForm && (
                  <div className="p-4 border border-warning/30 rounded-lg bg-warning-subtle space-y-3 animate-in fade-in slide-in-from-top-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="delayReason" className="text-xs font-semibold uppercase text-warning">Reason for Delay (State: {task.status})</Label>
                      <Textarea 
                        id="delayReason"
                        placeholder="Explain why the task is delayed in this state..."
                        value={delayReason}
                        onChange={(e) => setDelayReason(e.target.value)}
                        className="bg-card border-warning/30 focus-visible:ring-warning min-h-[80px]"
                      />
                    </div>
                    <Button 
                      size="sm" 
                      onClick={handleAddDelay} 
                      disabled={delayLoading || !delayReason.trim()}
                      className="bg-orange-600 hover:bg-orange-700 text-white w-full"
                    >
                      {delayLoading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <BadgeCheck className="w-4 h-4 mr-2" />}
                      Record Delay for "{task.status}"
                    </Button>
                  </div>
                )}

                {task.delays && task.delays.length > 0 ? (
                  <div className="space-y-3 border-l-2 border-warning/30 pl-4 ml-1">
                    {task.delays.map((delay, index) => (
                      <div key={index} className="relative">
                        <div className="absolute -left-[1.35rem] top-1 w-2.5 h-2.5 rounded-full bg-warning border-2 border-background shadow-sm" />
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <Badge variant="secondary" className="text-[10px] h-4 font-bold bg-warning-subtle text-warning border-warning uppercase">
                              {delay.status}
                            </Badge>
                            <span className="text-[10px] text-muted-foreground">
                              {formatDateTime(delay.timestamp)}
                            </span>
                          </div>
                          <p className="text-sm font-medium text-foreground leading-relaxed whitespace-pre-wrap">
                            {delay.reason}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground italic text-center py-4 border border-dashed rounded-lg">
                    No delays have been recorded for this task.
                  </p>
                )}
              </div>

              <Separator />

              {/* Feedback Section */}
              <div className="space-y-4 pt-2">
                <div className="flex items-center justify-between">
                  <Label className="flex items-center gap-1.5 font-bold p-1 px-3 bg-indigo-50 dark:bg-indigo-900/20 text-indigo-700 dark:text-indigo-300 rounded-md">
                    <Sparkles className="w-3.5 h-3.5" /> Task Feedback
                  </Label>
                  {task.assignedBy?._id === user?._id && task.status === 'completed' && (
                    <Button 
                      variant="ghost" 
                      size="sm" 
                      onClick={() => setShowFeedbackModal(true)}
                      className="text-xs h-7 gap-1.5 text-primary hover:text-primary hover:bg-accent"
                    >
                      {taskFeedback.length > 0 ? <Edit className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                      {taskFeedback.length > 0 ? 'Edit Feedback' : 'Give Feedback'}
                    </Button>
                  )}
                </div>

                {feedbackLoading ? (
                  <div className="flex justify-center py-4"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>
                ) : taskFeedback.length > 0 ? (
                  <div className="space-y-3">
                    {taskFeedback.map((fb) => (
                      <div key={fb._id} className="p-3 rounded-lg bg-muted/30 border border-muted relative overflow-hidden">
                        <div className="absolute top-0 left-0 w-1 h-full bg-indigo-500" />
                        <div className="flex justify-between items-start mb-2">
                          <div className="flex gap-0.5">
                            {[1, 2, 3, 4, 5].map((star) => (
                              <Star
                                key={star}
                                className={cn(
                                  "w-3.5 h-3.5",
                                  fb.rating >= star ? "fill-yellow-400 text-yellow-400" : "text-muted-foreground/30"
                                )}
                              />
                            ))}
                          </div>
                          <span className="text-[10px] text-muted-foreground uppercase font-semibold">
                            {fb.type}
                          </span>
                        </div>
                        <p className="text-sm italic text-foreground mb-3 font-medium">
                          "{fb.comment || 'No comment provided'}"
                        </p>
                        <div className="flex items-center justify-between text-[10px] text-muted-foreground border-t pt-2 border-muted">
                          <span className="flex items-center gap-1">
                            <User className="w-2.5 h-2.5" /> {getUserDisplayName(fb.userId)}
                          </span>
                          <span className="flex items-center gap-1">
                            <Calendar className="w-2.5 h-2.5" /> {formatDate(fb.createdAt)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground italic text-center py-4 border border-dashed rounded-lg bg-muted/10">
                    No feedback has been recorded for this task yet.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* ── CHECKLIST ───────────────────────────────────────────────── */}
          {activeTab === 'checklist' && (
            <div className="space-y-4">
              {checklist.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">{completedCount} of {checklist.length} completed</span>
                    <span className="font-medium">{checklistProgress}%</span>
                  </div>
                  <Progress value={checklistProgress} className="h-2" />
                </div>
              )}

              <div className="space-y-2">
                {checklist.length === 0 && (
                   <p className="text-sm text-muted-foreground text-center py-8 italic">No checklist items yet. Add one below.</p>
                )}
                {checklist.map((item) => (
                  <div key={item._id} className="flex items-center gap-3 group p-2 rounded-lg hover:bg-muted/50 transition-colors">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={!!item.completed}
                      aria-label={item.title}
                      onClick={() => handleToggleChecklistItem(item)}
                      disabled={checklistLoading}
                      className="shrink-0 text-primary hover:scale-110 transition-transform"
                    >
                      {item.completed
                        ? <CheckSquare className="w-5 h-5 text-green-600" />
                        : <Square className="w-5 h-5 text-muted-foreground" />}
                    </button>
                    <span className={`flex-1 text-sm ${item.completed ? 'line-through text-muted-foreground' : ''}`}>
                      {item.title}
                    </span>
                    {item.completed && item.completedBy && (
                       <span className="text-xs text-muted-foreground hidden group-hover:block">
                         by {getUserDisplayName(item.completedBy)}
                       </span>
                    )}
                    <button
                      type="button"
                      aria-label={`Delete checklist item ${item.title}`}
                      onClick={async () => {
                        const ok = await confirm({
                          title: 'Delete this checklist item?',
                          description: `"${item.title}" is removed from the task.`,
                          confirmLabel: 'Delete',
                          destructive: true,
                        });
                        if (ok) handleDeleteChecklistItem(item._id);
                      }}
                      disabled={checklistLoading}
                      className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity text-muted-foreground hover:text-destructive"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>

              {canEdit && (
                <div className="flex gap-2 pt-2">
                  <Input
                    placeholder="Add checklist item…"
                    aria-label="New checklist item"
                    value={newChecklistItem}
                    onChange={(e) => setNewChecklistItem(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAddChecklistItem(); } }}
                    disabled={checklistLoading}
                  />
                  <Button onClick={handleAddChecklistItem} disabled={checklistLoading || !newChecklistItem.trim()} size="sm" aria-label="Add checklist item">
                    {checklistLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* ── TIMER ───────────────────────────────────────────────────── */}
          {activeTab === 'timer' && (
            <div className="space-y-6">
              {/* Current session */}
              <div className="flex flex-col items-center justify-center py-6 gap-4 rounded-xl border bg-muted/30">
                <div className={`text-5xl font-mono font-bold tabular-nums ${isTimerRunning ? 'text-orange-500' : 'text-foreground'}`}>
                  {timerDisplay}
                </div>
                {isTimerRunning && (
                  <p className="text-xs text-muted-foreground">Session in progress</p>
                )}
                {canEdit && (
                  <div className="flex gap-3">
                    {!isTimerRunning ? (
                      <Button onClick={handleStartTimer} disabled={timerLoading} className="gap-2">
                        {timerLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />} Start Timer
                      </Button>
                    ) : (
                      <Button onClick={handleStopTimer} disabled={timerLoading} variant="destructive" className="gap-2">
                        {timerLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <StopCircle className="w-4 h-4" />} Stop Timer
                      </Button>
                    )}
                  </div>
                )}
              </div>

              {/* Total */}
              <div className="flex items-center gap-3 p-3 rounded-lg border">
                <Clock className="w-5 h-5 text-muted-foreground" />
                <div>
                  <p className="text-xs text-muted-foreground uppercase tracking-wide">Total Logged Time</p>
                  <p className="text-lg font-semibold">{formatDuration(totalTimerSeconds)}</p>
                </div>
              </div>

              {/* Sessions */}
              {(task.timerSessions || []).length > 0 && (
                <div className="space-y-2">
                  <Label className="text-xs uppercase tracking-wide text-muted-foreground">Session History</Label>
                  <div className="space-y-2">
                    {[...(task.timerSessions || [])].reverse().map((session) => (
                      <div key={session._id} className="flex items-center justify-between p-2.5 rounded-lg border bg-muted/20 text-sm">
                        <div>
                          <p className="font-medium">{formatDuration(session.durationSeconds || 0)}</p>
                          <p className="text-xs text-muted-foreground">
                            {formatDateTime(session.startedAt)} → {session.endedAt ? formatDateTime(session.endedAt) : '...'}
                          </p>
                        </div>
                        <span className="text-xs text-muted-foreground">{getUserDisplayName(session.user)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {(task.timerSessions || []).length === 0 && (
                <p className="text-sm text-muted-foreground text-center italic py-4">No sessions logged yet.</p>
              )}
            </div>
          )}

          {/* ── ATTACHMENTS ─────────────────────────────────────────────── */}
          {activeTab === 'attachments' && (
            <div className="space-y-3">
              {/* The panel was read-only: there was no way to submit a task's
                  output at all, by file or by link. A task may carry either or
                  both. */}
              {canEdit && (
                <div className="rounded-lg border border-dashed p-3 space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="tdm-attachment-file" className="text-xs font-semibold">Upload a file</Label>
                    <input
                      id="tdm-attachment-file"
                      ref={attachmentFileRef}
                      type="file"
                      className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-sm file:font-medium hover:file:bg-muted/70"
                      disabled={uploadingAttachment}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) uploadAttachment(file);
                      }}
                    />
                    <p className="text-xs text-muted-foreground">
                      PDF, ZIP, Word, Excel, PowerPoint, images, CSV or text — up to 25MB.
                    </p>
                  </div>

                  <Separator />

                  <div className="space-y-1.5">
                    <Label htmlFor="tdm-link-url" className="text-xs font-semibold">Or attach a link</Label>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Input
                        id="tdm-link-url"
                        value={linkUrl}
                        onChange={(e) => setLinkUrl(e.target.value)}
                        placeholder="https://…  (drive, repository, deployed page)"
                        className="flex-1"
                        disabled={addingLink}
                      />
                      <Input
                        value={linkName}
                        onChange={(e) => setLinkName(e.target.value)}
                        placeholder="Label (optional)"
                        aria-label="Link label"
                        className="sm:w-44"
                        disabled={addingLink}
                      />
                      <Button onClick={addLink} disabled={addingLink || !linkUrl.trim()}>
                        {addingLink ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Attach'}
                      </Button>
                    </div>
                  </div>

                  {uploadingAttachment && (
                    <div className="space-y-1">
                      <Progress value={uploadProgress} className="h-1" />
                      <p className="text-xs text-muted-foreground">Uploading… {uploadProgress}%</p>
                    </div>
                  )}
                </div>
              )}

              {(!task.attachments || task.attachments.length === 0) && (
                <p className="text-sm text-muted-foreground text-center py-8 italic">No attachments yet.</p>
              )}
              {(task.attachments || []).map((att) => {
                const isLink = att.kind === 'link';
                const ext = att.name.split('.').pop()?.toLowerCase() || '';
                const isImage = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg'].includes(ext);
                return (
                  <div key={att._id} className="flex items-center gap-3 p-3 rounded-lg border hover:bg-muted/30 group transition-colors">
                    <div className="w-10 h-10 rounded-lg bg-muted flex items-center justify-center text-lg shrink-0">
                      {isLink ? '🔗' : isImage ? '🖼' : ext === 'pdf' ? '📄' : ext === 'zip' ? '🗜' : '📎'}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{att.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {describeAttachment(att)} • {getUserDisplayName(att.uploadedBy)} • {formatDate(att.uploadedAt)}
                      </p>
                    </div>
                    <div className="flex gap-1 shrink-0">
                      {/* A link is followed, not downloaded — `download` on a
                          cross-origin href is ignored anyway and only makes the
                          control lie about what it does. */}
                      {isLink ? (
                        safeHref(att.url) && (
                          <Button variant="ghost" size="sm" asChild>
                            <a
                              href={safeHref(att.url)}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={`Open ${att.name}`}
                            >
                              <ExternalLink className="w-4 h-4" />
                            </a>
                          </Button>
                        )
                      ) : (
                        // The download route needs the bearer token, which a plain
                        // link cannot carry, so the file comes through the API client.
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Download ${att.name}`}
                          disabled={downloadingId === att._id}
                          onClick={async () => {
                            setDownloadingId(att._id ?? null);
                            try {
                              await tasksAPI.downloadAttachment(att.url, att.name);
                            } catch (error) {
                              toast({
                                title: "Could not download",
                                description: describeRequestError(error, "Failed to download the attachment"),
                                variant: "destructive",
                              });
                            } finally {
                              setDownloadingId(null);
                            }
                          }}
                        >
                          {downloadingId === att._id
                            ? <Loader2 className="w-4 h-4 animate-spin" />
                            : <Download className="w-4 h-4" />}
                        </Button>
                      )}
                      {canEdit && (
                        <Button variant="ghost" size="sm" aria-label={`Delete ${att.name}`} className="text-destructive opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={async () => {
                          const ok = await confirm({
                            title: 'Delete this attachment?',
                            description: `"${att.name}" is removed from the task for everyone.`,
                            confirmLabel: 'Delete',
                            destructive: true,
                          });
                          if (!ok) return;
                          try {
                            await tasksAPI.deleteAttachment(task._id, att._id!);
                            refreshTask();
                          } catch (error) {
                            toast({ title: "Could not delete the attachment", description: describeRequestError(error, "Failed to delete attachment"), variant: "destructive" });
                          }
                        }}>
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* ── COMMENTS ────────────────────────────────────────────────── */}
          {activeTab === 'comments' && (
            <div className="space-y-4">
              <div className="space-y-3">
                {(!task.comments || task.comments.length === 0) && (
                  <p className="text-sm text-muted-foreground text-center py-6 italic">No comments yet. Be the first to comment.</p>
                )}
                {(task.comments || []).map((c) => (
                  <div key={c._id || c.createdAt} className="flex gap-3">
                    <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center text-xs font-bold text-primary shrink-0">
                      {getUserDisplayName(c.user).charAt(0).toUpperCase()}
                    </div>
                    <div className="flex-1 bg-muted/40 rounded-xl px-4 py-2.5">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="text-sm font-semibold">{getUserDisplayName(c.user)}</span>
                        <span className="text-xs text-muted-foreground">{formatDateTime(c.createdAt)}</span>
                      </div>
                      <p className="text-sm whitespace-pre-wrap">{c.comment}</p>
                    </div>
                  </div>
                ))}
              </div>
              <Separator />
              <div className="flex gap-3 pt-1">
                <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center text-xs font-bold text-primary shrink-0">
                  {user?.name?.charAt(0).toUpperCase() || 'Y'}
                </div>
                <div className="flex-1 space-y-2">
                  <div className="relative">
                    <Textarea
                      ref={commentTextareaRef}
                      placeholder="Write a comment… use @ to mention someone"
                      aria-label="Comment"
                      value={newComment}
                      onChange={handleCommentInput}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') { setMentionDropdownOpen(false); setMentionQuery(null); }
                      }}
                      rows={3}
                    />
                    {mentionDropdownOpen && (() => {
                      const filtered = allTeamMembers.filter(emp => {
                        const name = (emp.name || `${emp.firstName} ${emp.lastName}`).toLowerCase();
                        return name.includes((mentionQuery || '').toLowerCase());
                      }).slice(0, 6);
                      return filtered.length > 0 ? (
                        <div className="absolute z-50 bottom-full mb-1 left-0 w-64 bg-popover border rounded-lg shadow-lg overflow-hidden">
                          {filtered.map(emp => (
                            <button
                              key={emp._id}
                              type="button"
                              onMouseDown={(e) => { e.preventDefault(); handleSelectMention(emp); }}
                              className="w-full text-left px-3 py-2 text-sm hover:bg-muted flex items-center gap-2"
                            >
                              <span className="w-6 h-6 rounded-full bg-primary/10 flex items-center justify-center text-xs font-bold text-primary shrink-0">
                                {(emp.name || emp.firstName).charAt(0).toUpperCase()}
                              </span>
                              {emp.name || `${emp.firstName} ${emp.lastName}`}
                            </button>
                          ))}
                        </div>
                      ) : null;
                    })()}
                  </div>
                  {mentionedUsers.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {mentionedUsers.map(u => (
                        <span key={u._id} className="inline-flex items-center gap-1 text-xs bg-primary/10 text-primary rounded-full px-2 py-0.5">
                          @{u.name || `${u.firstName} ${u.lastName}`}
                          <button type="button" aria-label={`Remove mention of ${u.name || `${u.firstName} ${u.lastName}`}`} onClick={() => setMentionedUsers(prev => prev.filter(m => m._id !== u._id))}>
                            <X className="w-3 h-3" aria-hidden="true" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  <Button size="sm" onClick={handleAddComment} disabled={loading || !newComment.trim()} className="gap-2">
                    <Send className="w-4 h-4" /> Comment
                  </Button>
                </div>
              </div>
            </div>
          )}

          {/* ── ACTIVITY ────────────────────────────────────────────────── */}
          {activeTab === 'activity' && (
            <div className="space-y-2">
              {(!task.activityLog || task.activityLog.length === 0) && (
                <p className="text-sm text-muted-foreground text-center py-8 italic">No activity yet.</p>
              )}
              <div className="relative">
                {([...(task.activityLog || [])].reverse()).map((entry, idx) => (
                  <div key={entry._id || idx} className="flex gap-3 pb-4">
                    <div className="flex flex-col items-center">
                      <span className="w-7 h-7 rounded-full bg-muted flex items-center justify-center text-sm shrink-0">
                        {getActivityIcon(entry.action)}
                      </span>
                      {idx < (task.activityLog?.length ?? 0) - 1 && <div className="w-0.5 flex-1 bg-border mt-1" />}
                    </div>
                    <div className="flex-1 pt-1 pb-2">
                      <p className="text-sm">{entry.description}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {getUserDisplayName(entry.user)} · {formatDateTime(entry.timestamp)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ── SUB-TASKS ───────────────────────────────────────────────── */}
          {activeTab === 'subtasks' && (
            <div className="space-y-4">
              {canEdit && (
                <Button size="sm" variant="outline" onClick={() => setShowSubTaskForm(!showSubTaskForm)} className="gap-2">
                  <Plus className="w-4 h-4" />
                  {showSubTaskForm ? 'Cancel' : 'Create Sub-Task'}
                </Button>
              )}

              {showSubTaskForm && (
                <div className="p-4 border rounded-xl space-y-3 bg-muted/30">
                  <Input
                    placeholder="Sub-task title…"
                    aria-label="Sub-task title"
                    value={newSubTask.title}
                    onChange={(e) => setNewSubTask({ ...newSubTask, title: e.target.value })}
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Select value={newSubTask.assignedTo} onValueChange={(v) => setNewSubTask({ ...newSubTask, assignedTo: v })}>
                      <SelectTrigger aria-label="Sub-task assignee"><SelectValue placeholder="Assign to…" /></SelectTrigger>
                      <SelectContent>
                        {teamMembers.map(emp => (
                          <SelectItem key={emp._id} value={emp._id}>
                            {emp.name || `${emp.firstName} ${emp.lastName}`}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Select value={newSubTask.priority} onValueChange={(v) => setNewSubTask({ ...newSubTask, priority: v as Task['priority'] })}>
                      <SelectTrigger aria-label="Sub-task priority"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="low">Low</SelectItem>
                        <SelectItem value="medium">Medium</SelectItem>
                        <SelectItem value="high">High</SelectItem>
                        <SelectItem value="critical">Critical</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={handleCreateSubTask} disabled={subTasksLoading} className="gap-2">
                      {subTasksLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />} Create
                    </Button>
                  </div>
                </div>
              )}

              {subTasksLoading && !showSubTaskForm && (
                <div className="flex justify-center py-6"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
              )}

              {!subTasksLoading && subTasks.length === 0 && (
                <p className="text-sm text-muted-foreground text-center py-6 italic">No sub-tasks yet.</p>
              )}

              <div className="space-y-2">
                {subTasks.map((st) => (
                  <div key={st._id} className="flex items-center gap-3 p-3 rounded-lg border hover:bg-muted/30 transition-colors">
                    <GitBranch className="w-4 h-4 text-muted-foreground shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{st.title}</p>
                      <p className="text-xs text-muted-foreground">{getUserDisplayName(st.assignedTo)}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Badge className={getPriorityColor(st.priority)} >{st.priority}</Badge>
                      <Badge className={getStatusColor(st.status)}>{st.status.replace('-', ' ')}</Badge>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3 border-t flex justify-end">
          <Button variant="outline" onClick={onClose}>Close</Button>
        </div>
      </DialogContent>

      <TaskFeedbackModal
        taskId={task._id}
        taskTitle={task.title}
        open={showFeedbackModal}
        required={task.assignedBy?._id === user?._id && task.status === 'completed' && taskFeedback.length === 0}
        onClose={() => setShowFeedbackModal(false)}
        onSuccess={() => {
          refreshTask();
          if (onUpdate) onUpdate();
        }}
      />
      {lateReasonDialog}
    </Dialog>
  );
}
