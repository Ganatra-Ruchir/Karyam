"use client";

import React, { ReactNode, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { Spinner } from '@/components/ui/spinner';

interface RoleGuardProps {
  children: ReactNode;
  /** Every one of these permissions is required. */
  requiredPermissions?: string[];
  /** At least one of these permissions is required. */
  anyPermission?: string[];
  /** @deprecated use requiredPermissions — these were always permission names. */
  requiredRoles?: string[];
  redirectTo?: string;
}

/**
 * Gate a page on permissions. Role labels carry no authority (only root is
 * special, and hasPermission already lets root through), so there is no
 * role-rank option.
 */
const RoleGuard: React.FC<RoleGuardProps> = ({
  children,
  requiredPermissions,
  anyPermission,
  requiredRoles,
  redirectTo = '/login',
}) => {
  const { isAuthenticated, loading, hasPermission } = useAuth();
  const router = useRouter();

  const allOf = [...(requiredPermissions ?? []), ...(requiredRoles ?? [])];
  const allowed =
    allOf.every(p => hasPermission(p)) &&
    (!anyPermission || anyPermission.length === 0 || anyPermission.some(p => hasPermission(p)));

  useEffect(() => {
    if (loading) return;
    if (!isAuthenticated) router.push(redirectTo);
    else if (!allowed) router.push('/dashboard');
  }, [isAuthenticated, loading, allowed, router, redirectTo]);

  if (loading || !isAuthenticated) {
    return <Spinner center size="xl" label="Checking access" className="h-screen" />;
  }

  if (!allowed) return null;

  return <>{children}</>;
};

export default RoleGuard;
