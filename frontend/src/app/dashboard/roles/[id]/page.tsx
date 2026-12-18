"use client";

import React, { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import RoleGuard from '@/components/RoleGuard';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "@/hooks/use-toast";
import { Spinner } from "@/components/ui/spinner";
import { ErrorState } from "@/components/ui/error-state";
import { getErrorMessage } from "@/lib/errorHandler";
import api from '@/lib/api';
import {
  Shield,
  Key,
  FileText,
  Edit,
  ArrowLeft,
  CheckCircle2,
} from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";

interface Permission {
  _id: string;
  name: string;
  description: string;
  category: string;
}

interface Role {
  _id: string;
  name: string;
  description: string;
  permissions: string[];
  isActive: boolean;
}

const RoleViewPage = () => {
  const params = useParams();
  const router = useRouter();
  const [role, setRole] = useState<Role | null>(null);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const roleId = params.id as string;

  useEffect(() => {
    fetchRoleDetails();
    fetchPermissions();
  }, [roleId]);

  const fetchRoleDetails = async () => {
    try {
      setLoading(true);
      setError(null);
      const response = await api.get(`/rbac/roles/${roleId}`);
      setRole(response.data);
    } catch (error: unknown) {
      setError(error);
    } finally {
      setLoading(false);
    }
  };

  const fetchPermissions = async () => {
    try {
      const response = await api.get('/rbac/permissions');
      setPermissions(response.data);
    } catch (error: unknown) {
      toast({ title: "Could not load permission descriptions", description: getErrorMessage(error, "Permission names are shown instead."), variant: "destructive" });
    }
  };

  // The Roles tab opens its edit dialog for this role when it sees `editRole`.
  const handleEditRole = () => {
    router.push(`/dashboard/users?tab=roles&editRole=${encodeURIComponent(roleId)}`);
  };

  if (loading) {
    return (
      <RoleGuard requiredPermissions={['manage_roles']}>
        <PageShell>
          <Spinner center size="xl" label="Loading role details" className="min-h-[60vh]" />
        </PageShell>
      </RoleGuard>
    );
  }

  if (error || !role) {
    return (
      <RoleGuard requiredPermissions={['manage_roles']}>
        <PageShell>
          <ErrorState
            title="Failed to load role"
            error={error ?? undefined}
            message={error ? undefined : 'Role not found.'}
            fallback="Failed to fetch role details"
            onRetry={error ? fetchRoleDetails : undefined}
            actions={
              <Button onClick={() => router.push('/dashboard/users')} variant="outline">
                <ArrowLeft className="h-4 w-4 mr-2" />
                Back to Users
              </Button>
            }
          />
        </PageShell>
      </RoleGuard>
    );
  }

  return (
    <RoleGuard requiredPermissions={['manage_roles']}>
      <PageShell>
        <div className="space-y-6">
        <PageHeader
          title="Role Details"
          description={`Complete information about ${role.name}`}
          icon={Shield}
          breadcrumb={
            <Button
              variant="outline"
              size="sm"
              onClick={() => router.push('/dashboard/users')}
            >
              <ArrowLeft className="h-4 w-4 mr-2" />
              Back
            </Button>
          }
          actions={
            <Button onClick={handleEditRole}>
              <Edit className="h-4 w-4 mr-2" />
              Edit Role
            </Button>
          }
        />

        {/* Role Header Card */}
        <Card>
          <CardContent className="p-8">
            <div className="flex items-center gap-6">
              <div className={`h-24 w-24 rounded-xl flex items-center justify-center ${role.isActive ? 'bg-primary' : 'bg-muted'}`}>
                <Shield className={`h-12 w-12 ${role.isActive ? 'text-primary-foreground' : 'text-muted-foreground'}`} />
              </div>
              <div className="flex-1">
                <h2 className="text-3xl font-bold mb-2">{role.name}</h2>
                <Badge variant={role.isActive ? 'default' : 'secondary'} className="text-sm px-3 py-1">
                  {role.isActive ? 'Active' : 'Inactive'}
                </Badge>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Description Card */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileText className="h-5 w-5 text-muted-foreground" />
              Description
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-muted-foreground leading-relaxed">
              {role.description || 'No description provided'}
            </p>
          </CardContent>
        </Card>

        {/* Permissions Card */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Key className="h-5 w-5 text-muted-foreground" />
              Permissions ({role.permissions.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            {role.permissions.length > 0 ? (
              <div className="grid gap-3 md:grid-cols-2">
                {role.permissions.map((permName, idx) => {
                  const perm = permissions.find(p => p.name === permName);
                  return (
                    <div key={idx} className="flex items-start gap-3 p-4 border rounded-lg hover:bg-accent transition-colors">
                      <CheckCircle2 className="h-5 w-5 text-success mt-0.5 flex-shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-sm mb-1">{perm?.description || permName}</p>
                        <p className="text-xs text-muted-foreground font-mono truncate">{permName}</p>
                        {perm?.category && (
                          <Badge variant="outline" className="text-xs mt-2">
                            {perm.category}
                          </Badge>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="text-center py-12">
                <Key className="h-12 w-12 mx-auto text-muted-foreground mb-3 opacity-50" />
                <p className="text-muted-foreground">No permissions assigned to this role</p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Role Info Card */}
        <Card>
          <CardHeader>
            <CardTitle>Role Information</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <p className="text-sm font-medium text-muted-foreground mb-1">Role ID</p>
                <p className="font-mono text-sm">{role._id}</p>
              </div>
              <div>
                <p className="text-sm font-medium text-muted-foreground mb-1">Status</p>
                <Badge variant={role.isActive ? 'default' : 'secondary'}>
                  {role.isActive ? 'Active' : 'Inactive'}
                </Badge>
              </div>
              <div>
                <p className="text-sm font-medium text-muted-foreground mb-1">Total Permissions</p>
                <p className="font-semibold">{role.permissions.length}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        </div>
      </PageShell>
    </RoleGuard>
  );
};

export default RoleViewPage;
