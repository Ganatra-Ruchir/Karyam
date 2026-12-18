"use client";

import { useEffect, useRef } from "react";
import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import { isSocketLive } from "@/lib/socket";
import { subscribeSocketEvent } from "@/lib/realtimeSubscriptions";

/**
 * What the server sends with a realtime event: ids and small status fields,
 * never the record (see backend utils/realtime.ts). Read ids from it to decide
 * whether the change concerns you; get the data itself from the REST endpoint.
 */
export type RealtimePayload = Record<
  string,
  string | number | boolean | null | undefined | Array<string | number | boolean | null | undefined>
>;

export interface RealtimeRefetchOptions<P = RealtimePayload> {
  /** Trailing debounce, so a burst of events refetches once. Default 300 ms; 0 refetches immediately. */
  debounceMs?: number;
  /** Subscribe only while true. Default true. */
  enabled?: boolean;
  /** Ignore events this view does not show, e.g. `p => p.projectId === projectId`. */
  filter?: (payload: P) => boolean;
  /**
   * Refetch once after the socket signs in again (a reconnect), since events
   * sent while it was down were missed. Default true.
   */
  refetchOnReconnect?: boolean;
}

// The socket's first sign-in shortly after the page loaded its data carries
// nothing the page missed; refetching then would only double the first load.
const INITIAL_SIGN_IN_GRACE_MS = 5000;

const reportFailure = (error: unknown) => {
  console.warn("[realtime] refetch failed", error);
};

/**
 * Refetch when the server signals a change.
 *
 * Subscribes to one or more socket events on the shared connection, coalesces
 * bursts with a trailing debounce, and refetches once more after a reconnect.
 * `refetch` is read through a ref, so it need not be memoised. A rejected
 * refetch is logged, not thrown: the caller's own fetch path is where errors
 * are shown.
 *
 * @example
 * const { data, refetch } = useQuery({ queryKey: ['leaves', status], queryFn: () => leaveAPI.list({ status }) });
 * useRealtimeRefetch(['leave:created', 'leave:status:updated'], refetch);
 *
 * @example
 * // Only this project's events; plain useState page.
 * useRealtimeRefetch('project:expense:updated', loadExpenses, {
 *   filter: (p) => p.projectId === projectId,
 * });
 */
export function useRealtimeRefetch<P = RealtimePayload>(
  events: string | string[],
  refetch: () => unknown,
  options: RealtimeRefetchOptions<P> = {}
): void {
  const { debounceMs = 300, enabled = true, filter, refetchOnReconnect = true } = options;

  const refetchRef = useRef(refetch);
  const filterRef = useRef(filter);
  useEffect(() => {
    refetchRef.current = refetch;
    filterRef.current = filter;
  });

  // A string key keeps an inline array literal from resubscribing every render.
  const eventKey = (Array.isArray(events) ? events : [events]).filter(Boolean).join("|");

  useEffect(() => {
    if (!enabled || !eventKey) return;

    let timer: ReturnType<typeof setTimeout> | null = null;

    const run = () => {
      timer = null;
      try {
        const result = refetchRef.current();
        if (result && typeof (result as Promise<unknown>).then === "function") {
          (result as Promise<unknown>).then(undefined, reportFailure);
        }
      } catch (error) {
        reportFailure(error);
      }
    };

    const schedule = () => {
      if (timer) clearTimeout(timer);
      if (debounceMs <= 0) {
        run();
        return;
      }
      timer = setTimeout(run, debounceMs);
    };

    const onEvent = (payload: P) => {
      const accept = filterRef.current;
      if (accept) {
        try {
          if (!accept(payload)) return;
        } catch (error) {
          // A filter that throws on an unexpected payload shape means "not ours".
          console.warn("[realtime] event filter threw", error);
          return;
        }
      }
      schedule();
    };

    const unsubscribers = eventKey.split("|").map((event) => subscribeSocketEvent<P>(event, onEvent));

    if (refetchOnReconnect) {
      const mountedAt = Date.now();
      const liveAtMount = isSocketLive();
      let signIns = 0;
      unsubscribers.push(
        subscribeSocketEvent("authenticated", () => {
          signIns += 1;
          const initialSignIn = signIns === 1 && !liveAtMount && Date.now() - mountedAt < INITIAL_SIGN_IN_GRACE_MS;
          if (!initialSignIn) schedule();
        })
      );
    }

    return () => {
      unsubscribers.forEach((unsubscribe) => unsubscribe());
      if (timer) clearTimeout(timer);
    };
  }, [eventKey, enabled, debounceMs, refetchOnReconnect]);
}

/**
 * The react-query form: invalidate these query keys when the server signals a
 * change (and after a reconnect). Active queries refetch; inactive ones are
 * marked stale.
 *
 * @example
 * useRealtimeInvalidate(['task:status:updated', 'task:assigned'], [['tasks'], ['task-stats']]);
 */
export function useRealtimeInvalidate<P = RealtimePayload>(
  events: string | string[],
  queryKeys: QueryKey[],
  options?: RealtimeRefetchOptions<P>
): void {
  const queryClient = useQueryClient();
  const keysRef = useRef(queryKeys);
  useEffect(() => {
    keysRef.current = queryKeys;
  });

  useRealtimeRefetch<P>(
    events,
    () => Promise.all(keysRef.current.map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
    options
  );
}

export default useRealtimeRefetch;
