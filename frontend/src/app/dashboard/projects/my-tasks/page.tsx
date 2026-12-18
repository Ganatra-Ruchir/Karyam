"use client";

import React, { useCallback, useDeferredValue, useEffect, useRef, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Search, Calendar, Clock, CheckCircle, Loader2, AlertTriangle } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import tasksAPI, { type Task, type TaskStats } from '@/lib/api/tasksAPI';
import { isTaskOverdue } from '@/lib/taskDueDate';
import { describeRequestError } from '@/lib/api/requestError';
import { formatDate } from '@/lib/format';
import { useLateSubmission } from '@/components/tasks/useLateSubmission';
import { useTaskEvents } from '@/components/tasks/useTaskEvents';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import SkeletonLoader from '@/components/shared/SkeletonLoader';

const PAGE_SIZE = 50;

/** The working columns. Accepted work is archived and lives under the Completed filter. */
const COLUMNS: Array<{ status: Task['status']; label: string }> = [
  { status: 'todo', label: 'To Do' },
  { status: 'in-progress', label: 'In Progress' },
  { status: 'review', label: 'In Review' },
];

const EMPTY_STATS: TaskStats = {
  total: 0, todo: 0, inProgress: 0, review: 0, feedback: 0, completed: 0, overdue: 0, completionRate: 0,
};

const getPriorityColor = (priority: string) => {
  switch (priority) {
    case 'critical': return 'bg-error-subtle text-error';
    case 'high': return 'bg-warning-subtle text-warning';
    case 'medium': return 'bg-info-subtle text-info';
    case 'low': return 'bg-success-subtle text-success';
    default: return 'bg-muted text-foreground';
  }
};

export default function MyTasksPage() {
  const { user } = useAuth();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [stats, setStats] = useState<TaskStats>(EMPTY_STATS);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [page, setPage] = useState(1);
  const pageRef = useRef(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const search = useDeferredValue(searchInput).trim();
  const [statusFilter, setStatusFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const { submit: submitWithLateReason, dialog: lateReasonDialog } = useLateSubmission();

  // Counted and filtered by the server over every task assigned to the caller,
  // not over whichever page happened to load.
  const queryFor = useCallback((pageNumber: number) => ({
    assignedTo: 'me',
    page: pageNumber,
    limit: PAGE_SIZE,
    sortBy: 'dueDate',
    sortOrder: 'asc',
    ...(statusFilter === 'completed'
      ? { status: 'completed', isArchived: true }
      : statusFilter !== 'all' ? { status: statusFilter } : {}),
    ...(priorityFilter !== 'all' ? { priority: priorityFilter } : {}),
    ...(search ? { search } : {}),
  }), [statusFilter, priorityFilter, search]);

  const load = useCallback(async (options?: { quiet?: boolean }) => {
    if (!user?._id) return;
    if (!options?.quiet) setLoading(true);
    try {
      const upTo = pageRef.current;
      const [results, counts] = await Promise.all([
        Promise.all(Array.from({ length: upTo }, (_, index) => tasksAPI.getAllPaged(queryFor(index + 1)))),
        tasksAPI.getStats({ scope: 'mine' }),
      ]);
      const seen = new Set<string>();
      const merged = results.flatMap(r => r.tasks).filter(t => (seen.has(t._id) ? false : (seen.add(t._id), true)));
      const last = results[results.length - 1];
      setTasks(merged);
      setTotal(last?.pagination.total ?? merged.length);
      setPages(Math.max(1, last?.pagination.pages ?? 1));
      setStats(counts ?? EMPTY_STATS);
    } catch (error) {
      toast({
        title: 'Could not load your tasks',
        description: describeRequestError(error, 'Failed to load tasks'),
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, [user?._id, queryFor]);

  // A filter change starts from the first page again.
  useEffect(() => {
    pageRef.current = 1;
    setPage(1);
    load();
  }, [load]);

  useTaskEvents(() => { load({ quiet: true }); });

  const loadMore = async () => {
    const next = pageRef.current + 1;
    setLoadingMore(true);
    try {
      const result = await tasksAPI.getAllPaged(queryFor(next));
      setTasks(prev => {
        const ids = new Set(prev.map(t => t._id));
        return [...prev, ...result.tasks.filter(t => !ids.has(t._id))];
      });
      setTotal(result.pagination.total);
      setPages(Math.max(1, result.pagination.pages));
      pageRef.current = next;
      setPage(next);
    } catch (error) {
      toast({ title: 'Error', description: describeRequestError(error, 'Failed to load more tasks'), variant: 'destructive' });
    } finally {
      setLoadingMore(false);
    }
  };

  const updateTaskStatus = async (task: Task, newStatus: string) => {
    if (newStatus === task.status) return;
    setUpdatingId(task._id);
    try {
      const done = await submitWithLateReason((lateSubmissionReason) =>
        tasksAPI.updateStatus(task._id, newStatus, user?._id, undefined,
          lateSubmissionReason ? { lateSubmissionReason } : undefined));
      if (!done) return;
      toast({
        title: newStatus === 'review' ? 'Submitted for review' : 'Task updated',
        description: newStatus === 'review' ? `"${task.title}" is with its reviewer.` : 'Status updated.',
      });
      await load({ quiet: true });
    } catch (error) {
      toast({
        title: 'Could not update status',
        description: describeRequestError(error, 'Failed to update task status'),
        variant: 'destructive',
      });
    } finally {
      setUpdatingId(null);
    }
  };

  const tiles = [
    { label: 'Total', value: stats.total },
    { label: 'To Do', value: stats.todo },
    { label: 'In Progress', value: stats.inProgress },
    { label: 'In Review', value: stats.review + stats.feedback },
    { label: 'Completed', value: stats.completed },
    { label: 'Overdue', value: stats.overdue, tone: stats.overdue > 0 ? 'text-error' : undefined },
  ];

  const columns = statusFilter === 'completed'
    ? [{ status: 'completed' as Task['status'], label: 'Completed' }]
    : COLUMNS.filter(c => statusFilter === 'all' || c.status === statusFilter);

  return (
    <>
      <PageShell>
        <div className="space-y-6">
          <PageHeader title="Tasks" description="Tasks assigned to you" icon={CheckCircle} />

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {tiles.map(tile => (
              <Card key={tile.label}>
                <CardContent className="p-4">
                  <p className="text-xs text-muted-foreground">{tile.label}</p>
                  <p className={`text-2xl font-semibold ${tile.tone ?? 'text-foreground'}`}>{tile.value}</p>
                </CardContent>
              </Card>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row gap-4 sm:items-center">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
              <Input
                placeholder="Search tasks..."
                aria-label="Search tasks"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                className="pl-10"
                maxLength={100}
              />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-40" aria-label="Filter by status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Open Work</SelectItem>
                <SelectItem value="todo">To Do</SelectItem>
                <SelectItem value="in-progress">In Progress</SelectItem>
                <SelectItem value="review">In Review</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
              </SelectContent>
            </Select>
            <Select value={priorityFilter} onValueChange={setPriorityFilter}>
              <SelectTrigger className="w-40" aria-label="Filter by priority">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Priority</SelectItem>
                <SelectItem value="critical">Critical</SelectItem>
                <SelectItem value="high">High</SelectItem>
                <SelectItem value="medium">Medium</SelectItem>
                <SelectItem value="low">Low</SelectItem>
              </SelectContent>
            </Select>
            <span className="text-sm text-muted-foreground">
              Showing {tasks.length} of {total}
            </span>
          </div>

          {loading ? (
            <SkeletonLoader type="card" count={3} />
          ) : (
            <div className={`grid grid-cols-1 gap-4 ${columns.length > 1 ? 'md:grid-cols-3' : ''}`}>
              {columns.map(({ status, label }) => {
                const columnTasks = tasks.filter(t =>
                  status === 'review' ? t.status === 'review' || t.status === 'feedback' : t.status === status);
                return (
                  <Card key={status}>
                    <CardHeader className="pb-3">
                      <CardTitle className="text-sm font-medium flex items-center justify-between">
                        {label}
                        <Badge variant="secondary">{columnTasks.length}</Badge>
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {columnTasks.map((task) => {
                        const overdue = isTaskOverdue(task);
                        const awaitingDecision = task.status === 'review' || task.status === 'feedback';
                        return (
                          <Card key={task._id} className="p-3 hover:shadow-md transition-shadow">
                            <div className="space-y-2">
                              <div className="flex justify-between items-start gap-2">
                                <h4 className="font-medium text-sm">{task.title}</h4>
                                <Badge className={getPriorityColor(task.priority)} variant="secondary">
                                  {task.priority}
                                </Badge>
                              </div>

                              <p className="text-xs text-muted-foreground line-clamp-2">{task.description}</p>

                              {task.dueDate && (
                                <div className={`flex items-center gap-2 text-xs ${overdue ? 'text-error' : 'text-muted-foreground'}`}>
                                  {overdue ? <AlertTriangle className="w-3 h-3" /> : <Calendar className="w-3 h-3" />}
                                  {formatDate(task.dueDate)}
                                  {overdue && <span className="font-medium">Overdue</span>}
                                </div>
                              )}

                              {task.project && typeof task.project === 'object' && (
                                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                                  <span className="font-medium">Project:</span>
                                  {task.project.name}
                                </div>
                              )}

                              {!!task.estimatedHours && (
                                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                                  <Clock className="w-3 h-3" />
                                  {task.estimatedHours}h estimated
                                </div>
                              )}

                              {task.status === 'completed' ? null : awaitingDecision ? (
                                <p className="text-xs text-muted-foreground">Waiting for the reviewer&apos;s decision</p>
                              ) : (
                                <Select
                                  value={task.status}
                                  onValueChange={(value) => updateTaskStatus(task, value)}
                                  disabled={updatingId === task._id}
                                >
                                  <SelectTrigger className="h-8 text-xs" aria-label={`Status of ${task.title}`}>
                                    {updatingId === task._id ? <Loader2 className="h-3 w-3 animate-spin" /> : <SelectValue />}
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="todo">To Do</SelectItem>
                                    <SelectItem value="in-progress">In Progress</SelectItem>
                                    <SelectItem value="review">Submit for Review</SelectItem>
                                  </SelectContent>
                                </Select>
                              )}
                            </div>
                          </Card>
                        );
                      })}
                      {columnTasks.length === 0 && (
                        <div className="text-center text-muted-foreground text-sm py-4">
                          No tasks in this status
                        </div>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}

          {!loading && page < pages && (
            <div className="flex justify-center">
              <Button variant="outline" onClick={loadMore} disabled={loadingMore}>
                {loadingMore && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Load More
              </Button>
            </div>
          )}
        </div>
      </PageShell>
      {lateReasonDialog}
    </>
  );
}
