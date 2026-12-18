"use client";

import { useState, useEffect, useCallback, useRef } from 'react';
import { tasksAPI, type TaskStats, type TaskStatsParams } from '@/lib/api/tasksAPI';
import { useRealtimeRefetch } from './useRealtimeRefetch';
import { getErrorMessage } from '@/lib/errorHandler';

export type { TaskStats, TaskStatsParams };

const TASK_EVENTS = ['task:created', 'task:updated', 'task:deleted', 'task:status:updated'];

export const useTaskStats = (params?: TaskStatsParams) => {
  const scope = params?.scope;
  const isArchived = params?.isArchived;
  const [stats, setStats] = useState<TaskStats>({
    total: 0,
    todo: 0,
    inProgress: 0,
    review: 0,
    feedback: 0,
    completed: 0,
    overdue: 0,
    completionRate: 0
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Counted on the server. Deriving these from `getAll` could not work: a
  // completed task is archived, and the list omits archived work, so `completed`
  // was permanently 0 and `completionRate` with it. The server counts over every
  // task, archived included, and applies the same overdue rule as the board.
  // Only the newest request may write: switching scope quickly must not let a
  // slower, older answer overwrite the tiles.
  const latest = useRef(0);
  const fetchStats = useCallback(async () => {
    const ticket = ++latest.current;
    try {
      setLoading(true);
      setError(null);
      const next = await tasksAPI.getStats(
        scope || isArchived !== undefined ? { scope, isArchived } : undefined,
      );
      if (ticket === latest.current) setStats(next);
    } catch (err) {
      if (ticket === latest.current) setError(getErrorMessage(err, 'Could not load task statistics'));
    } finally {
      if (ticket === latest.current) setLoading(false);
    }
  }, [scope, isArchived]);

  useEffect(() => {
    fetchStats();
  }, [fetchStats]);

  // Any task change can move a count; a burst of them refetches once.
  useRealtimeRefetch(TASK_EVENTS, fetchStats);

  return {
    stats,
    loading,
    error,
    refetch: fetchStats
  };
};
