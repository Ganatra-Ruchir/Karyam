// frontend/src/contexts/PermissionContext.tsx
"use client";

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useAuth } from './AuthContext';
import api from '@/lib/api';
import { getSocket } from '@/lib/socket';

interface PermissionContextType {
  permissions: string[];
  hasPermission: (permission: string) => boolean;
  hasAnyPermission: (permissions: string[]) => boolean;
  hasAllPermissions: (permissions: string[]) => boolean;
  loading: boolean;
  refreshPermissions: () => Promise<void>;
}

const PermissionContext = createContext<PermissionContextType | undefined>(undefined);

export const PermissionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const [permissions, setPermissions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchPermissions = useCallback(async () => {
    if (!user?._id) {
      setPermissions([]);
      setLoading(false);
      return;
    }

    // ROOT has all permissions — no need to fetch
    if (user.role === 'root') {
      setPermissions(['*']);
      setLoading(false);
      return;
    }

    try {
      const response = await api.get(`/rbac/users/${user._id}/permissions`);
      setPermissions(response.data.permissions || []);
    } catch (error) {
      setPermissions([]);
    } finally {
      setLoading(false);
    }
  }, [user?._id, user?.role]);

  // Fetch on user change
  useEffect(() => {
    fetchPermissions();
  }, [fetchPermissions]);

  // Listen for real-time permission/role updates via the shared socket singleton
  // No new socket connection — reuses the one owned by RealTimeContext
  useEffect(() => {
    if (!user?._id) return;

    const attach = () => {
      const s = getSocket();
      if (!s) return;

      const handler = () => fetchPermissions();
      s.on('permissions_updated', handler);
      s.on('roles_updated', handler);

      return () => {
        s.off('permissions_updated', handler);
        s.off('roles_updated', handler);
      };
    };

    // Socket may not be ready yet — retry after a short delay
    const cleanup = attach();
    if (cleanup) return cleanup;

    const timer = setTimeout(() => {
      attach();
    }, 2000);

    return () => clearTimeout(timer);
  }, [user?._id, fetchPermissions]);

  const hasPermission = (permission: string): boolean => {
    if (!user) return false;
    if (user.role === 'root' || permissions.includes('*')) return true;
    return permissions.includes(permission);
  };

  const hasAnyPermission = (perms: string[]): boolean => {
    if (!user) return false;
    if (user.role === 'root' || permissions.includes('*')) return true;
    return perms.some(p => permissions.includes(p));
  };

  const hasAllPermissions = (perms: string[]): boolean => {
    if (!user) return false;
    if (user.role === 'root' || permissions.includes('*')) return true;
    return perms.every(p => permissions.includes(p));
  };

  const refreshPermissions = async () => {
    setLoading(true);
    await fetchPermissions();
  };

  return (
    <PermissionContext.Provider value={{
      permissions,
      hasPermission,
      hasAnyPermission,
      hasAllPermissions,
      loading,
      refreshPermissions,
    }}>
      {children}
    </PermissionContext.Provider>
  );
};

export const usePermissions = () => {
  const context = useContext(PermissionContext);
  if (!context) throw new Error('usePermissions must be used within PermissionProvider');
  return context;
};
