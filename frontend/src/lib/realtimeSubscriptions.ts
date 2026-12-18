import { getSocket } from '@/lib/socket';

/**
 * Socket listeners that survive the socket being replaced.
 *
 * `lib/socket.ts` swaps its singleton on sign-out, on a different account
 * signing in, and when anything calls `initializeSocket()` while disconnected;
 * each swap drops every listener on the old instance. With the dashboard shell
 * mounted once, components no longer remount to re-subscribe, so listeners
 * are kept here and re-attached to whichever socket is current.
 * `RealTimeProvider` calls `syncRealtimeSubscriptions()` whenever it changes
 * the connection and checks periodically for swaps made elsewhere.
 *
 * Prefer the hooks in `@/hooks/useRealtimeRefetch` over calling this directly.
 */

type Listener = (payload: unknown) => void;
type SocketInstance = NonNullable<ReturnType<typeof getSocket>>;

const listeners = new Map<string, Set<Listener>>();
const dispatchers = new Map<string, Listener>();
let attachedTo: SocketInstance | null = null;

/** One handler per event on the socket, fanning out to every subscriber. */
const dispatcherFor = (event: string): Listener => {
  let dispatch = dispatchers.get(event);
  if (!dispatch) {
    dispatch = (payload: unknown) => {
      listeners.get(event)?.forEach((listener) => {
        try {
          listener(payload);
        } catch (error) {
          console.error(`[realtime] listener for "${event}" threw`, error);
        }
      });
    };
    dispatchers.set(event, dispatch);
  }
  return dispatch;
};

/** Attach every subscription to the current socket, if it has changed. */
export function syncRealtimeSubscriptions(): void {
  const current = getSocket();
  if (current === attachedTo) return;
  if (attachedTo) {
    for (const [event, dispatch] of dispatchers) attachedTo.off(event, dispatch);
  }
  attachedTo = current;
  if (current) {
    for (const event of listeners.keys()) current.on(event, dispatcherFor(event));
  }
}

/**
 * Listen to a socket event for as long as the returned function is not called,
 * across socket replacements.
 *
 * @example
 * useEffect(() => subscribeSocketEvent('leave:status:updated', () => reload()), []);
 */
export function subscribeSocketEvent<P = unknown>(event: string, listener: (payload: P) => void): () => void {
  let set = listeners.get(event);
  if (!set) {
    set = new Set();
    listeners.set(event, set);
    attachedTo?.on(event, dispatcherFor(event));
  }
  const entry = listener as Listener;
  set.add(entry);
  syncRealtimeSubscriptions();

  return () => {
    const current = listeners.get(event);
    if (!current) return;
    current.delete(entry);
    if (current.size === 0) {
      listeners.delete(event);
      const dispatch = dispatchers.get(event);
      if (dispatch) attachedTo?.off(event, dispatch);
      dispatchers.delete(event);
    }
  };
}
