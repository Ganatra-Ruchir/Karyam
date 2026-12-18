"use client";

import React, { createContext, useContext, useState, useEffect } from 'react';
import { setAuthToken, getAuthToken, removeAuthToken } from '@/lib/secureStorage';
import { getSocket, disconnectSocket, initializeSocket, SOCKET_UNAUTHORIZED_EVENT } from '@/lib/socket';

export enum UserRole {
  ROOT = 'root',
  SUPER_ADMIN = 'super_admin',
  ADMIN = 'admin',
  MANAGER = 'manager',
  TEAM_MEMBER = 'teamMember',
  NORMAL = 'normal',
  CUSTOM = 'custom',
  /** Self-service signup awaiting approval. Grants nothing. */
  PENDING = 'pending'
}

interface User {
  _id: string;
  name: string;
  email: string;
  role: string;
  avatarUrl?: string;
  permissions?: string[];
  /**
   * Set on accounts created for a new team member, which are issued a temporary
   * password by email. The backend refuses every request from such an account
   * (403 PASSWORD_CHANGE_REQUIRED) until the holder sets their own password, so
   * the client must route them to /change-password before anything else.
   */
  mustChangePassword?: boolean;
  /**
   * Set on a new joiner until every mandatory policy has been acknowledged. The
   * backend refuses everything outside the onboarding flow (403
   * ONBOARDING_REQUIRED) while it is true, so the client must route them to
   * /onboarding. Applies after the password change, not instead of it.
   */
  onboardingRequired?: boolean;
  /**
   * Set while a self-service signup is still waiting on an approver. The backend
   * refuses every route outside /auth/me, /auth/check and /auth/logout with 403
   * APPROVAL_PENDING until a role is assigned, so the client must route these
   * accounts to /pending-approval. Applies before the password and onboarding
   * gates — there is nothing to onboard into yet.
   */
  approvalPending?: boolean;
  status?: string;
  signupRequestedAt?: string;
  /** The organisation's idle timeout; the client signs out after this long without activity. */
  sessionTimeoutMinutes?: number;
  /** IANA zone the organisation's working day is measured in (from the server). */
  orgTimeZone?: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Sign-in waiting on its second step: a code from the person's authenticator
 * app (`totp`), or first-time set-up of one (`enroll`) when the organisation
 * requires two-step verification.
 */
export interface MfaChallenge {
  mfaToken: string;
  method: 'totp' | 'enroll';
  rememberMe: boolean;
}

export interface MfaEnrollmentKey {
  secret: string;
  otpauthUrl: string;
}

interface AuthContextType {
  user: User | null;
  token: string | null;
  /**
   * Password step. Resolves true when signed in; false on failure or when a
   * sign-in code is now required (`mfaChallenge` is then set).
   */
  login: (email: string, password: string, rememberMe?: boolean) => Promise<boolean>;
  mfaChallenge: MfaChallenge | null;
  /** Authenticator or recovery code for an enrolled account. */
  verifyMfaCode: (code: string) => Promise<boolean>;
  /** Enrolment at sign-in: a new key to add to the authenticator app. */
  startMfaEnrollment: () => Promise<MfaEnrollmentKey | null>;
  /** Confirms the first code; resolves the recovery codes to show (once). */
  confirmMfaEnrollment: (code: string) => Promise<string[] | null>;
  /** Signs in after the recovery codes have been shown. */
  finishMfaEnrollment: () => Promise<void>;
  cancelMfa: () => void;
  logout: () => void;
  register: (name: string, email: string, password: string) => Promise<boolean>;
  /**
   * Public self-service signup. Unlike `register` this needs no authentication
   * and issues no session — it queues an approval request and returns.
   */
  signup: (name: string, email: string, password: string) => Promise<{ ok: boolean; message: string }>;
  error: string | null;
  isLoading: boolean;
  loading: boolean;
  isAuthenticated: boolean;
  hasMinimumRole: (requiredRole: UserRole) => boolean;
  hasPermission: (permission: string) => boolean;
  updateUserRole: (newRole: string) => void;
  updateUser: (updates: Partial<User>) => void;
  checkAuth: () => Promise<boolean>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000';
// Used until the server reports the organisation's own timeout.
const DEFAULT_INACTIVITY_MINUTES = 30;

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [mfaChallenge, setMfaChallenge] = useState<MfaChallenge | null>(null);
  // Session issued by enrolment, held until the recovery codes are dismissed.
  const pendingEnrollmentSession = React.useRef<{ user: User; token: string } | null>(null);
  const inactivityTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const inactivityMs = React.useRef(DEFAULT_INACTIVITY_MINUTES * 60_000);

  // Match the server's idle timeout so the client signs out when the server
  // would stop honouring the session anyway.
  useEffect(() => {
    const minutes = user?.sessionTimeoutMinutes;
    inactivityMs.current = (minutes && minutes > 0 ? minutes : DEFAULT_INACTIVITY_MINUTES) * 60_000;
  }, [user?.sessionTimeoutMinutes]);

  // ── Inactivity auto-logout ──────────────────────────────────────────────────
  const resetInactivityTimer = React.useCallback(() => {
    if (inactivityTimer.current) clearTimeout(inactivityTimer.current);
    inactivityTimer.current = setTimeout(() => {
      // logout is defined below — captured via ref to avoid stale closure
      logoutRef.current?.();
    }, inactivityMs.current);
  }, []);

  // We use a ref so the inactivity timer can call logout without a stale closure
  const logoutRef = React.useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!isAuthenticated) return;
    const events = ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'];
    events.forEach(e => window.addEventListener(e, resetInactivityTimer, { passive: true }));
    resetInactivityTimer();
    return () => {
      events.forEach(e => window.removeEventListener(e, resetInactivityTimer));
      if (inactivityTimer.current) clearTimeout(inactivityTimer.current);
    };
  }, [isAuthenticated, resetInactivityTimer]);

  // Load token from secure storage on mount
  useEffect(() => {
    const savedToken = getAuthToken();
    if (savedToken) {
      setToken(savedToken);
      getCurrentUser(savedToken);
    } else {
      setInitialLoading(false);
    }
  }, []);

  // Listen for role/permission updates and force-logout via the shared socket.
  // All three events are emitted to the user's own room (`user-<userId>`), so any
  // event we receive on this connection is for us — no per-user ID check needed.
  // Backend emitters:
  //   - userController.updateUserRole       → 'roleUpdated' { userId, newRole }
  //   - rbacController.assignRolesToUser    → 'roles_updated' { roleIds }
  //   - rbacController.assignPermissionsToUser → 'permissions_updated' { permissions }
  // We resync by re-fetching /api/auth/me; the backend invalidates its auth cache
  // and we get the freshly-populated permission list.
  useEffect(() => {
    if (!isAuthenticated || !user) return;

    const s = getSocket();
    if (!s) return;

    const onRoleUpdated = (data: { userId?: string; newRole?: string }) => {
      // Optimistic local update for instant UI; full refetch below also runs.
      if (data?.newRole) updateUserRole(data.newRole);
      const t = getAuthToken();
      if (t) getCurrentUser(t);
    };

    const onRolesOrPermissionsChanged = () => {
      const t = getAuthToken();
      if (t) getCurrentUser(t);
    };

    const onForceLogout = () => {
      // Room-scoped — if delivered, it's for us.
      logout();
    };

    s.on('roleUpdated', onRoleUpdated);
    s.on('roles_updated', onRolesOrPermissionsChanged);
    s.on('permissions_updated', onRolesOrPermissionsChanged);
    s.on('forceLogout', onForceLogout);

    return () => {
      s.off('roleUpdated', onRoleUpdated);
      s.off('roles_updated', onRolesOrPermissionsChanged);
      s.off('permissions_updated', onRolesOrPermissionsChanged);
      s.off('forceLogout', onForceLogout);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, user?._id]);

  // The server refused the realtime connection's credentials. Either the
  // session has ended (sign out) or the socket held a stale token (reconnect
  // with the current one) — /auth/me decides which. One retry per minute at
  // most, so a refusal loop cannot hammer the API.
  const lastSocketRetry = React.useRef(0);
  useEffect(() => {
    if (!isAuthenticated) return;
    const onSocketUnauthorized = async () => {
      const stillValid = await checkAuth();
      if (!stillValid) {
        logoutRef.current?.();
        return;
      }
      if (Date.now() - lastSocketRetry.current < 60_000) return;
      lastSocketRetry.current = Date.now();
      disconnectSocket();
      initializeSocket(getAuthToken() ?? undefined);
    };
    window.addEventListener(SOCKET_UNAUTHORIZED_EVENT, onSocketUnauthorized);
    return () => window.removeEventListener(SOCKET_UNAUTHORIZED_EVENT, onSocketUnauthorized);
  }, [isAuthenticated]);

  const getCurrentUser = async (authToken: string) => {
    try {
      const response = await fetch(`${API_URL}/api/auth/me`, {
        headers: { 'Authorization': `Bearer ${authToken}`, 'Content-Type': 'application/json' },
        credentials: 'include',
      });

      if (response.ok) {
        const data = await response.json();
        if (data.success) {
          setUser(data.user);
          setIsAuthenticated(true);
        } else {
          removeAuthToken();
          setToken(null);
          setIsAuthenticated(false);
        }
      } else {
        removeAuthToken();
        setToken(null);
        setIsAuthenticated(false);
      }
    } catch {
      removeAuthToken();
      setToken(null);
      setIsAuthenticated(false);
    } finally {
      setInitialLoading(false);
    }
  };

  /** Store a freshly issued session. Shared by the password and code steps. */
  const acceptSession = async (data: { user: User; token: string }, rememberMe: boolean) => {
    setMfaChallenge(null);
    setUser(data.user);
    setToken(data.token);
    setIsAuthenticated(true);
    setAuthToken(data.token, rememberMe);

    try {
      const { logActivity } = await import('@/lib/activityLogger');
      await logActivity({ action: 'login', resource: 'auth', details: `User ${data.user.email} logged in`, status: 'success' });
    } catch { /* non-critical */ }
  };

  const postAuth = async (path: string, body: unknown) => {
    const response = await fetch(`${API_URL}/api/auth/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    return { response, data };
  };

  const login = async (email: string, password: string, rememberMe = true): Promise<boolean> => {
    setError(null);
    setIsLoading(true);

    try {
      const { response, data } = await postAuth('login', { email, password });

      if (response.ok && data.success && data.mfaRequired) {
        setMfaChallenge({
          mfaToken: data.mfaToken,
          method: data.method === 'enroll' ? 'enroll' : 'totp',
          rememberMe,
        });
        return false;
      }
      if (response.ok && data.success) {
        await acceptSession(data, rememberMe);
        return true;
      }
      setError(data.message || 'Login failed');
      return false;
    } catch (err: unknown) {
      setError(err instanceof Error && err.message ? err.message : 'Network error occurred');
      return false;
    } finally {
      setIsLoading(false);
    }
  };

  /** A challenge that can no longer be answered: start the sign-in again. */
  const challengeEnded = (status: number, code?: string) =>
    status === 423 || status === 403 || code === 'MFA_CHALLENGE_EXPIRED';

  const verifyMfaCode = async (code: string): Promise<boolean> => {
    if (!mfaChallenge) return false;
    setError(null);
    setIsLoading(true);
    try {
      const { response, data } = await postAuth('login/verify-otp', { mfaToken: mfaChallenge.mfaToken, code });
      if (response.ok && data.success) {
        await acceptSession(data, mfaChallenge.rememberMe);
        return true;
      }
      setError(data.message || 'That code could not be checked');
      if (challengeEnded(response.status, data.code)) setMfaChallenge(null);
      return false;
    } catch {
      setError('Network error occurred');
      return false;
    } finally {
      setIsLoading(false);
    }
  };

  const startMfaEnrollment = async (): Promise<MfaEnrollmentKey | null> => {
    if (!mfaChallenge) return null;
    setError(null);
    try {
      const { response, data } = await postAuth('login/mfa/enroll', { mfaToken: mfaChallenge.mfaToken });
      if (response.ok && data.success) return { secret: data.secret, otpauthUrl: data.otpauthUrl };
      setError(data.message || 'Two-step set-up could not be started');
      if (challengeEnded(response.status, data.code)) setMfaChallenge(null);
      return null;
    } catch {
      setError('Network error occurred');
      return null;
    }
  };

  const confirmMfaEnrollment = async (code: string): Promise<string[] | null> => {
    if (!mfaChallenge) return null;
    setError(null);
    setIsLoading(true);
    try {
      const { response, data } = await postAuth('login/mfa/confirm', { mfaToken: mfaChallenge.mfaToken, code });
      if (response.ok && data.success) {
        pendingEnrollmentSession.current = { user: data.user, token: data.token };
        return Array.isArray(data.recoveryCodes) ? data.recoveryCodes : [];
      }
      setError(data.message || 'That code could not be checked');
      if (challengeEnded(response.status, data.code)) setMfaChallenge(null);
      return null;
    } catch {
      setError('Network error occurred');
      return null;
    } finally {
      setIsLoading(false);
    }
  };

  const finishMfaEnrollment = async () => {
    const pending = pendingEnrollmentSession.current;
    if (!pending || !mfaChallenge) return;
    pendingEnrollmentSession.current = null;
    await acceptSession(pending, mfaChallenge.rememberMe);
  };

  const cancelMfa = () => {
    pendingEnrollmentSession.current = null;
    setMfaChallenge(null);
    setError(null);
  };

  const register = async (name: string, email: string, password: string): Promise<boolean> => {
    setError(null);
    setIsLoading(true);

    try {
      const setupCheck = await fetch(`${API_URL}/api/auth/initial-setup`);
      const setupData = await setupCheck.json();
      const endpoint = setupData.isInitialSetup ? '/api/auth/initial-setup' : '/api/auth/register';

      const headers: HeadersInit = { 'Content-Type': 'application/json' };
      if (!setupData.isInitialSetup && token) headers['Authorization'] = `Bearer ${token}`;

      const response = await fetch(`${API_URL}${endpoint}`, {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({ name, email, password }),
      });

      const data = await response.json();

      if (response.ok && data.success) return true;
      setError(data.message || 'Registration failed');
      return false;
    } catch (err: any) {
      setError(err.message || 'Network error occurred');
      return false;
    } finally {
      setIsLoading(false);
    }
  };

  /**
   * Public signup. Deliberately does not log the applicant in: the backend
   * creates a `pending` account that can reach nothing until an approver
   * assigns it a role. The response is intentionally the same whether or not
   * the address was already registered, so the form cannot be used to discover
   * who has an account.
   */
  const signup = async (
    name: string,
    email: string,
    password: string,
  ): Promise<{ ok: boolean; message: string }> => {
    setError(null);
    setIsLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, password }),
      });
      const data = await response.json().catch(() => ({}));

      if (response.ok && data.success) {
        return { ok: true, message: data.message || 'Your request has been submitted for approval.' };
      }
      const message = data.message || 'Could not submit your request';
      setError(message);
      return { ok: false, message };
    } catch (err: any) {
      const message = err.message || 'Network error occurred';
      setError(message);
      return { ok: false, message };
    } finally {
      setIsLoading(false);
    }
  };

  const logout = async () => {
    if (inactivityTimer.current) clearTimeout(inactivityTimer.current);
    const currentToken = getAuthToken();
    try {
      // The bearer token identifies which session to end server-side; without it
      // the session row (and its sockets) outlived the logout.
      await fetch(`${API_URL}/api/auth/logout`, {
        method: 'POST',
        credentials: 'include',
        headers: currentToken ? { Authorization: `Bearer ${currentToken}` } : undefined,
      });
    } catch { /* the local sign-out below still happens */ } finally {
      disconnectSocket();
      if (user) {
        try {
          const { logActivity } = await import('@/lib/activityLogger');
          await logActivity({ action: 'logout', resource: 'auth', details: `User ${user.email} logged out`, status: 'success' });
        } catch { /* non-critical */ }
      }
      setUser(null);
      setToken(null);
      setIsAuthenticated(false);
      removeAuthToken();
    }
  };

  // Keep logoutRef in sync so inactivity timer can call it
  React.useEffect(() => { logoutRef.current = logout; });

  // Per the project's auth philosophy, the only intrinsically privileged role is ROOT.
  // Every other "rank" is a UX label; real gating happens via hasPermission().
  // This helper is kept only for legacy call sites; new code should call hasPermission.
  const hasMinimumRole = (requiredRole: UserRole): boolean => {
    if (!user) return false;
    if (user.role === UserRole.ROOT) return true;
    if (requiredRole === UserRole.ROOT) return false;
    return user.role === requiredRole;
  };

  const hasPermission = (permission: string): boolean => {
    if (!user) return false;
    if (user.role === UserRole.ROOT) return true;
    return user.permissions?.includes(permission) || false;
  };

  const updateUserRole = (newRole: string) => {
    if (user) setUser({ ...user, role: newRole });
  };

  const updateUser = (updates: Partial<User>) => {
    if (user) setUser({ ...user, ...updates });
  };

  const checkAuth = async (): Promise<boolean> => {
    const savedToken = getAuthToken();
    if (!savedToken) return false;

    try {
      const response = await fetch(`${API_URL}/api/auth/me`, {
        headers: { 'Authorization': `Bearer ${savedToken}`, 'Content-Type': 'application/json' },
        credentials: 'include',
      });

      if (response.ok) {
        const data = await response.json();
        if (data.success) {
          setUser(data.user);
          setToken(savedToken);
          setIsAuthenticated(true);
          return true;
        }
      }

      removeAuthToken();
      setToken(null);
      setIsAuthenticated(false);
      return false;
    } catch {
      removeAuthToken();
      setToken(null);
      setIsAuthenticated(false);
      return false;
    }
  };

  return (
    <AuthContext.Provider value={{
      user, token, login, logout, register, signup, error,
      mfaChallenge, verifyMfaCode, startMfaEnrollment, confirmMfaEnrollment, finishMfaEnrollment, cancelMfa,
      isLoading,
      loading: initialLoading || isLoading,
      isAuthenticated,
      hasMinimumRole,
      hasPermission,
      updateUserRole,
      updateUser,
      checkAuth,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) throw new Error('useAuth must be used within an AuthProvider');
  return context;
}
