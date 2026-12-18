"use client";

import { useCallback, useEffect, useRef } from 'react';
import { useSocketEvent } from '@/lib/socket';

/**
 * Refetch when a task event arrives.
 *
 * The server sends ids and a status only, so a listener's job is to refetch
 * through the permission-checked REST routes rather than read the payload.
 * Bursts (a bulk move, an approval that also changes status) collapse into one
 * refetch.
 */
export function useTaskEvents(refetch: () => void, delayMs = 400): void {
  const latest = useRef(refetch);
  latest.current = refetch;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      latest.current();
    }, delayMs);
  }, [delayMs]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  useSocketEvent('task:created', schedule, [schedule]);
  useSocketEvent('task:updated', schedule, [schedule]);
  useSocketEvent('task:deleted', schedule, [schedule]);
  useSocketEvent('task:status:updated', schedule, [schedule]);
  useSocketEvent('task:assigned', schedule, [schedule]);
  useSocketEvent('task:comment:added', schedule, [schedule]);
  useSocketEvent('task:attachment:added', schedule, [schedule]);
  useSocketEvent('task:attachment:deleted', schedule, [schedule]);
  useSocketEvent('task:feedback:added', schedule, [schedule]);
  useSocketEvent('task:feedback:updated', schedule, [schedule]);
  useSocketEvent('task:feedback:deleted', schedule, [schedule]);
  useSocketEvent('task:subtask:created', schedule, [schedule]);
  useSocketEvent('task:delay:added', schedule, [schedule]);
}
