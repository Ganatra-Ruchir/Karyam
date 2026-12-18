// frontend/src/components/ProtectedPage.tsx
"use client";

import { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { PermissionGuard, useHasPermission } from './PermissionGuard';
import { Loader2 } from 'lucide-react';

interface ProtectedPageProps {
  children: ReactNode;
  permission: string;
  createPermission?: string;
  updatePermission?: string;
  deletePermission?: string;
  redirect?: string;
}

export function ProtectedPage({ 
  children, 
  permission, 
  createPermission, 
  updatePermission, 
  deletePermission,
  redirect = '/dashboard' 
}: ProtectedPageProps) {
  return (
    <PermissionGuard permission={permission} redirect={redirect} fallback={
      <div className="flex h-screen items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    }>
      {children}
    </PermissionGuard>
  );
}

export function usePagePermissions(createPerm?: string, updatePerm?: string, deletePerm?: string) {
  const canCreate = useHasPermission(createPerm || '');
  const canUpdate = useHasPermission(updatePerm || '');
  const canDelete = useHasPermission(deletePerm || '');
  
  return { canCreate, canUpdate, canDelete };
}
