/**
 * Secure token storage.
 *
 * Strategy:
 * - Primary: in-memory Map (survives page re-renders, cleared on tab close)
 * - Persistent (rememberMe=true): also written to localStorage so token
 *   survives browser restarts.
 * - Session (rememberMe=false): also written to sessionStorage so token
 *   survives page refreshes within the same tab.
 *
 * Tokens are NEVER stored in a way that is accessible to third-party scripts
 * beyond what localStorage/sessionStorage already allows. For maximum security
 * in production, consider moving to httpOnly cookies set by the backend.
 */

const TOKEN_KEY = 'auth-token';
// Legacy key used by some older code paths — kept for backward compat
const LEGACY_TOKEN_KEY = 'token';

class SecureStorage {
  private static instance: SecureStorage;
  private mem = new Map<string, string>();

  private constructor() {}

  static getInstance(): SecureStorage {
    if (!SecureStorage.instance) SecureStorage.instance = new SecureStorage();
    return SecureStorage.instance;
  }

  set(key: string, value: string, persistent = false): void {
    this.mem.set(key, value);
    try {
      if (persistent) {
        localStorage.setItem(key, value);
        sessionStorage.removeItem(key);
      } else {
        sessionStorage.setItem(key, value);
        localStorage.removeItem(key);
      }
    } catch { /* storage unavailable (SSR / private mode) */ }
  }

  get(key: string): string | null {
    if (this.mem.has(key)) return this.mem.get(key)!;
    try {
      const v = localStorage.getItem(key) ?? sessionStorage.getItem(key);
      if (v) { this.mem.set(key, v); return v; }
    } catch { /* storage unavailable */ }
    return null;
  }

  remove(key: string): void {
    this.mem.delete(key);
    try {
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    } catch { /* storage unavailable */ }
  }

  clear(): void {
    this.mem.clear();
    try { localStorage.clear(); sessionStorage.clear(); } catch { /* storage unavailable */ }
  }
}

export const secureStorage = SecureStorage.getInstance();

// ── Public helpers ────────────────────────────────────────────────────────────

export const setAuthToken = (token: string, rememberMe = true): void => {
  secureStorage.set(TOKEN_KEY, token, rememberMe);
  // Keep legacy key in sync so older code paths still work
  secureStorage.set(LEGACY_TOKEN_KEY, token, rememberMe);
};

export const getAuthToken = (): string | null =>
  secureStorage.get(TOKEN_KEY) ?? secureStorage.get(LEGACY_TOKEN_KEY);

export const removeAuthToken = (): void => {
  secureStorage.remove(TOKEN_KEY);
  secureStorage.remove(LEGACY_TOKEN_KEY);
};

export const clearAllTokens = (): void => secureStorage.clear();
