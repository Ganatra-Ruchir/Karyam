"use client";

import React, { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { usePermissions } from "@/contexts/PermissionContext";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { SubmitButton } from "@/components/ui/submit-button";
import api from "@/lib/api/client";
import { ArrowLeft, UserPlus, Mail, Lock, AlertCircle } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";

interface AssignableRole {
  _id: string;
  name: string;
  description?: string;
  permissionCount: number;
}

const NO_ROLE = "";

const errorMessage = (error: unknown, fallback: string): string => {
  const e = error as { response?: { data?: { message?: string } }; message?: string };
  return e?.response?.data?.message || e?.message || fallback;
};

export default function CreateUserPage() {
  const { isAuthenticated } = useAuth();
  const { hasPermission } = usePermissions();
  const { toast } = useToast();
  const router = useRouter();

  const [roles, setRoles] = useState<AssignableRole[]>([]);
  const [saving, setSaving] = useState(false);
  const [newUser, setNewUser] = useState({ name: "", email: "", password: "", roleId: NO_ROLE });

  // Only roles whose every permission this administrator holds — the server
  // refuses anything else, so offering it would just produce a failed submit.
  const fetchRoles = useCallback(async () => {
    try {
      const { data } = await api.get("/rbac/roles/assignable");
      setRoles(Array.isArray(data?.data) ? data.data : []);
    } catch (error: unknown) {
      toast({ title: "Could not load roles", description: errorMessage(error, "The role list is unavailable."), variant: "destructive" });
    }
  }, [toast]);

  useEffect(() => {
    if (!isAuthenticated) return;
    fetchRoles();
  }, [isAuthenticated, fetchRoles]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!newUser.name.trim() || !newUser.email.trim() || !newUser.password.trim()) {
      toast({ title: "Validation Error", description: "Name, email and password are required", variant: "destructive" });
      return;
    }
    if (newUser.password.length < 8) {
      toast({ title: "Validation Error", description: "Password must be at least 8 characters", variant: "destructive" });
      return;
    }

    setSaving(true);
    try {
      await api.post("/users", {
        name: newUser.name.trim(),
        email: newUser.email.trim(),
        password: newUser.password,
        ...(newUser.roleId ? { roleId: newUser.roleId } : {}),
      });
      toast({
        title: "User created",
        description: newUser.roleId
          ? "They will be asked to choose their own password at first sign-in."
          : "No role was given, so they can sign in but reach nothing until one is assigned in Access Control.",
      });
      router.push("/dashboard/users");
    } catch (error: unknown) {
      toast({ title: "Could not create user", description: errorMessage(error, "Failed to create user"), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <PageShell>
        <div className="flex h-[60vh] items-center justify-center">
          <Card>
            <CardContent className="pt-6 text-center">
              <h2 className="text-xl font-semibold mb-2">Access Required</h2>
              <p className="text-muted-foreground mb-4">Please log in to create users</p>
              <Button onClick={() => router.push("/login")}>Login</Button>
            </CardContent>
          </Card>
        </div>
      </PageShell>
    );
  }

  if (!hasPermission("create_user")) {
    return (
      <PageShell>
        <div className="flex h-[60vh] items-center justify-center">
          <Card>
            <CardContent className="pt-6 text-center">
              <h2 className="text-xl font-semibold mb-2">Insufficient Permissions</h2>
              <p className="text-muted-foreground mb-4">You don&apos;t have permission to create users.</p>
              <Button onClick={() => router.push("/dashboard/users")}>Back to Users</Button>
            </CardContent>
          </Card>
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell maxWidth="xl">
      <div className="space-y-6">
      <PageHeader
        title="Create New User"
        description="Add a sign-in account and choose the role that decides what it can do"
        icon={UserPlus}
        breadcrumb={
          <Button variant="outline" size="sm" onClick={() => router.push("/dashboard/users")}>
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to Users
          </Button>
        }
      />

      <form onSubmit={handleSubmit} className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>User Details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <Label htmlFor="name">Full Name *</Label>
                <Input
                  id="name"
                  value={newUser.name}
                  onChange={(e) => setNewUser({ ...newUser, name: e.target.value })}
                  placeholder="Full name"
                  maxLength={50}
                  required
                  className="mt-1.5"
                />
              </div>
              <div>
                <Label htmlFor="email">Official Email *</Label>
                <div className="relative mt-1.5">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  <Input
                    id="email"
                    type="email"
                    value={newUser.email}
                    onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
                    placeholder="name@company.com"
                    required
                    className="pl-10"
                  />
                </div>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <Label htmlFor="password">Temporary Password *</Label>
                <div className="relative mt-1.5">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  <Input
                    id="password"
                    type="password"
                    value={newUser.password}
                    onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                    placeholder="••••••••"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    className="pl-10"
                  />
                </div>
                <p className="text-xs text-muted-foreground mt-1.5">
                  At least 8 characters, and the organisation&apos;s password policy applies. They choose their own at first sign-in.
                </p>
              </div>
              <div>
                <Label htmlFor="role">Role</Label>
                <select
                  id="role"
                  value={newUser.roleId}
                  onChange={(e) => setNewUser({ ...newUser, roleId: e.target.value })}
                  className="mt-1.5 flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                >
                  <option value={NO_ROLE}>No role yet</option>
                  {roles.map((role) => (
                    <option key={role._id} value={role._id}>
                      {role.name} ({role.permissionCount} permission{role.permissionCount === 1 ? "" : "s"})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-start gap-3">
              <AlertCircle className="h-5 w-5 flex-shrink-0 mt-0.5 text-primary" />
              <div className="text-sm text-muted-foreground space-y-1">
                <p className="font-semibold text-foreground">What a role does</p>
                <p>
                  A role is a set of permissions created under Access Control. You can only give a role whose
                  permissions you hold yourself. Without one the account can sign in but reach nothing.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <div className="flex justify-end gap-4">
          <Button type="button" variant="outline" onClick={() => router.push("/dashboard/users")} disabled={saving}>
            Cancel
          </Button>
          <SubmitButton pending={saving} pendingText="Creating…">
            <UserPlus className="h-4 w-4 mr-2" />
            Create User
          </SubmitButton>
        </div>
      </form>
      </div>
    </PageShell>
  );
}
