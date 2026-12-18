"use client";

import { useMemo, useState } from 'react';
import { Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/components/ui/use-toast";
import { SubmitButton } from "@/components/ui/submit-button";
import { useAuth } from '@/contexts/AuthContext';
import { MyActiveSessions } from "@/components/settings/MyActiveSessions";
import TwoStepVerificationCard from "@/components/settings/TwoStepVerificationCard";
import api from "@/lib/api/client";
import { passwordProblem, usePasswordPolicy } from "@/hooks/usePasswordPolicy";

const PASSWORD_RULES = [
  { id: 'length',    label: 'At least 8 characters',           test: (p: string) => p.length >= 8 },
  { id: 'uppercase', label: 'At least one uppercase letter',   test: (p: string) => /[A-Z]/.test(p) },
  { id: 'lowercase', label: 'At least one lowercase letter',   test: (p: string) => /[a-z]/.test(p) },
  { id: 'number',    label: 'At least one number',             test: (p: string) => /[0-9]/.test(p) },
  { id: 'special',   label: 'At least one special character',  test: (p: string) => /[^A-Za-z0-9]/.test(p) },
];

export default function SecuritySettings() {
  const { toast } = useToast();
  const { user, logout } = useAuth();
  const policy = usePasswordPolicy();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const rulesMet = useMemo(() => PASSWORD_RULES.map(r => ({ ...r, ok: r.test(newPassword) })), [newPassword]);
  const strongCount = rulesMet.filter(r => r.ok).length;

  const handleChangePassword = async () => {
    setError(null);
    if (!user?._id) return;
    if (newPassword !== confirmPassword) {
      setError("New passwords don't match");
      return;
    }
    const problem = passwordProblem(newPassword, policy);
    if (problem) {
      setError(problem);
      return;
    }
    if (newPassword === currentPassword) {
      setError('New password must differ from current password');
      return;
    }

    setSubmitting(true);
    try {
      await api.patch(`/auth/users/${user._id}/password`, { currentPassword, password: newPassword });

      toast({
        title: 'Password changed',
        description: 'All sessions were signed out. Please log in again with your new password.',
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      // Backend invalidates all sessions on password change; log out locally too.
      setTimeout(() => logout(), 1200);
    } catch (err) {
      const response = (err as { response?: { data?: { message?: string } } })?.response;
      setError(response ? response.data?.message || 'Failed to change password' : 'Network error');
    } finally {
      setSubmitting(false);
    }
  };

  const disabled =
    submitting || !currentPassword || !newPassword || !confirmPassword;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center"><ShieldCheck className="mr-2 h-5 w-5" /> Change password</CardTitle>
          <CardDescription>You will be signed out of all devices after a successful change.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Current */}
          <div className="space-y-1">
            <Label htmlFor="currentPassword">Current password</Label>
            <div className="relative">
              <Input
                id="currentPassword"
                type={showCurrent ? 'text' : 'password'}
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="pr-10"
                autoComplete="current-password"
              />
              <button
                type="button"
                onClick={() => setShowCurrent(s => !s)}
                className="absolute right-3 top-2.5 text-muted-foreground"
                aria-label={showCurrent ? 'Hide password' : 'Show password'}
              >
                {showCurrent ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {/* New */}
          <div className="space-y-1">
            <Label htmlFor="newPassword">New password</Label>
            <div className="relative">
              <Input
                id="newPassword"
                type={showNew ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="pr-10"
                autoComplete="new-password"
              />
              <button
                type="button"
                onClick={() => setShowNew(s => !s)}
                className="absolute right-3 top-2.5 text-muted-foreground"
                aria-label={showNew ? 'Hide password' : 'Show password'}
              >
                {showNew ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>

            <p className="text-xs text-muted-foreground">
              {policy?.description ?? 'Use at least 8 characters.'}
            </p>

            {newPassword && (
              <div className="mt-2 space-y-2">
                <div className="flex justify-between text-xs">
                  <span>Password strength</span>
                  <span className="font-medium">
                    {strongCount <= 1 ? 'Weak' : strongCount <= 3 ? 'Fair' : strongCount === 4 ? 'Good' : 'Strong'}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={`h-full transition-all ${
                      strongCount <= 1 ? 'w-1/5 bg-red-500'
                      : strongCount === 2 ? 'w-2/5 bg-orange-500'
                      : strongCount === 3 ? 'w-3/5 bg-yellow-500'
                      : strongCount === 4 ? 'w-4/5 bg-blue-500'
                      : 'w-full bg-green-500'
                    }`}
                  />
                </div>
                <ul className="space-y-1 text-xs">
                  {rulesMet.map(r => (
                    <li key={r.id} className="flex items-center gap-2">
                      <span className={`h-2 w-2 rounded-full ${r.ok ? 'bg-green-500' : 'bg-muted'}`} />
                      <span className={r.ok ? 'text-foreground' : 'text-muted-foreground'}>{r.label}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Confirm */}
          <div className="space-y-1">
            <Label htmlFor="confirmPassword">Confirm new password</Label>
            <div className="relative">
              <Input
                id="confirmPassword"
                type={showConfirm ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="pr-10"
                autoComplete="new-password"
              />
              <button
                type="button"
                onClick={() => setShowConfirm(s => !s)}
                className="absolute right-3 top-2.5 text-muted-foreground"
                aria-label={showConfirm ? 'Hide password' : 'Show password'}
              >
                {showConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            {error && <p className="text-sm text-error">{error}</p>}
          </div>

          <SubmitButton type="button" onClick={handleChangePassword} disabled={disabled} pending={submitting} pendingText="Changing…">
            Change password
          </SubmitButton>
        </CardContent>
      </Card>

      <TwoStepVerificationCard />

      <MyActiveSessions />
    </div>
  );
}
