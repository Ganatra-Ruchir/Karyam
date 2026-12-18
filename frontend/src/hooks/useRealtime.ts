import { useEffect, useRef } from 'react';
import { getSocket } from '@/lib/socket';
import { subscribeSocketEvent } from '@/lib/realtimeSubscriptions';
import { useRealTime } from '@/contexts/RealTimeContext';

interface UseRealtimeOptions {
  events: Record<string, (data: unknown) => void>;
  onConnect?: () => void;
  onDisconnect?: () => void;
  /** Poll with `pollingFn` while live updates are not arriving. Default true. */
  enablePolling?: boolean;
  pollingInterval?: number;
  pollingFn?: () => Promise<void>;
  /** Ignored: RealTimeProvider owns the connection. Kept so existing callers compile. */
  token?: string;
}

/**
 * Older realtime hook, kept for existing pages. Handlers run on the shared
 * socket through the subscription registry, so they survive reconnects and
 * never remove other components' listeners. New code should use
 * `useRealtimeRefetch` from `@/hooks/useRealtimeRefetch`, which treats events
 * as refetch signals and debounces them.
 */
export const useRealtime = ({
  events,
  onConnect,
  onDisconnect,
  enablePolling = true,
  pollingInterval = 30000,
  pollingFn,
}: UseRealtimeOptions) => {
  const { isLive } = useRealTime();

  const eventsRef = useRef(events);
  const onConnectRef = useRef(onConnect);
  const onDisconnectRef = useRef(onDisconnect);
  const pollingFnRef = useRef(pollingFn);
  useEffect(() => {
    eventsRef.current = events;
    onConnectRef.current = onConnect;
    onDisconnectRef.current = onDisconnect;
    pollingFnRef.current = pollingFn;
  });

  const eventKey = Object.keys(events).sort().join('|');

  useEffect(() => {
    if (!eventKey) return;
    const unsubscribers = eventKey.split('|').map((event) =>
      subscribeSocketEvent(event, (data) => eventsRef.current[event]?.(data))
    );
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, [eventKey]);

  const wasLive = useRef(isLive);
  useEffect(() => {
    if (isLive && !wasLive.current) onConnectRef.current?.();
    if (!isLive && wasLive.current) onDisconnectRef.current?.();
    wasLive.current = isLive;
  }, [isLive]);

  // Polling is the fallback for when pushed events are not arriving.
  useEffect(() => {
    if (isLive || !enablePolling || !pollingFnRef.current) return;
    const interval = setInterval(() => {
      pollingFnRef.current?.().catch((error) => console.warn('[realtime] poll failed', error));
    }, pollingInterval);
    return () => clearInterval(interval);
  }, [isLive, enablePolling, pollingInterval]);

  return { connected: isLive, socket: getSocket() };
};
