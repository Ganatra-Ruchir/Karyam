"use client";

import React, { useState, useEffect, useCallback } from "react";
import { useRouter, useParams } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import api from "@/lib/api/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { SubmitButton } from "@/components/ui/submit-button";
import { Spinner } from "@/components/ui/spinner";
import { ErrorState } from "@/components/ui/error-state";
import { ArrowLeft, Save, Edit, Mail } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";

interface User {
  _id: string;
  name: string;
  email: string;
  role: string;
  status?: string;
}

const errorMessage = (error: unknown, fallback: string): string => {
  const e = error as { response?: { data?: { message?: string } }; message?: string };
  return e?.response?.data?.message || e?.message || fallback;
};

export default function EditUserPage() {
  const { hasPermission, isAuthenticated } = useAuth();
  const canEdit = hasPermission("update_user");
  const { toast } = useToast();
  const router = useRouter();
  const params = useParams();
  const userId = params?.id as string;

  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);

  const fetchUser = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const { data } = await api.get(`/users/${userId}`);
      const target = data?.user;
      if (!target?._id) {
        setNotFound(true);
        return;
      }
      setUser(target);
    } catch (error: unknown) {
      if ((error as { response?: { status?: number } })?.response?.status === 404) {
        setNotFound(true);
        return;
      }
      setLoadError(error);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!isAuthenticated || !userId || !canEdit) return;
    fetchUser();
  }, [isAuthenticated, userId, canEdit, fetchUser]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;

    if (!user.name.trim() || !user.email.trim()) {
      toast({ title: "Validation Error", description: "Name and email are required", variant: "destructive" });
      return;
    }

    setSaving(true);
    try {
      await api.patch(`/auth/users/${user._id}`, { name: user.name, email: user.email });
      toast({ title: "Success", description: "User updated successfully" });
      router.push("/dashboard/users");
    } catch (error: unknown) {
      toast({ title: "Error", description: errorMessage(error, "Failed to update user"), variant: "destructive" });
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
              <Button onClick={() => router.push("/login")}>Login</Button>
            </CardContent>
          </Card>
        </div>
      </PageShell>
    );
  }

  if (!canEdit) {
    return (
      <PageShell>
        <div className="flex h-[60vh] items-center justify-center">
          <Card>
            <CardContent className="pt-6 text-center">
              <h2 className="text-xl font-semibold mb-2">Insufficient Permissions</h2>
              <Button onClick={() => router.push("/dashboard/users")}>Back to Users</Button>
            </CardContent>
          </Card>
        </div>
      </PageShell>
    );
  }

  if (loading) {
    return <PageShell><Spinner center size="lg" label="Loading user" className="h-64" /></PageShell>;
  }

  if (loadError) {
    return (
      <PageShell>
        <ErrorState error={loadError} fallback="Failed to load user" onRetry={fetchUser} />
      </PageShell>
    );
  }

  if (notFound || !user) {
    return (
      <PageShell>
        <div className="flex h-[60vh] items-center justify-center">
          <Card>
            <CardContent className="pt-6 text-center">
              <h2 className="text-xl font-semibold mb-2">User not found</h2>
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
        title="Edit User"
        description="Update user information and details"
        icon={Edit}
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
            <div>
              <Label htmlFor="name">Full Name *</Label>
              <Input
                id="name"
                value={user.name}
                onChange={(e) => setUser({ ...user, name: e.target.value })}
                required
                className="mt-1.5"
              />
            </div>
            <div>
              <Label htmlFor="email">Email Address *</Label>
              <div className="relative mt-1.5">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <Input
                  id="email"
                  type="email"
                  value={user.email}
                  onChange={(e) => setUser({ ...user, email: e.target.value })}
                  required
                  className="pl-10"
                />
              </div>
            </div>
          </CardContent>
        </Card>

        <div className="flex justify-end gap-4">
          <Button type="button" variant="outline" onClick={() => router.push("/dashboard/users")} disabled={saving}>
            Cancel
          </Button>
          <SubmitButton pending={saving} pendingText="Saving…">
            <Save className="h-4 w-4 mr-2" />
            Update User
          </SubmitButton>
        </div>
      </form>
      </div>
    </PageShell>
  );
}
