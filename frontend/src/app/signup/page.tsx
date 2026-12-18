'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { ThemeToggle } from '@/components/ui/theme-toggle';
import { Eye, EyeOff, UserPlus, Building2, Shield, Clock, CheckCircle2 } from 'lucide-react';

export default function Signup() {
  const router = useRouter();
  const { register, signup, error: authError, isLoading: authLoading, isAuthenticated } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [isInitialSetup, setIsInitialSetup] = useState(false);
  // Set once a normal (non-bootstrap) request has been queued. Signup no longer
  // hands out an account, so there is nowhere to redirect to — the page shows
  // the outcome in place instead.
  const [submitted, setSubmitted] = useState<string | null>(null);

  // Check if this is the initial setup
  useEffect(() => {
    const checkInitialSetup = async () => {
      try {
        const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/auth/initial-setup`);
        const data = await response.json();
        setIsInitialSetup(data.isInitialSetup);
      } catch (err) {
        // Default to false if there's an error
        setIsInitialSetup(false);
      }
    };

    checkInitialSetup();
  }, []);

  // Redirect if already authenticated
  useEffect(() => {
    if (isAuthenticated) {
      router.push('/dashboard');
    }
  }, [isAuthenticated, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Validate form
    if (password !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    if (password.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }

    setLoading(true);
    setError('');

    try {
      if (isInitialSetup) {
        // Bootstrap only: the very first account in an empty system becomes root
        // and is usable immediately. There is nobody to approve it yet.
        const success = await register(name, email, password);
        if (success) {
          router.push('/login?registered=true');
        }
        return;
      }

      // Normal path: this queues an approval request. No account is usable and
      // no session is issued until an administrator assigns a role.
      const result = await signup(name, email, password);
      if (result.ok) {
        setSubmitted(result.message);
      } else {
        setError(result.message);
      }
    } catch (err: any) {
      setError(err.message || authError || 'Registration failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative h-screen flex-col items-center justify-center grid lg:max-w-none lg:grid-cols-2 lg:px-0 bg-background text-foreground">
      {/* Theme Toggle (Mobile & Desktop) */}
      <div className="absolute right-4 top-4 md:right-8 md:top-8 z-50">
        <ThemeToggle />
      </div>

      {/* Left Panel - Branding (Desktop only) */}
      <div className="relative hidden h-full flex-col bg-muted p-10 text-white lg:flex border-r border-border">
        <div className="absolute inset-0 bg-zinc-950" />
        <div className="relative z-20 flex items-center gap-2 text-xl font-bold tracking-tight">
          {isInitialSetup ? (
            <Shield className="h-6 w-6 text-primary" />
          ) : (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/karyam-logo.svg" alt="Karyam" width={28} height={28} className="w-7 h-7 object-contain" />
            </>
          )}
          Karyam
        </div>
        <div className="relative z-20 mt-auto">
          <blockquote className="space-y-2">
            <p className="text-lg font-medium leading-relaxed max-w-lg">
              {isInitialSetup
                ? "Configure your root administrator account to establish the foundational architecture of your enterprise environment."
                : "Join the premier enterprise resource planning platform and initiate absolute operational control today."
              }
            </p>
            <footer className="text-sm text-zinc-400">System Administration</footer>
          </blockquote>
        </div>
      </div>

      {/* Right Panel - Signup Form */}
      <div className="p-8 flex items-center h-full overflow-y-auto">
        <div className="mx-auto flex w-full flex-col justify-center space-y-6 sm:w-[380px] my-auto animate-fade-in py-8">
          {/* Request queued. Nothing further to do here, so the form is replaced
              outright rather than left available to submit again. */}
          {submitted ? (
            <div className="flex flex-col items-center text-center space-y-5">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/10">
                <CheckCircle2 className="h-7 w-7 text-primary" />
              </div>
              <div className="space-y-2">
                <h1 className="text-2xl font-semibold tracking-tight text-foreground">
                  Request submitted
                </h1>
                <p className="text-sm text-muted-foreground">{submitted}</p>
              </div>
              <div className="w-full rounded-lg border bg-muted/40 p-4 text-left">
                <div className="flex items-start gap-3">
                  <Clock className="h-5 w-5 text-muted-foreground mt-0.5 flex-shrink-0" />
                  <p className="text-xs text-muted-foreground">
                    An administrator has to approve your account before you can use
                    the portal. You will be emailed once a decision is made — you can
                    sign in from then on.
                  </p>
                </div>
              </div>
              <Link
                href="/login"
                className="text-sm font-medium text-primary underline-offset-4 hover:underline"
              >
                Back to sign in
              </Link>
            </div>
          ) : (
          <>
          <div className="flex flex-col space-y-2 text-center">
            {/* Mobile Logo */}
            <div className="flex justify-center mb-2 lg:hidden">
              {isInitialSetup ? (
                <Shield className="h-10 w-10 text-primary" />
              ) : (
                <Building2 className="h-10 w-10 text-primary" />
              )}
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              {isInitialSetup ? 'System Initialization' : 'Request access'}
            </h1>
            <p className="text-sm text-muted-foreground">
              {isInitialSetup
                ? 'Set up your system administrator account'
                : 'Your account will be reviewed before it is activated'
              }
            </p>
          </div>

          {/* Approval notice — set expectations before the form, not after it. */}
          {!isInitialSetup && (
            <div className="p-4 bg-muted/40 border rounded-lg">
              <div className="flex items-start gap-3">
                <Clock className="h-5 w-5 text-muted-foreground mt-0.5 flex-shrink-0" />
                <div>
                  <p className="font-semibold text-foreground text-sm">Needs approval</p>
                  <p className="text-muted-foreground text-xs mt-1">
                    Signing up does not grant access. An administrator reviews every
                    request and assigns your role before the portal opens up.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Initial Setup Notice */}
          {isInitialSetup && (
            <div className="p-4 bg-primary/5 border border-primary/20 rounded-lg">
              <div className="flex items-start gap-3">
                <Shield className="h-5 w-5 text-primary mt-0.5 flex-shrink-0" />
                <div>
                  <p className="font-semibold text-foreground text-sm">Initial System Setup</p>
                  <p className="text-muted-foreground text-xs mt-1">
                    This account will have root access to configure and manage the entire system.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Error Message */}
          {(error || authError) && (
            <div className="p-3 bg-destructive/10 border border-destructive/20 rounded-md flex items-center gap-2">
              <p className="text-destructive text-sm font-medium">{error || authError}</p>
            </div>
          )}

          {/* Signup Form */}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <label className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70 text-foreground">
                Full Name
              </label>
              <input
                type="text"
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 transition-colors"
                placeholder="John Doe"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                disabled={loading || authLoading}
              />
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70 text-foreground">
                Email
              </label>
              <input
                type="email"
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 transition-colors"
                placeholder="name@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                disabled={loading || authLoading}
              />
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70 text-foreground">
                Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 pr-10 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 transition-colors"
                  placeholder="Create a password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={8}
                  disabled={loading || authLoading}
                />
                <button
                  type="button"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors focus:outline-none"
                  onClick={() => setShowPassword(!showPassword)}
                  disabled={loading || authLoading}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70 text-foreground">
                Confirm Password
              </label>
              <div className="relative">
                <input
                  type={showConfirmPassword ? "text" : "password"}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 pr-10 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 transition-colors"
                  placeholder="Confirm your password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  disabled={loading || authLoading}
                />
                <button
                  type="button"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors focus:outline-none"
                  onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                  disabled={loading || authLoading}
                >
                  {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading || authLoading}
              className="inline-flex w-full items-center justify-center rounded-md text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 bg-primary text-primary-foreground hover:bg-primary/90 h-10 px-4 py-2 mt-2 gap-2 shadow-sm"
            >
              {loading || authLoading ? (
                <div className="h-4 w-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
              ) : (
                <UserPlus className="h-4 w-4" />
              )}
              {loading || authLoading
                ? (isInitialSetup ? 'Creating account...' : 'Submitting request...')
                : isInitialSetup
                  ? 'Initialize Admin'
                  : 'Request access'}
            </button>
          </form>

          {/* Login Link */}
          {!isInitialSetup && (
            <p className="px-8 text-center text-sm text-muted-foreground">
              Already have an account?{" "}
              <Link
                href="/login"
                className="underline underline-offset-4 hover:text-foreground transition-colors focus:outline-none font-medium"
              >
                Sign in
              </Link>
            </p>
          )}

          {/* Initial Setup Info */}
          {isInitialSetup && (
            <div className="mt-4 p-4 bg-muted/30 rounded-lg border border-border">
              <h4 className="text-foreground text-sm font-semibold mb-2 flex items-center gap-2">
                <Shield className="h-4 w-4 text-primary" />
                Admin Privileges
              </h4>
              <ul className="text-muted-foreground text-xs space-y-1.5 font-medium ml-6 list-disc">
                <li>Create and manage user accounts</li>
                <li>Configure system-wide settings</li>
                <li>Access all application features</li>
                <li>Manage roles and permissions</li>
              </ul>
            </div>
          )}
          </>
          )}
        </div>
      </div>
    </div>
  );
}