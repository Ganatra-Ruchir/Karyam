// frontend/src/components/PermissionGuard.tsx
"use client";

import { usePermissions } from '@/contexts/PermissionContext';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Spinner } from '@/components/ui/spinner';

interface PermissionGuardProps {
  permission?: string;
  permissions?: string[];
  requireAll?: boolean;
  fallback?: React.ReactNode;
  redirect?: string;
  children: React.ReactNode;
}

export const PermissionGuard: React.FC<PermissionGuardProps> = ({
  permission,
  permissions = [],
  requireAll = false,
  fallback = null,
  redirect,
  children
}) => {
  const { hasPermission, hasAnyPermission, hasAllPermissions, loading } = usePermissions();
  const router = useRouter();

  const permsToCheck = permission ? [permission] : permissions;
  const hasAccess = requireAll 
    ? hasAllPermissions(permsToCheck)
    : hasAnyPermission(permsToCheck);

  useEffect(() => {
    if (!loading && !hasAccess && redirect) {
      router.push(redirect);
    }
  }, [loading, hasAccess, redirect, router]);

  if (loading) {
    return <Spinner center size="lg" label="Checking access" className="py-4" />;
  }

  if (!hasAccess) {
    return <>{fallback}</>;
  }

  return <>{children}</>;
};

// Hook version for conditional rendering
export const useHasPermission = (permission: string): boolean => {
  const { hasPermission } = usePermissions();
  return hasPermission(permission);
};

export const useHasAnyPermission = (permissions: string[]): boolean => {
  const { hasAnyPermission } = usePermissions();
  return hasAnyPermission(permissions);
};

export const useHasAllPermissions = (permissions: string[]): boolean => {
  const { hasAllPermissions } = usePermissions();
  return hasAllPermissions(permissions);
};
