"use client";

import React, { createContext, useContext, useEffect, useMemo, useRef, useState, ReactNode } from 'react';
import { disconnectSocket, initializeSocket, isSocketLive } from '@/lib/socket';
import { subscribeSocketEvent, syncRealtimeSubscriptions } from '@/lib/realtimeSubscriptions';
import { useRealtimeRefetch } from '@/hooks/useRealtimeRefetch';
import { toast } from '@/components/ui/use-toast';
import { useAuth } from './AuthContext';

// lib/socket.ts can swap its socket without telling anyone (a page calling
// initializeSocket() while disconnected); this is how soon listeners follow.
const SOCKET_SWAP_CHECK_MS = 2000;

/**
 * Owns the socket connection for the authenticated session — connecting it,
 * authenticating it (which puts this browser in the `user-<id>` room and the
 * permission rooms its events are addressed to), and leaving those rooms when
 * the session ends.
 *
 * Socket events are signals, not data: payloads carry ids and status fields
 * and the client refetches over REST. Components subscribe with
 * `useRealtimeRefetch` from `@/hooks/useRealtimeRefetch`; this context only
 * reports whether events are arriving.
 *
 * It keeps no notification list of its own. The bell in the Navbar reads the
 * notifications API and the `notification:new` event; that is the only source.
 */
interface RealTimeContextProps {
  /** The transport is connected. */
  isConnected: boolean;
  /** Connected and signed in, i.e. events addressed to this user are being delivered. */
  isLive: boolean;
  connectionError: string | null;
}

const RealTimeContext = createContext<RealTimeContextProps>({
  isConnected: false,
  isLive: false,
  connectionError: null,
});

export const useRealTime = () => useContext(RealTimeContext);

/** Payload of the project finance events: which project changed. */
interface ProjectFinanceEvent {
  projectId?: string;
}

const PROJECT_FINANCE_EVENTS = [
  'project:finance:updated',
  'project:expense:created',
  'project:expense:updated',
  'project:expense:deleted',
  'project:budget:updated',
];

/** Calls `onUpdate` (debounced) when this project's budget or expenses change. */
export const useProjectFinanceRealTime = (projectId: string, onUpdate?: () => void) => {
  useRealtimeRefetch<ProjectFinanceEvent>(PROJECT_FINANCE_EVENTS, () => onUpdate?.(), {
    enabled: !!projectId && !!onUpdate,
    filter: (payload) => payload?.projectId === projectId,
  });
};

interface RealTimeProviderProps {
  children: ReactNode;
}

export const RealTimeProvider: React.FC<RealTimeProviderProps> = ({ children }) => {
  const { user, isAuthenticated, token } = useAuth();
  const userId = user?._id ?? null;
  const [isConnected, setIsConnected] = useState(false);
  const [isLive, setIsLive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The account the socket was opened for, so a sign-out or a different
  // account signing in on this tab can drop the old rooms.
  const socketUserRef = useRef<string | null>(null);

  // Connection state, through the subscription registry so it follows the
  // socket across replacements.
  useEffect(() => {
    const unsubscribers = [
      subscribeSocketEvent('connect', () => {
        setIsConnected(true);
        setError(null);
      }),
      subscribeSocketEvent('disconnect', () => {
        setIsConnected(false);
        setIsLive(false);
      }),
      subscribeSocketEvent<Error>('connect_error', (err) => {
        setIsConnected(false);
        setIsLive(false);
        setError(err?.message || 'Could not reach the server for live updates.');
      }),
      subscribeSocketEvent('authenticated', () => {
        setIsLive(true);
        setError(null);
      }),
      subscribeSocketEvent<{ message?: string }>('auth_error', (data) => {
        setIsLive(false);
        setError(data?.message || 'Live updates could not be enabled for this session.');
      }),
      // AuthContext performs the sign-out; this says why, so a session an
      // administrator ended does not look like a crash.
      subscribeSocketEvent<{ reason?: string }>('forceLogout', (data) => {
        toast({
          title: 'You have been signed out',
          description: data?.reason || 'Your session was ended by an administrator. Sign in again to continue.',
          variant: 'destructive',
        });
      }),
    ];
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, []);

  useEffect(() => {
    if (!isAuthenticated) return;
    const interval = setInterval(syncRealtimeSubscriptions, SOCKET_SWAP_CHECK_MS);
    return () => clearInterval(interval);
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated || !userId || !token) {
      // Signed out: leave the previous user's rooms now. Otherwise the open
      // socket keeps receiving their events until the tab reloads, and the next
      // person to sign in on this tab would see them.
      if (socketUserRef.current) {
        disconnectSocket();
        syncRealtimeSubscriptions();
        socketUserRef.current = null;
        setIsConnected(false);
        setIsLive(false);
      }
      return;
    }

    if (socketUserRef.current && socketUserRef.current !== userId) {
      // A different account on the same tab: the server never removes a socket
      // from a room, so start a fresh connection rather than re-authenticate.
      disconnectSocket();
    }

    const s = initializeSocket(token);
    syncRealtimeSubscriptions();
    socketUserRef.current = userId;
    if (!s) return;

    // A socket opened earlier (e.g. by a page) may be connected but not signed
    // in; the connect handler signs in new connections itself.
    if (s.connected && !isSocketLive()) s.emit('authenticate', token);

    setIsConnected(s.connected);
    setIsLive(isSocketLive());
  }, [isAuthenticated, userId, token]);

  const value = useMemo(
    () => ({ isConnected, isLive, connectionError: error }),
    [isConnected, isLive, error]
  );

  return <RealTimeContext.Provider value={value}>{children}</RealTimeContext.Provider>;
};

export default RealTimeContext;
