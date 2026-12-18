"use client";

import { useState, useEffect, useCallback } from 'react';
import { tasksAPI, TaskSubmissionWindow } from '@/lib/api/tasksAPI';

/**
 * Monthly task submission cutoff, as reported by the server.
 *
 * The route guards in backend/src/middleware/taskSubmissionWindow.middleware.ts
 * are what actually enforce this — the hook exists so a form can be disabled
 * with an explanation rather than accepting input that is going to 403.
 *
 * While the request is in flight, and if it fails, `canSubmit` stays true: the
 * cutoff is a narrow end-of-month case, so a transient error must not lock
 * everyone out of task entry for the rest of the month.
 */
const OPEN_WINDOW: TaskSubmissionWindow = {
  locked: false,
  canOverride: false,
  canSubmit: true,
  reopensAt: null,
};

export const useTaskSubmissionWindow = () => {
  const [submissionWindow, setSubmissionWindow] = useState<TaskSubmissionWindow>(OPEN_WINDOW);
  const [loading, setLoading] = useState(true);

  const fetchWindow = useCallback(async () => {
    try {
      setLoading(true);
      const result = await tasksAPI.getSubmissionWindow();
      if (result) setSubmissionWindow(result);
    } catch {
      setSubmissionWindow(OPEN_WINDOW);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchWindow();
  }, [fetchWindow]);

  return { submissionWindow, loading, refetch: fetchWindow };
};
