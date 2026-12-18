import { useEffect, useRef } from 'react';
import { getSocket } from '@/lib/socket';
import { subscribeSocketEvent } from '@/lib/realtimeSubscriptions';
import { useRealTime } from '@/contexts/RealTimeContext';

/**
 * The shared socket and whether live events are arriving. RealTimeProvider
 * opens and signs in the connection; this hook only reads it.
 */
export const useSocket = () => {
  const { isLive } = useRealTime();
  return { socket: getSocket(), connected: isLive };
};

type TaskCallbacks = {
  onTaskCreated?: (task: unknown) => void;
  onTaskUpdated?: (task: unknown) => void;
  onTaskDeleted?: (data: { id: string }) => void;
  onTaskStatusUpdated?: (task: unknown) => void;
  onTaskCommentAdded?: (data: { taskId: string; comment: unknown }) => void;
  onTaskAttachmentAdded?: (data: { taskId: string; attachment: unknown }) => void;
  onTaskAttachmentDeleted?: (data: { taskId: string; attachmentId: string }) => void;
  onTaskAssigned?: (task: unknown) => void;
};

const TASK_EVENTS: Array<[string, keyof TaskCallbacks]> = [
  ['task:created', 'onTaskCreated'],
  ['task:updated', 'onTaskUpdated'],
  ['task:deleted', 'onTaskDeleted'],
  ['task:status:updated', 'onTaskStatusUpdated'],
  ['task:comment:added', 'onTaskCommentAdded'],
  ['task:attachment:added', 'onTaskAttachmentAdded'],
  ['task:attachment:deleted', 'onTaskAttachmentDeleted'],
  ['task:assigned', 'onTaskAssigned'],
];

/**
 * Task events on the shared socket. Payloads are ids and status fields only:
 * treat each callback as a signal to refetch.
 */
export const useTaskSocket = (callbacks: TaskCallbacks) => {
  const callbacksRef = useRef(callbacks);
  useEffect(() => {
    callbacksRef.current = callbacks;
  });

  useEffect(() => {
    const unsubscribers = TASK_EVENTS.map(([event, key]) =>
      subscribeSocketEvent(event, (data) => {
        const handler = callbacksRef.current[key] as ((payload: unknown) => void) | undefined;
        handler?.(data);
      })
    );
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, []);

  return getSocket();
};
