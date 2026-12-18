"use client";

import React, {
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowUpDown,
  Calendar,
  CheckCircle2,
  Eye,
  Folder,
  GripVertical,
  Inbox,
  LayoutGrid,
  List,
  ListChecks,
  ListTodo,
  Loader2,
  MessageSquare,
  Paperclip,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Timer,
  X,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { SubmitButton } from '@/components/ui/submit-button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { toast } from '@/components/ui/use-toast';
import { cn } from '@/lib/utils';
import { daysUntilDue, isTaskOverdue } from '@/lib/taskDueDate';
import { formatDate } from '@/lib/format';
import { useTaskStats, type TaskStatsParams } from '@/hooks/useTaskStats';

import { useAuth } from '@/contexts/AuthContext';
import { usePermissions } from '@/contexts/PermissionContext';
import tasksAPI, { Task } from '@/lib/api/tasksAPI';

import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import { StatsCard } from '@/components/shared/StatsCard';
import EmptyState from '@/components/shared/EmptyState';
import SkeletonLoader from '@/components/shared/SkeletonLoader';
import TaskDetailModal from '@/components/TaskDetailModal';
import TaskFeedbackModal from '@/components/TaskFeedbackModal';
import { useLateSubmission } from '@/components/tasks/useLateSubmission';
import { useTaskEvents } from '@/components/tasks/useTaskEvents';

// ─── Domain constants ─────────────────────────────────────────────────────────

type TaskStatus = Task['status'];
type TaskPriority = Task['priority'];
type ViewMode = 'board' | 'list';
type Scope = 'me' | 'by-me' | 'review' | 'all';
type SortField = 'dueDate' | 'priority' | 'created' | 'updated' | 'title';
type SortDir = 'asc' | 'desc';

/** The board reads left to right as the real lifecycle of a task. */
const STATUS_ORDER: TaskStatus[] = ['todo', 'in-progress', 'review', 'feedback', 'completed'];

const STATUS_META: Record<TaskStatus, {
  label: string;
  /** Badge colours — token-based, so both themes stay legible. */
  badge: string;
  /** The rail across the top of a board column. */
  rail: string;
  icon: React.ComponentType<{ className?: string }>;
}> = {
  'todo': {
    label: 'To Do',
    badge: 'bg-muted text-muted-foreground',
    rail: 'bg-muted-foreground/40',
    icon: Inbox,
  },
  'in-progress': {
    label: 'In Progress',
    badge: 'bg-info-subtle text-blue-700 dark:text-blue-300',
    rail: 'bg-blue-500',
    icon: PlayCircle,
  },
  'review': {
    label: 'In Review',
    badge: 'bg-warning-subtle text-amber-700 dark:text-amber-300',
    rail: 'bg-amber-500',
    icon: Eye,
  },
  'feedback': {
    label: 'Feedback',
    badge: 'bg-purple-500/10 text-purple-700 dark:text-purple-300',
    rail: 'bg-purple-500',
    icon: MessageSquare,
  },
  'completed': {
    label: 'Completed',
    badge: 'bg-success-subtle text-green-700 dark:text-green-300',
    rail: 'bg-green-500',
    icon: CheckCircle2,
  },
};

const PRIORITY_META: Record<TaskPriority, { label: string; badge: string; dot: string; rank: number }> = {
  critical: { label: 'Critical', badge: 'bg-error-subtle text-red-700 dark:text-red-300', dot: 'bg-red-500', rank: 0 },
  high: { label: 'High', badge: 'bg-warning-subtle text-amber-700 dark:text-amber-300', dot: 'bg-amber-500', rank: 1 },
  medium: { label: 'Medium', badge: 'bg-info-subtle text-blue-700 dark:text-blue-300', dot: 'bg-blue-500', rank: 2 },
  low: { label: 'Low', badge: 'bg-muted text-muted-foreground', dot: 'bg-muted-foreground/50', rank: 3 },
};

const SORT_LABELS: Record<SortField, string> = {
  dueDate: 'Due date',
  priority: 'Priority',
  created: 'Created',
  updated: 'Last updated',
  title: 'Title',
};

/** Deadlines and names read best ascending; recency reads newest-first. */
const DEFAULT_DIR: Record<SortField, SortDir> = {
  dueDate: 'asc',
  priority: 'asc',
  created: 'desc',
  updated: 'desc',
  title: 'asc',
};

/** The server caps a page at 50; ask for more, and page through the rest. */
const PAGE_SIZE = 100;

// ─── Helpers ──────────────────────────────────────────────────────────────────

type Person = { _id?: string; name?: string; firstName?: string; lastName?: string } | null | undefined;

const displayName = (person: Person): string => {
  if (!person) return 'Unassigned';
  if (person.name?.trim()) return person.name.trim();
  const full = `${person.firstName ?? ''} ${person.lastName ?? ''}`.trim();
  return full || 'Unassigned';
};

const initials = (name: string): string =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]!.toUpperCase()).join('') || '?';

const reviewerId = (task: Task): string | undefined =>
  typeof task.reviewer === 'string' ? task.reviewer : task.reviewer?._id;

type DueTone = 'overdue' | 'soon' | 'later' | 'done';

/** Turns a raw due date into the thing a person actually wants to read. */
const describeDue = (task: Task): { label: string; tone: DueTone; title: string } | null => {
  if (!task.dueDate) return null;
  const title = formatDate(task.dueDate, 'weekday');
  if (task.status === 'completed') return { label: formatDate(task.dueDate, 'dayMonth'), tone: 'done', title };

  const days = daysUntilDue(task.dueDate);
  if (days < 0) return { label: days === -1 ? 'Overdue by 1 day' : `Overdue by ${-days} days`, tone: 'overdue', title };
  if (days === 0) return { label: 'Due today', tone: 'soon', title };
  if (days === 1) return { label: 'Due tomorrow', tone: 'soon', title };
  if (days <= 7) return { label: `Due in ${days} days`, tone: 'later', title };
  return { label: formatDate(task.dueDate, 'dayMonth'), tone: 'later', title };
};

const DUE_TONE_CLASS: Record<DueTone, string> = {
  overdue: 'text-red-600 dark:text-red-400 font-medium',
  soon: 'text-amber-600 dark:text-amber-400 font-medium',
  later: 'text-muted-foreground',
  done: 'text-muted-foreground line-through',
};

const isOverdue = (task: Task): boolean => isTaskOverdue(task);

const dedupeById = (list: Task[]): Task[] => {
  const seen = new Map<string, Task>();
  list.forEach((task) => seen.set(task._id, task));
  return Array.from(seen.values());
};

const errorMessage = (error: unknown, fallback: string): string => {
  const err = error as { response?: { data?: { message?: string; error?: string } }; message?: string };
  return err?.response?.data?.message || err?.response?.data?.error || err?.message || fallback;
};

// ─── Presentational pieces ────────────────────────────────────────────────────

const StatusBadge: React.FC<{ status: TaskStatus }> = ({ status }) => (
  <span className={cn(
    'inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium',
    STATUS_META[status].badge,
  )}>
    {STATUS_META[status].label}
  </span>
);

const PriorityBadge: React.FC<{ priority: TaskPriority }> = ({ priority }) => (
  <span className={cn(
    'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium',
    PRIORITY_META[priority].badge,
  )}>
    <span className={cn('h-1.5 w-1.5 rounded-full', PRIORITY_META[priority].dot)} aria-hidden="true" />
    {PRIORITY_META[priority].label}
  </span>
);

const AssigneeChip: React.FC<{ person: Person; className?: string }> = ({ person, className }) => {
  const name = displayName(person);
  return (
    <span className={cn('flex min-w-0 items-center gap-1.5', className)} title={name}>
      <span
        className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-primary/10 text-[9px] font-semibold text-primary"
        aria-hidden="true"
      >
        {initials(name)}
      </span>
      <span className="truncate text-xs text-muted-foreground">{name}</span>
    </span>
  );
};

/** The inline status control — the keyboard-accessible counterpart to dragging. */
const StatusPicker: React.FC<{
  task: Task;
  pending: boolean;
  onChange: (status: TaskStatus) => void;
  className?: string;
}> = ({ task, pending, onChange, className }) => (
  <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
    <Select value={task.status} onValueChange={(value) => onChange(value as TaskStatus)} disabled={pending}>
      <SelectTrigger className={cn('h-8 text-xs', className)} aria-label={`Status of ${task.title}`}>
        {pending ? (
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            Saving…
          </span>
        ) : (
          <SelectValue />
        )}
      </SelectTrigger>
      <SelectContent>
        {STATUS_ORDER.map((status) => (
          <SelectItem key={status} value={status}>{STATUS_META[status].label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  </div>
);

// ─── Task card (board columns, and the list view on small screens) ────────────

interface TaskCardProps {
  task: Task;
  canMove: boolean;
  pending: boolean;
  dragging: boolean;
  onOpen: (task: Task) => void;
  onStatusChange: (task: Task, status: TaskStatus) => void;
  onUnarchive: (task: Task) => void | Promise<void>;
  onDragStart: (task: Task) => void;
  onDragEnd: () => void;
}

const TaskCard: React.FC<TaskCardProps> = ({
  task, canMove, pending, dragging, onOpen, onStatusChange, onUnarchive, onDragStart, onDragEnd,
}) => {
  const due = describeDue(task);
  const overdue = isOverdue(task);
  const checklistDone = task.checklist?.filter((item) => item.completed).length ?? 0;
  const checklistTotal = task.checklist?.length ?? 0;

  return (
    <article
      role="button"
      tabIndex={0}
      aria-label={`${task.title} — ${STATUS_META[task.status].label}, ${PRIORITY_META[task.priority].label} priority`}
      draggable={canMove}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', task._id);
        onDragStart(task);
      }}
      onDragEnd={onDragEnd}
      onClick={() => onOpen(task)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen(task);
        }
      }}
      className={cn(
        'group relative w-full rounded-lg border bg-card p-3 text-left',
        'transition-all duration-150 ease-out',
        'hover:border-primary/40 hover:shadow-md',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
        canMove && 'cursor-grab active:cursor-grabbing',
        dragging && 'opacity-40 ring-2 ring-primary',
        overdue ? 'border-red-300 dark:border-red-500/40' : 'border-border',
      )}
    >
      {overdue && <span className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-red-500" aria-hidden="true" />}

      <div className="flex items-start gap-2">
        {canMove && (
          <GripVertical
            className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-transparent transition-colors group-hover:text-muted-foreground/60"
            aria-hidden="true"
          />
        )}
        <h3 className="line-clamp-2 flex-1 text-sm font-medium leading-snug text-foreground">
          {task.title}
        </h3>
        <PriorityBadge priority={task.priority} />
      </div>

      {task.description && (
        <p className="mt-1.5 line-clamp-2 text-xs text-muted-foreground">{task.description}</p>
      )}

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {task.project ? (
          <Badge variant="outline" size="sm" className="max-w-[11rem]">
            <Folder className="h-3 w-3 flex-shrink-0" aria-hidden="true" />
            <span className="truncate">{task.project.name}</span>
          </Badge>
        ) : (
          <Badge variant="outline" size="sm">General</Badge>
        )}
        {task.category && <Badge variant="secondary" size="sm">{task.category}</Badge>}
        {!!task.delays?.length && (
          <Badge variant="warning" size="sm">
            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
            Delayed{task.delays.length > 1 ? ` ×${task.delays.length}` : ''}
          </Badge>
        )}
      </div>

      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border/60 pt-2">
        <AssigneeChip person={task.assignedTo} className="min-w-0 flex-1" />
        <div className="flex flex-shrink-0 items-center gap-2 text-[11px] text-muted-foreground">
          {checklistTotal > 0 && (
            <span className="flex items-center gap-0.5" title={`${checklistDone} of ${checklistTotal} checklist items done`}>
              <ListChecks className="h-3 w-3" aria-hidden="true" />
              {checklistDone}/{checklistTotal}
            </span>
          )}
          {!!task.attachments?.length && (
            <span className="flex items-center gap-0.5" title={`${task.attachments.length} attachments`}>
              <Paperclip className="h-3 w-3" aria-hidden="true" />
              {task.attachments.length}
            </span>
          )}
          {!!task.comments?.length && (
            <span className="flex items-center gap-0.5" title={`${task.comments.length} comments`}>
              <MessageSquare className="h-3 w-3" aria-hidden="true" />
              {task.comments.length}
            </span>
          )}
          {!!task.estimatedHours && (
            <span className="flex items-center gap-0.5" title={`${task.estimatedHours}h estimated`}>
              <Timer className="h-3 w-3" aria-hidden="true" />
              {task.estimatedHours}h
            </span>
          )}
        </div>
      </div>

      {due && (
        <p className={cn('mt-2 flex items-center gap-1.5 text-xs', DUE_TONE_CLASS[due.tone])} title={due.title}>
          <Calendar className="h-3 w-3 flex-shrink-0" aria-hidden="true" />
          {due.label}
        </p>
      )}

      {(canMove || task.isArchived) && (
        <div className="mt-2.5 flex items-center gap-2">
          {canMove && (
            <StatusPicker
              task={task}
              pending={pending}
              onChange={(status) => onStatusChange(task, status)}
              className="w-full"
            />
          )}
          {task.isArchived && (
            <SubmitButton
              type="button"
              variant="outline"
              size="sm"
              className="h-8 flex-shrink-0 text-xs"
              onClick={(e) => { e.stopPropagation(); return onUnarchive(task); }}
            >
              <ArchiveRestore className="mr-1 h-3 w-3" aria-hidden="true" />
              Restore
            </SubmitButton>
          )}
        </div>
      )}
    </article>
  );
};

// ─── Page ─────────────────────────────────────────────────────────────────────

function TasksPageInner() {
  const { user } = useAuth();
  const { hasPermission } = usePermissions();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const isRoot = user?.role === 'root';
  const canCreateTask = isRoot || hasPermission('create_task') || hasPermission('assign_tasks');
  const canUpdateAnyTask = isRoot || hasPermission('update_any_task');
  const canSeeEveryone = isRoot || hasPermission('view_all_tasks');

  // ── View state, kept in the URL so a filtered board is shareable ───────────
  const view: ViewMode = searchParams.get('view') === 'list' ? 'list' : 'board';
  const scopeParam = searchParams.get('scope');
  const scope: Scope = (['me', 'by-me', 'review', 'all'] as string[]).includes(scopeParam ?? '')
    ? (scopeParam as Scope)
    : 'me';
  const statusFilter = searchParams.get('status') ?? 'all';
  const priorityFilter = searchParams.get('priority') ?? 'all';
  const typeFilter = searchParams.get('type') ?? 'all';
  const projectFilter = searchParams.get('project') ?? 'all';
  const assigneeFilter = searchParams.get('assignee') ?? 'all';
  const dueFilter = searchParams.get('due') ?? 'all';
  const archived = searchParams.get('archived') === '1';
  const openTaskId = searchParams.get('task');
  const sortField = ((searchParams.get('sort') ?? 'dueDate') as SortField);
  const sortDir = ((searchParams.get('dir') ?? DEFAULT_DIR[sortField] ?? 'asc') as SortDir);

  const setParams = useCallback((
    patch: Record<string, string | number | boolean | null | undefined>,
    options?: { push?: boolean },
  ) => {
    const next = new URLSearchParams(searchParams.toString());
    Object.entries(patch).forEach(([key, value]) => {
      // `all`, empty and false are the defaults — keep them out of the URL.
      if (value === null || value === undefined || value === '' || value === 'all' || value === false) {
        next.delete(key);
      } else {
        next.set(key, value === true ? '1' : String(value));
      }
    });
    const query = next.toString();
    const url = query ? `${pathname}?${query}` : pathname;
    if (options?.push) router.push(url, { scroll: false });
    else router.replace(url, { scroll: false });
  }, [searchParams, pathname, router]);

  // Search stays in component state: typing should never write history entries.
  const [searchInput, setSearchInput] = useState('');
  const searchTerm = useDeferredValue(searchInput).trim().toLowerCase();
  const [showFilters, setShowFilters] = useState(false);

  // ── Data ──────────────────────────────────────────────────────────────────
  const [tasks, setTasks] = useState<Task[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [pagesLoaded, setPagesLoaded] = useState(1);
  const pagesLoadedRef = useRef(1);

  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [pendingStatusIds, setPendingStatusIds] = useState<string[]>([]);
  const [detailTask, setDetailTask] = useState<Task | null>(null);
  const [feedbackTask, setFeedbackTask] = useState<Task | null>(null);
  const fetchedDetailIdRef = useRef<string | null>(null);

  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverStatus, setDragOverStatus] = useState<TaskStatus | null>(null);

  // The tiles are counted on the server for the chosen scope and for the board
  // or archive being shown, so they cover every task rather than the pages
  // loaded so far. Completed spans the archive too: accepting a task archives it.
  const statsParams = useMemo<TaskStatsParams>(() => ({
    scope: scope === 'me' ? 'mine' : scope === 'all' ? undefined : scope,
    isArchived: archived,
  }), [scope, archived]);
  const { stats: serverStats, refetch: refetchServerStats } = useTaskStats(statsParams);

  const fetchPages = useCallback(async (upTo: number) => {
    const pages = await Promise.all(
      Array.from({ length: upTo }, (_, index) =>
        tasksAPI.getAllPaged({ isArchived: archived, page: index + 1, limit: PAGE_SIZE })),
    );
    const last = pages[pages.length - 1]!;
    return { tasks: dedupeById(pages.flatMap((page) => page.tasks)), pagination: last.pagination };
  }, [archived]);

  /** Re-reads every page currently on screen, without blanking the board. */
  const reload = useCallback(async (options?: { quiet?: boolean }) => {
    if (!options?.quiet) setRefreshing(true);
    try {
      const result = await fetchPages(pagesLoadedRef.current);
      setTasks(result.tasks);
      setTotal(result.pagination.total);
      setTotalPages(Math.max(1, result.pagination.pages));
      setLoadError(null);
      // Keep the tiles in step with the board on every reload — a task moving to
      // completed leaves the active list, so the list alone cannot report it.
      refetchServerStats();
    } catch (error) {
      const message = errorMessage(error, 'Failed to load tasks');
      setLoadError(message);
      toast({ title: 'Could not load tasks', description: message, variant: 'destructive' });
    } finally {
      setRefreshing(false);
    }
  }, [fetchPages, refetchServerStats]);

  // Switching between the active board and the archive starts a fresh listing.
  useEffect(() => {
    let cancelled = false;
    pagesLoadedRef.current = 1;
    setPagesLoaded(1);
    setInitialLoading(true);
    reload({ quiet: true }).finally(() => { if (!cancelled) setInitialLoading(false); });
    return () => { cancelled = true; };
  }, [reload, user?._id]);

  const loadMore = useCallback(async () => {
    const nextPage = pagesLoadedRef.current + 1;
    setLoadingMore(true);
    try {
      const page = await tasksAPI.getAllPaged({ isArchived: archived, page: nextPage, limit: PAGE_SIZE });
      setTasks((prev) => dedupeById([...prev, ...page.tasks]));
      setTotal(page.pagination.total);
      setTotalPages(Math.max(1, page.pagination.pages));
      pagesLoadedRef.current = nextPage;
      setPagesLoaded(nextPage);
    } catch (error) {
      toast({ title: 'Error', description: errorMessage(error, 'Failed to load more tasks'), variant: 'destructive' });
    } finally {
      setLoadingMore(false);
    }
  }, [archived]);

  // ── Deep link: ?task=<id> opens the detail dialog ──────────────────────────
  useEffect(() => {
    if (!openTaskId) {
      setDetailTask(null);
      fetchedDetailIdRef.current = null;
      return;
    }
    const local = tasks.find((task) => task._id === openTaskId);
    if (local) {
      setDetailTask(local);
      return;
    }
    // Not in the loaded pages — a shared link, or a task from a later page.
    if (fetchedDetailIdRef.current === openTaskId) return;
    fetchedDetailIdRef.current = openTaskId;

    let cancelled = false;
    tasksAPI.getById(openTaskId)
      .then((task: Task) => { if (!cancelled && task?._id) setDetailTask(task); })
      .catch(() => {
        if (cancelled) return;
        toast({
          title: 'Task unavailable',
          description: 'That task no longer exists, or you are not allowed to see it.',
          variant: 'destructive',
        });
        setParams({ task: null });
      });
    return () => { cancelled = true; };
  }, [openTaskId, tasks, setParams]);

  const openTask = useCallback((task: Task) => setParams({ task: task._id }, { push: true }), [setParams]);
  const closeTask = useCallback(() => setParams({ task: null }), [setParams]);

  // ── Mutations ─────────────────────────────────────────────────────────────
  const canMoveTask = useCallback((task: Task) =>
    !task.isArchived && (
      canUpdateAnyTask ||
      task.assignedTo?._id === user?._id ||
      task.assignedBy?._id === user?._id
    ), [canUpdateAnyTask, user?._id]);

  const { submit: submitWithLateReason, dialog: lateReasonDialog } = useLateSubmission();

  /**
   * Optimistic: the card moves at once, and rolls back if the server says no.
   *
   * Moving work into review (or onto Completed) is a submission by the person
   * doing it, with the late-reason rule. Moving submitted work onto Completed
   * is the reviewer's approval, which needs a rating, so it opens the review.
   */
  const changeStatus = useCallback(async (task: Task, nextStatus: TaskStatus) => {
    if (task.status === nextStatus) return;
    const previousStatus = task.status;
    const awaitingDecision = previousStatus === 'review' || previousStatus === 'feedback';
    const isAssignee = task.assignedTo?._id === user?._id;

    if (nextStatus === 'completed' && awaitingDecision && !isAssignee) {
      setFeedbackTask(task);
      return;
    }

    const isSubmission = nextStatus === 'review' || nextStatus === 'feedback' || nextStatus === 'completed';
    if (isSubmission && awaitingDecision) {
      toast({ title: 'Already in review', description: `"${task.title}" is waiting for a decision.` });
      return;
    }
    const target: TaskStatus = isSubmission ? 'review' : nextStatus;

    setPendingStatusIds((ids) => [...ids, task._id]);
    setTasks((prev) => prev.map((item) => (item._id === task._id ? { ...item, status: target } : item)));
    const rollBack = () =>
      setTasks((prev) => prev.map((item) => (item._id === task._id ? { ...item, status: previousStatus } : item)));

    try {
      const done = await submitWithLateReason((lateSubmissionReason) =>
        tasksAPI.updateStatus(task._id, target, user?._id, undefined,
          lateSubmissionReason ? { lateSubmissionReason } : undefined));
      if (!done) {
        rollBack();
        return;
      }
      toast({
        title: isSubmission ? 'Submitted for review' : 'Task updated',
        description: isSubmission
          ? `"${task.title}" is with its reviewer.`
          : `"${task.title}" moved to ${STATUS_META[target].label}.`,
      });
      reload({ quiet: true });
    } catch (error) {
      rollBack();
      toast({
        title: 'Could not update status',
        description: errorMessage(error, 'The task was left unchanged.'),
        variant: 'destructive',
      });
    } finally {
      setPendingStatusIds((ids) => ids.filter((id) => id !== task._id));
    }
  }, [user?._id, reload, submitWithLateReason]);

  // Anyone on a task changing it — the reviewer approving, the assigner
  // editing — refreshes this board. Events carry ids only.
  useTaskEvents(() => { reload({ quiet: true }); });

  const unarchiveTask = useCallback(async (task: Task) => {
    try {
      await tasksAPI.unarchive(task._id);
      setTasks((prev) => prev.filter((item) => item._id !== task._id));
      setTotal((count) => Math.max(0, count - 1));
      toast({ title: 'Task restored', description: `"${task.title}" is active again.` });
    } catch (error) {
      toast({ title: 'Error', description: errorMessage(error, 'Failed to restore task'), variant: 'destructive' });
    }
  }, []);

  // ── Filtering, scoping, sorting ───────────────────────────────────────────
  const projectOptions = useMemo(() => {
    const byId = new Map<string, string>();
    tasks.forEach((task) => { if (task.project?._id) byId.set(task.project._id, task.project.name); });
    return Array.from(byId, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [tasks]);

  // Built from the tasks on hand rather than the user directory: it stays
  // accurate, and it works for people who cannot list users.
  const assigneeOptions = useMemo(() => {
    const byId = new Map<string, string>();
    tasks.forEach((task) => { if (task.assignedTo?._id) byId.set(task.assignedTo._id, displayName(task.assignedTo)); });
    return Array.from(byId, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [tasks]);

  const matchesFilters = useCallback((task: Task) => {
    if (searchTerm) {
      const haystack = [task.title, task.description, task.project?.name, task.category, ...(task.tags ?? [])]
        .filter(Boolean).join(' ').toLowerCase();
      if (!haystack.includes(searchTerm)) return false;
    }
    if (statusFilter !== 'all' && task.status !== statusFilter) return false;
    if (priorityFilter !== 'all' && task.priority !== priorityFilter) return false;
    if (typeFilter !== 'all' && task.taskType !== typeFilter) return false;
    if (projectFilter !== 'all' && task.project?._id !== projectFilter) return false;
    if (assigneeFilter !== 'all' && task.assignedTo?._id !== assigneeFilter) return false;

    if (dueFilter !== 'all') {
      if (dueFilter === 'none') return !task.dueDate;
      if (!task.dueDate) return false;
      const days = daysUntilDue(task.dueDate);
      if (dueFilter === 'overdue' && !isOverdue(task)) return false;
      if (dueFilter === 'today' && days !== 0) return false;
      if (dueFilter === 'week' && (days < 0 || days > 7)) return false;
    }
    return true;
  }, [searchTerm, statusFilter, priorityFilter, typeFilter, projectFilter, assigneeFilter, dueFilter]);

  const filtered = useMemo(() => tasks.filter(matchesFilters), [tasks, matchesFilters]);

  const inScope = useCallback((task: Task, target: Scope) => {
    switch (target) {
      case 'me':
        return task.assignedTo?._id === user?._id;
      case 'by-me':
        return task.assignedBy?._id === user?._id;
      case 'review':
        // The reviewer defaults to the assigner when nobody was named.
        return task.status === 'review'
          && (reviewerId(task) === user?._id || (!reviewerId(task) && task.assignedBy?._id === user?._id));
      case 'all':
      default:
        return true;
    }
  }, [user?._id]);

  const scopeCounts = useMemo(() => ({
    'me': filtered.filter((task) => inScope(task, 'me')).length,
    'by-me': filtered.filter((task) => inScope(task, 'by-me')).length,
    'review': filtered.filter((task) => inScope(task, 'review')).length,
    'all': filtered.length,
  }), [filtered, inScope]);

  const visibleTasks = useMemo(() => {
    const scoped = filtered.filter((task) => inScope(task, scope));
    const direction = sortDir === 'asc' ? 1 : -1;
    return [...scoped].sort((a, b) => {
      if (sortField === 'dueDate') {
        // Undated work sorts last whichever way the arrow points.
        if (!a.dueDate && !b.dueDate) return 0;
        if (!a.dueDate) return 1;
        if (!b.dueDate) return -1;
        return (new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime()) * direction;
      }
      if (sortField === 'priority') {
        return (PRIORITY_META[a.priority].rank - PRIORITY_META[b.priority].rank) * direction;
      }
      if (sortField === 'title') return a.title.localeCompare(b.title) * direction;
      const field = sortField === 'created' ? 'createdAt' : 'updatedAt';
      return (new Date(a[field]).getTime() - new Date(b[field]).getTime()) * direction;
    });
  }, [filtered, inScope, scope, sortField, sortDir]);

  const tasksByStatus = useMemo(() => {
    const buckets = Object.fromEntries(STATUS_ORDER.map((status) => [status, [] as Task[]])) as Record<TaskStatus, Task[]>;
    visibleTasks.forEach((task) => { buckets[task.status]?.push(task); });
    return buckets;
  }, [visibleTasks]);

  // Headline numbers describe the chosen scope across every task, not just the
  // pages loaded so far.
  const stats = {
    total: serverStats.total,
    inProgress: serverStats.inProgress,
    inReview: serverStats.review,
    overdue: serverStats.overdue,
    completed: serverStats.completedOverall ?? serverStats.completed,
  };

  const activeFilters = useMemo(() => {
    const chips: Array<{ key: string; label: string; clear: () => void }> = [];
    if (searchInput.trim()) {
      chips.push({ key: 'q', label: `“${searchInput.trim()}”`, clear: () => setSearchInput('') });
    }
    if (statusFilter !== 'all') {
      chips.push({
        key: 'status',
        label: STATUS_META[statusFilter as TaskStatus]?.label ?? statusFilter,
        clear: () => setParams({ status: null }),
      });
    }
    if (priorityFilter !== 'all') {
      chips.push({
        key: 'priority',
        label: `${PRIORITY_META[priorityFilter as TaskPriority]?.label ?? priorityFilter} priority`,
        clear: () => setParams({ priority: null }),
      });
    }
    if (typeFilter !== 'all') {
      chips.push({
        key: 'type',
        label: typeFilter === 'general' ? 'General tasks' : 'Project tasks',
        clear: () => setParams({ type: null }),
      });
    }
    if (projectFilter !== 'all') {
      chips.push({
        key: 'project',
        label: projectOptions.find((option) => option.id === projectFilter)?.name ?? 'Project',
        clear: () => setParams({ project: null }),
      });
    }
    if (assigneeFilter !== 'all') {
      chips.push({
        key: 'assignee',
        label: assigneeOptions.find((option) => option.id === assigneeFilter)?.name ?? 'Assignee',
        clear: () => setParams({ assignee: null }),
      });
    }
    if (dueFilter !== 'all') {
      const labels: Record<string, string> = {
        overdue: 'Overdue', today: 'Due today', week: 'Due this week', none: 'No due date',
      };
      chips.push({ key: 'due', label: labels[dueFilter] ?? dueFilter, clear: () => setParams({ due: null }) });
    }
    return chips;
  }, [
    searchInput, statusFilter, priorityFilter, typeFilter, projectFilter,
    assigneeFilter, dueFilter, projectOptions, assigneeOptions, setParams,
  ]);

  const clearAllFilters = useCallback(() => {
    setSearchInput('');
    setParams({ status: null, priority: null, type: null, project: null, assignee: null, due: null });
  }, [setParams]);

  const scopeTabs = useMemo(() => {
    const tabs: Array<{ value: Scope; label: string; hint: string }> = [
      { value: 'me', label: 'Assigned to me', hint: 'Tasks you are responsible for' },
      { value: 'by-me', label: 'I assigned', hint: 'Tasks you handed to other people' },
      { value: 'review', label: 'Needs my review', hint: 'Submissions waiting on your decision' },
    ];
    if (canSeeEveryone) tabs.push({ value: 'all', label: 'Everyone', hint: 'Every task you are allowed to see' });
    return tabs;
  }, [canSeeEveryone]);

  // ── Drag and drop between board columns ───────────────────────────────────
  const handleDrop = useCallback((status: TaskStatus, event: React.DragEvent) => {
    event.preventDefault();
    const id = event.dataTransfer.getData('text/plain') || draggingId;
    setDragOverStatus(null);
    setDraggingId(null);
    if (!id) return;
    const task = tasks.find((item) => item._id === id);
    if (task && canMoveTask(task)) changeStatus(task, status);
  }, [draggingId, tasks, canMoveTask, changeStatus]);

  // ── Render ────────────────────────────────────────────────────────────────
  const hasAnyTask = tasks.length > 0;
  const everythingLoaded = pagesLoaded >= totalPages;

  const renderCard = (task: Task) => (
    <TaskCard
      key={task._id}
      task={task}
      canMove={canMoveTask(task)}
      pending={pendingStatusIds.includes(task._id)}
      dragging={draggingId === task._id}
      onOpen={openTask}
      onStatusChange={changeStatus}
      onUnarchive={unarchiveTask}
      onDragStart={(dragged) => setDraggingId(dragged._id)}
      onDragEnd={() => { setDraggingId(null); setDragOverStatus(null); }}
    />
  );

  const emptyBlock = (
    <EmptyState
      icon={activeFilters.length > 0 ? Search : ListTodo}
      title={
        activeFilters.length > 0 ? 'No tasks match these filters'
          : archived ? 'The archive is empty'
          : scope === 'review' ? 'Nothing is waiting on your review'
          : scope === 'by-me' ? "You haven't assigned any tasks yet"
          : 'No tasks here yet'
      }
      description={
        activeFilters.length > 0
          ? 'Try widening the search, or clearing a filter to see more.'
          : archived
            ? 'Tasks you archive will show up here.'
            : 'New tasks appear as soon as they are assigned.'
      }
      action={
        activeFilters.length > 0
          ? { label: 'Clear filters', onClick: clearAllFilters }
          : canCreateTask && !archived
            ? { label: 'Create task', onClick: () => router.push('/dashboard/tasks/create') }
            : undefined
      }
    />
  );

  return (
    <>
      <PageShell>
        <div className="space-y-6">
          <PageHeader
            title={archived ? 'Task Archive' : 'Tasks'}
            description={
              archived
                ? 'Tasks that have been archived off the active board'
                : 'Everything assigned to you, and everything you have assigned to others'
            }
            icon={ListTodo}
            actions={
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="icon"
                  onClick={() => reload()}
                  disabled={refreshing || initialLoading}
                  aria-label="Refresh tasks"
                  title="Refresh"
                >
                  <RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} aria-hidden="true" />
                </Button>
                <Button
                  variant={archived ? 'default' : 'outline'}
                  onClick={() => setParams({ archived: !archived })}
                  className="gap-2"
                  aria-pressed={archived}
                >
                  <Archive className="h-4 w-4" aria-hidden="true" />
                  <span className="hidden sm:inline">{archived ? 'Back to active' : 'Archive'}</span>
                </Button>
                {canCreateTask && (
                  <Button className="gap-2" onClick={() => router.push('/dashboard/tasks/create')}>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span className="hidden sm:inline">Create Task</span>
                    <span className="sm:hidden">New</span>
                  </Button>
                )}
              </div>
            }
          />

          {initialLoading ? (
            <>
              <SkeletonLoader type="stats" />
              <SkeletonLoader type="table" count={6} />
            </>
          ) : (
            <>
              {/* Stat tiles double as one-click filters. */}
              <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
                <StatsCard
                  title="Total"
                  value={stats.total}
                  icon={ListTodo}
                  onClick={() => setParams({ status: null, due: null })}
                  className={cn(statusFilter === 'all' && dueFilter === 'all' && 'ring-2 ring-primary')}
                />
                <StatsCard
                  title="In Progress"
                  value={stats.inProgress}
                  icon={PlayCircle}
                  iconColor="text-blue-600 dark:text-blue-400"
                  iconBg="bg-info-subtle"
                  onClick={() => setParams({ status: statusFilter === 'in-progress' ? null : 'in-progress', due: null })}
                  className={cn(statusFilter === 'in-progress' && 'ring-2 ring-primary')}
                />
                <StatsCard
                  title="In Review"
                  value={stats.inReview}
                  icon={Eye}
                  iconColor="text-amber-600 dark:text-amber-400"
                  iconBg="bg-warning-subtle"
                  onClick={() => setParams({ status: statusFilter === 'review' ? null : 'review', due: null })}
                  className={cn(statusFilter === 'review' && 'ring-2 ring-primary')}
                />
                <StatsCard
                  title="Overdue"
                  value={stats.overdue}
                  icon={AlertTriangle}
                  iconColor="text-red-600 dark:text-red-400"
                  iconBg="bg-error-subtle"
                  onClick={() => setParams({ due: dueFilter === 'overdue' ? null : 'overdue', status: null })}
                  className={cn(dueFilter === 'overdue' && 'ring-2 ring-primary')}
                />
                {/* Completed work lives in the archive, so this tile opens the
                    archive filtered to it rather than filtering the active board
                    down to nothing. */}
                <StatsCard
                  title="Completed"
                  value={stats.completed}
                  icon={CheckCircle2}
                  iconColor="text-green-600 dark:text-green-400"
                  iconBg="bg-success-subtle"
                  onClick={() => setParams(
                    archived && statusFilter === 'completed'
                      ? { archived: false, status: null, due: null }
                      : { archived: true, status: 'completed', due: null },
                  )}
                  className={cn(archived && statusFilter === 'completed' && 'ring-2 ring-primary')}
                />
              </div>

              {/* Whose tasks am I looking at? */}
              <div
                role="group"
                aria-label="Task scope"
                className="flex w-full gap-1 overflow-x-auto rounded-lg border border-border bg-muted/40 p-1"
              >
                {scopeTabs.map((tab) => (
                  <button
                    key={tab.value}
                    type="button"
                    aria-pressed={scope === tab.value}
                    title={tab.hint}
                    onClick={() => setParams({ scope: tab.value === 'me' ? null : tab.value })}
                    className={cn(
                      'flex flex-shrink-0 items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      scope === tab.value
                        ? 'bg-background text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {tab.label}
                    <span className={cn(
                      'rounded-full px-1.5 py-0.5 text-[10px] font-semibold',
                      scope === tab.value ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground',
                    )}>
                      {scopeCounts[tab.value]}
                    </span>
                  </button>
                ))}
              </div>

              {/* Toolbar */}
              <Card>
                <CardContent className="space-y-3 p-4">
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
                    <div className="relative flex-1">
                      <Search
                        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <Input
                        value={searchInput}
                        onChange={(event) => setSearchInput(event.target.value)}
                        placeholder="Search title, description, project, tags…"
                        aria-label="Search tasks"
                        className="pl-10 pr-10"
                      />
                      {searchInput && (
                        <button
                          type="button"
                          onClick={() => setSearchInput('')}
                          aria-label="Clear search"
                          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        onClick={() => setShowFilters((open) => !open)}
                        aria-expanded={showFilters}
                        className="gap-2 md:hidden"
                      >
                        <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                        Filters
                        {activeFilters.length > 0 && (
                          <span className="rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground">
                            {activeFilters.length}
                          </span>
                        )}
                      </Button>

                      <div className="flex items-center gap-1 rounded-lg border border-border p-1" role="group" aria-label="View mode">
                        <Button
                          variant={view === 'board' ? 'default' : 'ghost'}
                          size="sm"
                          className="gap-1.5"
                          aria-pressed={view === 'board'}
                          onClick={() => setParams({ view: null })}
                        >
                          <LayoutGrid className="h-4 w-4" aria-hidden="true" />
                          <span className="hidden sm:inline">Board</span>
                        </Button>
                        <Button
                          variant={view === 'list' ? 'default' : 'ghost'}
                          size="sm"
                          className="gap-1.5"
                          aria-pressed={view === 'list'}
                          onClick={() => setParams({ view: 'list' })}
                        >
                          <List className="h-4 w-4" aria-hidden="true" />
                          <span className="hidden sm:inline">List</span>
                        </Button>
                      </div>
                    </div>
                  </div>

                  <div className={cn('flex-wrap items-center gap-2', showFilters ? 'flex' : 'hidden md:flex')}>
                    <Select value={statusFilter} onValueChange={(value) => setParams({ status: value })}>
                      <SelectTrigger className="w-[9.5rem]" aria-label="Filter by status"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All statuses</SelectItem>
                        {STATUS_ORDER.map((status) => (
                          <SelectItem key={status} value={status}>{STATUS_META[status].label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    <Select value={priorityFilter} onValueChange={(value) => setParams({ priority: value })}>
                      <SelectTrigger className="w-[9.5rem]" aria-label="Filter by priority"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All priorities</SelectItem>
                        {(Object.keys(PRIORITY_META) as TaskPriority[]).map((priority) => (
                          <SelectItem key={priority} value={priority}>{PRIORITY_META[priority].label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    <Select value={typeFilter} onValueChange={(value) => setParams({ type: value })}>
                      <SelectTrigger className="w-[9rem]" aria-label="Filter by task type"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All types</SelectItem>
                        <SelectItem value="general">General</SelectItem>
                        <SelectItem value="project">Project</SelectItem>
                      </SelectContent>
                    </Select>

                    <Select value={dueFilter} onValueChange={(value) => setParams({ due: value })}>
                      <SelectTrigger className="w-[9.5rem]" aria-label="Filter by due date"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">Any due date</SelectItem>
                        <SelectItem value="overdue">Overdue</SelectItem>
                        <SelectItem value="today">Due today</SelectItem>
                        <SelectItem value="week">Next 7 days</SelectItem>
                        <SelectItem value="none">No due date</SelectItem>
                      </SelectContent>
                    </Select>

                    {projectOptions.length > 0 && (
                      <Select value={projectFilter} onValueChange={(value) => setParams({ project: value })}>
                        <SelectTrigger className="w-[11rem]" aria-label="Filter by project"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All projects</SelectItem>
                          {projectOptions.map((option) => (
                            <SelectItem key={option.id} value={option.id}>{option.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}

                    {assigneeOptions.length > 1 && (
                      <Select value={assigneeFilter} onValueChange={(value) => setParams({ assignee: value })}>
                        <SelectTrigger className="w-[11rem]" aria-label="Filter by assignee"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All assignees</SelectItem>
                          {assigneeOptions.map((option) => (
                            <SelectItem key={option.id} value={option.id}>{option.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}

                    <div className="ml-auto flex items-center gap-1">
                      <Select
                        value={sortField}
                        onValueChange={(value) => setParams({ sort: value, dir: DEFAULT_DIR[value as SortField] })}
                      >
                        <SelectTrigger className="w-[10.5rem]" aria-label="Sort tasks by"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {(Object.keys(SORT_LABELS) as SortField[]).map((field) => (
                            <SelectItem key={field} value={field}>{SORT_LABELS[field]}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Button
                        variant="outline"
                        size="icon"
                        onClick={() => setParams({ dir: sortDir === 'asc' ? 'desc' : 'asc' })}
                        aria-label={`Sort ${sortDir === 'asc' ? 'descending' : 'ascending'}`}
                        title={sortDir === 'asc' ? 'Ascending' : 'Descending'}
                      >
                        <ArrowUpDown className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>

                  {activeFilters.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                      <span className="text-xs font-medium text-muted-foreground">Filtered by</span>
                      {activeFilters.map((chip) => (
                        <button
                          key={chip.key}
                          type="button"
                          onClick={chip.clear}
                          className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/20"
                          aria-label={`Remove filter ${chip.label}`}
                        >
                          {chip.label}
                          <X className="h-3 w-3" aria-hidden="true" />
                        </button>
                      ))}
                      <Button variant="ghost" size="sm" onClick={clearAllFilters} className="h-7 text-xs">
                        Clear all
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>

              <p className="sr-only" role="status" aria-live="polite">
                {visibleTasks.length} tasks shown
              </p>

              {loadError && !hasAnyTask ? (
                <EmptyState
                  icon={AlertTriangle}
                  title="Tasks could not be loaded"
                  description={loadError}
                  action={{ label: 'Try again', onClick: () => reload() }}
                />
              ) : visibleTasks.length === 0 ? (
                emptyBlock
              ) : view === 'board' ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                  {STATUS_ORDER.map((status) => {
                    const meta = STATUS_META[status];
                    const columnTasks = tasksByStatus[status];
                    const StatusIcon = meta.icon;
                    return (
                      <section
                        key={status}
                        aria-label={`${meta.label}, ${columnTasks.length} tasks`}
                        onDragOver={(event) => {
                          if (!draggingId) return;
                          event.preventDefault();
                          event.dataTransfer.dropEffect = 'move';
                          if (dragOverStatus !== status) setDragOverStatus(status);
                        }}
                        onDragLeave={(event) => {
                          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
                          setDragOverStatus((current) => (current === status ? null : current));
                        }}
                        onDrop={(event) => handleDrop(status, event)}
                        className={cn(
                          'flex flex-col overflow-hidden rounded-xl border bg-muted/30 transition-colors',
                          dragOverStatus === status
                            ? 'border-primary bg-primary/5 ring-2 ring-primary/40'
                            : 'border-border',
                        )}
                      >
                        <div className={cn('h-1 w-full', meta.rail)} aria-hidden="true" />
                        <header className="flex items-center justify-between gap-2 px-3 py-2.5">
                          <span className="flex min-w-0 items-center gap-2">
                            <StatusIcon className="h-4 w-4 flex-shrink-0 text-muted-foreground" aria-hidden="true" />
                            <span className="truncate text-sm font-semibold text-foreground">{meta.label}</span>
                          </span>
                          <span className="flex-shrink-0 rounded-full bg-background px-2 py-0.5 text-xs font-semibold text-muted-foreground">
                            {columnTasks.length}
                          </span>
                        </header>
                        <div className="flex max-h-[62vh] flex-col gap-2.5 overflow-y-auto px-2.5 pb-3">
                          {columnTasks.length === 0 ? (
                            <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
                              {draggingId ? 'Drop here' : 'Nothing here'}
                            </p>
                          ) : (
                            columnTasks.map(renderCard)
                          )}
                        </div>
                      </section>
                    );
                  })}
                </div>
              ) : (
                <>
                  {/* Small screens read better as cards than as a squeezed table. */}
                  <div className="space-y-3 md:hidden">
                    {visibleTasks.map(renderCard)}
                  </div>

                  <Card className="hidden overflow-hidden md:block">
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="min-w-[16rem]">Task</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead>Priority</TableHead>
                            <TableHead className="hidden lg:table-cell">Project</TableHead>
                            <TableHead className="hidden xl:table-cell">Category</TableHead>
                            <TableHead>Assignee</TableHead>
                            <TableHead>Due</TableHead>
                            <TableHead className="text-right">Move to</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {visibleTasks.map((task) => {
                            const due = describeDue(task);
                            const overdue = isOverdue(task);
                            return (
                              <TableRow
                                key={task._id}
                                tabIndex={0}
                                role="button"
                                aria-label={`Open ${task.title}`}
                                onClick={() => openTask(task)}
                                onKeyDown={(event) => {
                                  if (event.key === 'Enter') { event.preventDefault(); openTask(task); }
                                }}
                                className={cn(
                                  'cursor-pointer transition-colors hover:bg-muted/50',
                                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                                  overdue && 'bg-error-subtle/40',
                                )}
                              >
                                <TableCell>
                                  <div className="flex flex-col gap-1">
                                    <span className="text-sm font-medium text-foreground">{task.title}</span>
                                    <span className="flex flex-wrap items-center gap-1.5">
                                      <Badge variant="outline" size="sm">
                                        {task.taskType === 'general' ? 'General' : 'Project'}
                                      </Badge>
                                      {!!task.delays?.length && (
                                        <Badge variant="warning" size="sm">
                                          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                                          Delayed{task.delays.length > 1 ? ` ×${task.delays.length}` : ''}
                                        </Badge>
                                      )}
                                      {!!task.comments?.length && (
                                        <span className="flex items-center gap-0.5 text-[11px] text-muted-foreground">
                                          <MessageSquare className="h-3 w-3" aria-hidden="true" />
                                          {task.comments.length}
                                        </span>
                                      )}
                                    </span>
                                  </div>
                                </TableCell>
                                <TableCell><StatusBadge status={task.status} /></TableCell>
                                <TableCell><PriorityBadge priority={task.priority} /></TableCell>
                                <TableCell className="hidden lg:table-cell">
                                  <span className="text-xs text-muted-foreground">{task.project?.name ?? '—'}</span>
                                </TableCell>
                                <TableCell className="hidden xl:table-cell">
                                  <span className="text-xs text-muted-foreground">{task.category ?? '—'}</span>
                                </TableCell>
                                <TableCell><AssigneeChip person={task.assignedTo} /></TableCell>
                                <TableCell>
                                  {due ? (
                                    <span
                                      className={cn('flex items-center gap-1.5 text-xs', DUE_TONE_CLASS[due.tone])}
                                      title={due.title}
                                    >
                                      <Calendar className="h-3 w-3" aria-hidden="true" />
                                      {due.label}
                                    </span>
                                  ) : (
                                    <span className="text-xs text-muted-foreground">—</span>
                                  )}
                                </TableCell>
                                <TableCell>
                                  <div className="flex items-center justify-end gap-2">
                                    {canMoveTask(task) && (
                                      <StatusPicker
                                        task={task}
                                        pending={pendingStatusIds.includes(task._id)}
                                        onChange={(status) => changeStatus(task, status)}
                                        className="w-[8.5rem]"
                                      />
                                    )}
                                    {task.isArchived && (
                                      <SubmitButton
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        className="h-8 text-xs"
                                        onClick={(event) => { event.stopPropagation(); return unarchiveTask(task); }}
                                      >
                                        <ArchiveRestore className="mr-1 h-3 w-3" aria-hidden="true" />
                                        Restore
                                      </SubmitButton>
                                    )}
                                  </div>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  </Card>
                </>
              )}

              {hasAnyTask && (
                <div className="flex flex-col items-center gap-2 pt-1">
                  <p className="text-xs text-muted-foreground">
                    Showing {visibleTasks.length} of {tasks.length} loaded
                    {total > tasks.length ? ` · ${total} in total` : ''}
                  </p>
                  {!everythingLoaded && (
                    <Button variant="outline" onClick={loadMore} disabled={loadingMore} className="gap-2">
                      {loadingMore ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          Loading…
                        </>
                      ) : (
                        <>Load {Math.min(PAGE_SIZE, Math.max(0, total - tasks.length))} more</>
                      )}
                    </Button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </PageShell>

      <TaskDetailModal
        task={detailTask}
        open={!!detailTask}
        onClose={closeTask}
        onUpdate={() => reload({ quiet: true })}
        onDelete={(taskId) => {
          setTasks((prev) => prev.filter((task) => task._id !== taskId));
          setTotal((count) => Math.max(0, count - 1));
          closeTask();
        }}
      />

      {lateReasonDialog}
      <TaskFeedbackModal
        taskId={feedbackTask?._id || ''}
        taskTitle={feedbackTask?.title || ''}
        open={!!feedbackTask}
        onClose={() => setFeedbackTask(null)}
        onSuccess={() => { setFeedbackTask(null); reload({ quiet: true }); }}
      />
    </>
  );
}

export default function TasksPage() {
  return (
    <Suspense
      fallback={
        <PageShell>
          <div className="space-y-6">
            <PageHeader title="Tasks" description="Loading your board…" icon={ListTodo} />
            <SkeletonLoader type="stats" />
            <SkeletonLoader type="table" count={6} />
          </div>
        </PageShell>
      }
    >
      <TasksPageInner />
    </Suspense>
  );
}
