// Centralized authenticated fetch — a drop-in replacement for fetch() on our own
// API. It attaches the bearer token (from secureStorage) and the CSRF token when
// present, sends credentials, and redirects to /login on 401 — while returning a
// normal Response so existing `res.ok` / `res.json()` call sites keep working
// unchanged. Prefer the typed wrappers in lib/api/*API.ts for new code; this exists
// to harden the remaining inline fetch() call sites without rewriting their logic.
import { getAuthToken } from '../secureStorage';

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const token = getAuthToken();
  const csrf =
    typeof document !== 'undefined'
      ? document.querySelector('meta[name="csrf-token"]')?.getAttribute('content')
      : null;

  const res = await fetch(input, {
    credentials: 'include',
    ...init,
    headers: {
      ...(init.headers as Record<string, string> | undefined),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
    },
  });

  if (res.status === 401 && typeof window !== 'undefined' && !['/login', '/signup', '/pending-approval', '/change-password'].includes(window.location.pathname)) {
    window.location.href = '/login';
  }

  return res;
}

/**
 * `authFetch` that rejects on a non-2xx response, and returns parsed JSON.
 *
 * `authFetch` mirrors `fetch()` semantics deliberately — it resolves on 4xx/5xx
 * so `res.ok` call sites keep working. That is correct for callers that check
 * `res.ok`, but a caller that just `await`s it and then shows a success toast
 * reports success on every server rejection: validation failures, insufficient
 * balance and permission denials all looked like a save.
 *
 * Use this in write handlers so a rejection becomes a caught error with the
 * server's own message.
 */
export async function authFetchJson<T = any>(input: string, init: RequestInit = {}): Promise<T> {
  const res = await authFetch(input, init);

  if (!res.ok) {
    // Prefer the API's message; fall back to the status when the body is not
    // JSON (a proxy error page, say).
    let message = `Request failed with status ${res.status}`;
    try {
      const body = await res.json();
      if (body?.message) message = body.message;
      else if (body?.error) message = body.error;
    } catch {
      // Non-JSON body — the status message above is the best available.
    }
    throw new Error(message);
  }

  if (res.status === 204) return undefined as T;

  try {
    return (await res.json()) as T;
  } catch {
    return undefined as T;
  }
}

/**
 * authFetch resolves for 4xx/5xx just like fetch does, so `await authFetch(...)`
 * inside a try/catch never rejects — the catch is dead code and the success toast
 * fires on a failed write. Call this on the Response before treating a write as
 * done; it surfaces the server's own message when there is one.
 */
export async function throwIfFailed(res: Response, fallbackMessage: string): Promise<void> {
  if (res.ok) return;

  let serverMessage: string | undefined;
  try {
    const body = await res.clone().json();
    serverMessage = body?.message || body?.error;
  } catch {
    // Body is absent or not JSON (a proxy's HTML 502, an empty 404). Not an error
    // to report — it just means there is no server message to quote below.
    serverMessage = undefined;
  }

  throw new Error(serverMessage || `${fallbackMessage} (${res.status})`);
}
