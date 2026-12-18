"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { SubmitButton } from "@/components/ui/submit-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Eye, EyeOff, KeyRound } from "lucide-react";
import api from "@/lib/api/client";
import { passwordProblem, usePasswordPolicy } from "@/hooks/usePasswordPolicy";

/**
 * First-login password change.
 *
 * Accounts created for a new team member are issued a temporary password by
 * email and carry `mustChangePassword`. The backend refuses every other route
 * for such an account, so this page is the only way forward.
 *
 * Changing the password invalidates every session server-side, so the user is
 * sent back to /login afterwards rather than into the dashboard.
 */
export default function ChangePasswordPage() {
  const router = useRouter();
  const { user, loading, isAuthenticated, logout } = useAuth();
  const policy = usePasswordPolicy();

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (loading) return;
    if (!isAuthenticated) {
      router.replace("/login");
      return;
    }
    // Reachable deliberately by anyone who wants to change their password; only
    // bounce out if they arrived here with nothing to do and no intent. A new
    // joiner who has cleared this gate still owes their policy acknowledgments.
    if (user && !user.mustChangePassword) {
      router.replace(user.onboardingRequired ? "/onboarding" : "/dashboard");
    }
  }, [loading, isAuthenticated, user, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const problem = passwordProblem(newPassword, policy);
    if (problem) {
      setError(problem);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("The two passwords do not match.");
      return;
    }
    if (newPassword === currentPassword) {
      setError("Your new password must be different from the temporary one.");
      return;
    }
    if (!user?._id) {
      setError("Your session has expired. Please sign in again.");
      return;
    }

    setIsSubmitting(true);
    try {
      await api.patch(`/auth/users/${user._id}/password`, { currentPassword, password: newPassword });

      // The server dropped every session for this user, so the token in hand is
      // already dead. Clear it locally and start a clean sign-in.
      logout();
      router.replace("/login");
    } catch (err) {
      const response = (err as { response?: { data?: { message?: string } } })?.response;
      setError(
        response
          ? response.data?.message || "We could not change your password. Please try again."
          : "We could not reach the server. Please check your connection and try again.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loading || !isAuthenticated) return null;

  return (
    <div className="relative min-h-screen flex items-center justify-center bg-background text-foreground px-4">
      <div className="absolute right-4 top-4 md:right-8 md:top-8 z-50">
        <ThemeToggle />
      </div>

      <Card className="w-full max-w-md">
        <CardHeader className="space-y-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-primary/10">
            <KeyRound className="h-5 w-5 text-primary" aria-hidden="true" />
          </div>
          <CardTitle>Choose a new password</CardTitle>
          <CardDescription>
            Your account was set up with a temporary password. Please choose your own before
            continuing.
          </CardDescription>
        </CardHeader>

        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div className="rounded-md bg-error-subtle p-3 text-sm" role="alert">
                {error}
              </div>
            )}

            <div>
              <Label htmlFor="currentPassword">Temporary password</Label>
              <Input
                id="currentPassword"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="mt-1.5"
                required
              />
            </div>

            <div>
              <Label htmlFor="newPassword">New password</Label>
              <div className="relative mt-1.5">
                <Input
                  id="newPassword"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded-sm p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                {policy?.description ?? "At least 8 characters."}
              </p>
            </div>

            <div>
              <Label htmlFor="confirmPassword">Confirm new password</Label>
              <Input
                id="confirmPassword"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="mt-1.5"
                required
              />
            </div>

            <SubmitButton className="w-full" pending={isSubmitting} pendingText="Saving…">
              Set password and sign in
            </SubmitButton>

            <p className="text-center text-xs text-muted-foreground">
              You will be asked to sign in again with your new password.
            </p>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
