// path: frontend/src/lib/socket.ts
import socketIOClient from "socket.io-client";
import { useEffect, useState } from "react";
import { getAuthToken } from "@/lib/secureStorage";

const API_URL = process.env.NEXT_PUBLIC_API_URL;

type Socket = ReturnType<typeof socketIOClient>;

// Global singleton
let socket: Socket | null = null;
let isConnecting = false;
let reconnectAttempts = 0;
// True once the server has joined this socket to the user's room, i.e. pushed
// events (notification:new and the like) are actually being delivered.
let socketAuthenticated = false;
const MAX_RECONNECT_ATTEMPTS = 5;

/** connect_error message the server uses when the handshake is refused. */
const SOCKET_UNAUTHORIZED = "unauthorized";
/** Window event fired when the server refuses this socket's credentials. */
export const SOCKET_UNAUTHORIZED_EVENT = "karyam:socket-unauthorized";

// Event debouncing
const eventDebounceMap = new Map<string, NodeJS.Timeout>();
const DEBOUNCE_DELAY = 300;

// Initialize socket with optimizations
export const initializeSocket = (token?: string): Socket | null => {
  if (!API_URL || process.env.NEXT_PUBLIC_KARYAM_AUTH_ONLY === "true") {
    return null;
  }

  if (socket && socket.connected) return socket;
  if (isConnecting) return socket;

  isConnecting = true;
  socketAuthenticated = false;

  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
  }

  // The server authenticates the handshake itself and refuses a socket without a
  // valid session. The callback form re-reads the token on every (re)connect, so
  // a reconnect after re-login never presents a stale one.
  socket = socketIOClient(API_URL, {
    auth: (cb: (data: object) => void) => {
      const t = (typeof window !== "undefined" ? getAuthToken() : null) || token || "";
      cb({ token: t });
    },
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: MAX_RECONNECT_ATTEMPTS,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    timeout: 10000,
    forceNew: false,
    upgrade: true,
    autoConnect: true,
  });

  socket.on("connect", () => {
    isConnecting = false;
    reconnectAttempts = 0;
    // Notify any pending useSocketEvent hooks that socket is now ready
    notifySocketReady();
  });

  socket.on("disconnect", () => {
    isConnecting = false;
    socketAuthenticated = false;
  });

  // Sent by the server once the socket has joined the user's rooms.
  socket.on("authenticated", () => {
    socketAuthenticated = true;
  });

  socket.on("connect_error", (err: Error & { data?: { code?: string } }) => {
    isConnecting = false;
    socketAuthenticated = false;
    if (err?.message === SOCKET_UNAUTHORIZED || err?.data?.code === "UNAUTHORIZED") {
      // Retrying with the same credentials cannot succeed — stop, and let the
      // auth layer decide whether the session is still good or must end.
      socket?.disconnect();
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(SOCKET_UNAUTHORIZED_EVENT));
      }
      return;
    }
    reconnectAttempts++;
    if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      socket?.disconnect();
    }
  });

  return socket;
};

// Disconnect socket safely
export const disconnectSocket = (): void => {
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
    isConnecting = false;
    socketAuthenticated = false;
  }
};

// Get socket instance
export const getSocket = (): Socket | null => socket;

// Whether pushed events are reaching this client right now.
export const isSocketLive = (): boolean => !!socket?.connected && socketAuthenticated;

// Hook for socket state
export const useSocket = (
  token?: string
): [Socket | null, boolean, string | null] => {
  const [isConnected, setIsConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const s = initializeSocket(token);

    if (!s || typeof s.on !== 'function') return;

    const onConnect = () => {
      setIsConnected(true);
      setError(null);
    };

    const onDisconnect = () => setIsConnected(false);

    const onError = (err: Error) => {
      setIsConnected(false);
      setError(err.message);
    };

    s.on("connect", onConnect);
    s.on("disconnect", onDisconnect);
    s.on("connect_error", onError);

    setIsConnected(s.connected);

    return () => {
      if (typeof s.off === 'function') {
        s.off("connect", onConnect);
        s.off("disconnect", onDisconnect);
        s.off("connect_error", onError);
      }
    };
  }, [token]);

  return [socket, isConnected, error];
};

// Listeners waiting for socket to become available
const pendingListeners: Array<() => void> = [];

export const notifySocketReady = () => {
  pendingListeners.splice(0).forEach(fn => fn());
};

// Hook for listening to specific events — retries if socket not ready yet
export const useSocketEvent = <T,>(
  event: string,
  callback: (data: T) => void,
  deps: any[] = [],
  debounce = false
): void => {
  useEffect(() => {
    let s = getSocket();
    let cleanup: (() => void) | null = null;

    const attach = () => {
      s = getSocket();
      if (!s || typeof s.on !== 'function') return;

      const handler = debounce
        ? (data: T) => {
            if (eventDebounceMap.has(event)) clearTimeout(eventDebounceMap.get(event)!);
            eventDebounceMap.set(event, setTimeout(() => {
              callback(data);
              eventDebounceMap.delete(event);
            }, DEBOUNCE_DELAY));
          }
        : callback;

      s.on(event, handler);
      cleanup = () => {
        s?.off(event, handler);
        if (eventDebounceMap.has(event)) {
          clearTimeout(eventDebounceMap.get(event)!);
          eventDebounceMap.delete(event);
        }
      };
    };

    if (s) {
      attach();
    } else {
      // Socket not ready yet — queue attach until socket is initialized
      pendingListeners.push(attach);
    }

    return () => {
      cleanup?.();
      const idx = pendingListeners.indexOf(attach);
      if (idx !== -1) pendingListeners.splice(idx, 1);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event, ...deps]);
};

// Ping server
export const pingServer = (): Promise<boolean> => {
  return new Promise((resolve) => {
    if (!socket || !socket.connected) {
      resolve(false);
      return;
    }

    const timeout = setTimeout(() => {
      resolve(false);
    }, 5000);

    socket.emit("ping", "test", (response: string) => {
      clearTimeout(timeout);
      resolve(response === "pong");
    });
  });
};

// Generic event helpers with debouncing
export const onSocketEvent = (event: string, cb: (data: any) => void, debounce = false) => {
  if (!socket) initializeSocket();
  
  const handler = debounce ? (data: any) => {
    if (eventDebounceMap.has(event)) {
      clearTimeout(eventDebounceMap.get(event)!);
    }
    eventDebounceMap.set(event, setTimeout(() => {
      cb(data);
      eventDebounceMap.delete(event);
    }, DEBOUNCE_DELAY));
  } : cb;
  
  if (socket && typeof socket.on === 'function') {
    socket.on(event, handler);
  }
  
  return () => {
    if (socket && typeof socket.off === 'function') {
      socket.off(event, handler);
    }
    if (eventDebounceMap.has(event)) {
      clearTimeout(eventDebounceMap.get(event)!);
      eventDebounceMap.delete(event);
    }
  };
};

export const emitSocketEvent = (event: string, data: any): boolean => {
  if (!socket || !socket.connected) {
    return false;
  }
  socket.emit(event, data);
  return true;
};

// ---- Event Types (for ERP) ----
export interface OrderCreatedEvent {
  _id: string;
  orderNumber: string;
  customer: { _id: string; name: string };
  totalAmount: number;
  status: string;
  createdAt: string;
}

export interface OrderUpdatedEvent {
  _id: string;
  status: string;
  updatedAt: string;
}

export interface InventoryUpdatedEvent {
  productId: { _id: string; name: string; sku: string; price: number; category: string };
  quantity: number;
  status: string;
  _id: string;
  location: string;
}

export interface LowStockEvent {
  productId: { _id: string; name: string; sku: string };
  quantity: number;
  minimumStockLevel: number;
  reorderPoint: number;
}

export interface NotificationEvent {
  id: string;
  type: string;
  message: string;
  timestamp: string;
  read: boolean;
  link?: string;
}