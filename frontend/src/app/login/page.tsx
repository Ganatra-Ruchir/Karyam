//frontend/src/app/login/page.tsx

"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { usePasswordPolicy } from "@/hooks/usePasswordPolicy";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Eye, EyeOff, LogIn, Building2 } from "lucide-react";
import MfaLoginStep from "@/components/auth/MfaLoginStep";


const Login = () => {
  const router = useRouter();
  const { login, error, isAuthenticated, loading, user, mfaChallenge } = useAuth();
  const policy = usePasswordPolicy();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [isLoading, setIsLoading] = useState(false);

  // Redirect once authenticated. Three gates apply in order, and the backend
  // 403s every other route until each is cleared: a self-service signup must be
  // approved, then the emailed temporary password must be replaced, then every
  // mandatory policy must be acknowledged.
  useEffect(() => {
    if (!loading && isAuthenticated) {
      if (user?.approvalPending) {
        router.push('/pending-approval');
      } else if (user?.mustChangePassword) {
        router.push('/change-password');
      } else if (user?.onboardingRequired) {
        router.push('/onboarding');
      } else {
        router.push('/dashboard');
      }
    }
  }, [loading, isAuthenticated, user, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    try {
      // Redirecting here would race the effect above: `user` has not landed in
      // context yet, so a first-login account would be sent to /dashboard before
      // mustChangePassword is readable. Let the effect route it.
      await login(email, password, rememberMe);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen flex-col items-center justify-center grid lg:max-w-none lg:grid-cols-2 lg:px-0 bg-background text-foreground">
      {/* Theme Toggle */}
      <div className="absolute right-4 top-4 md:right-8 md:top-8 z-50">
        <ThemeToggle />
      </div>

      {/* Left Panel - Branding (Desktop only) */}
      <div className="relative hidden h-full flex-col p-10 lg:flex border-r border-border overflow-hidden text-sky-950 dark:text-sky-50">
        {/* Light blue wash. Kept theme-aware: the panel is light blue in light mode
            and a deep blue in dark mode, so the theme toggle still means something. */}
        <div className="absolute inset-0 bg-gradient-to-br from-sky-100 via-blue-100 to-blue-200 dark:from-slate-900 dark:via-slate-900 dark:to-blue-950" />

        {/* Decorative elements */}
        <div className="absolute inset-0 dot-pattern opacity-[0.04] dark:opacity-[0.03]" />
        <div className="absolute top-0 right-0 w-96 h-96 bg-sky-300/40 dark:bg-blue-500/10 rounded-full blur-3xl" />
        <div className="absolute bottom-0 left-0 w-80 h-80 bg-blue-300/40 dark:bg-indigo-500/10 rounded-full blur-3xl" />

        {/* Logo */}
        <div className="relative z-20 flex items-center gap-2.5">
          <div className="w-9 h-9 flex items-center justify-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/karyam-logo.svg" alt="Karyam" width={36} height={36} className="w-9 h-9 object-contain" />
          </div>
          <span className="text-xl font-bold tracking-tight">Karyam</span>
        </div>

        {/* Tagline */}
        <div className="relative z-20 mt-auto">
          <p className="text-2xl font-semibold leading-snug max-w-lg text-balance">
            Engineered for Performance, Growth, and Impact
          </p>
          <p className="mt-3 text-sm font-medium text-sky-800 dark:text-sky-300">
            Exclusively for Elixir Foundation
          </p>
        </div>
      </div>

      {/* Right Panel - Login Form */}
      <div className="flex items-center justify-center p-6 sm:p-8 min-h-screen lg:min-h-0">
        <div className="mx-auto flex w-full flex-col justify-center space-y-6 sm:w-[400px] animate-fade-in">
          {/* Header */}
          <div className="flex flex-col space-y-2 text-center">
            {/* Mobile Logo */}
            <div className="flex justify-center mb-3 lg:hidden">
              <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center">
                <Building2 className="h-6 w-6 text-primary" />
              </div>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              {mfaChallenge ? (mfaChallenge.method === "enroll" ? "Set up two-step verification" : "Two-step verification") : "Welcome back"}
            </h1>
            <p className="text-sm text-muted-foreground">
              {mfaChallenge
                ? mfaChallenge.method === "enroll"
                  ? "Your organisation requires a code from an authenticator app at sign-in. Set it up once to continue."
                  : "Enter the 6-digit code from your authenticator app."
                : "Enter your credentials to sign in to your account"}
            </p>

            {/* The branding panel that carries the tagline is desktop-only, so
                restate it here rather than let it vanish on phones. */}
            <div className="pt-2 lg:hidden">
              <p className="text-sm font-semibold text-foreground text-balance">
                Engineered for Performance, Growth, and Impact
              </p>
              <p className="mt-1 text-xs font-medium text-sky-700 dark:text-sky-300">
                Exclusively for Elixir Foundation
              </p>
            </div>
          </div>

          {/* Error Message */}
          {error && (
            <div className="p-3 bg-error-subtle border border-red-200 dark:border-red-800 rounded-lg flex items-center gap-2 animate-slide-up" role="alert">
              <div className="w-1.5 h-1.5 rounded-full bg-error flex-shrink-0" />
              <p className="text-error text-sm font-medium">{error}</p>
            </div>
          )}

          {mfaChallenge ? (
            <MfaLoginStep />
          ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="email" className="text-sm font-medium text-foreground">
                Login ID or email
              </label>
              <Input
                id="email"
                type="text"
                placeholder="root or email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                disabled={isLoading}
                autoComplete="username"
                className="h-10"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label htmlFor="password" className="text-sm font-medium text-foreground">
                  Password
                </label>
                {policy?.allowPasswordReset !== false && (
                  <Link
                    href="/forgot-password"
                    className="text-sm font-medium text-primary hover:text-primary/80 underline-offset-4 hover:underline rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Forgot password?
                  </Link>
                )}
              </div>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  disabled={isLoading}
                  autoComplete="current-password"
                  className="h-10 pr-10"
                />
                <button
                  type="button"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm p-0.5"
                  onClick={() => setShowPassword(!showPassword)}
                  disabled={isLoading}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="flex items-center pt-1">
              <input
                type="checkbox"
                id="rememberMe"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="h-4 w-4 rounded border-input ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 accent-primary cursor-pointer"
                disabled={isLoading}
              />
              <label htmlFor="rememberMe" className="ml-2 text-sm text-foreground font-medium leading-none cursor-pointer select-none">
                Remember me
              </label>
            </div>

            <Button
              type="submit"
              disabled={isLoading}
              loading={isLoading}
              className="w-full h-10 mt-4"
              size="lg"
            >
              {!isLoading && <LogIn className="h-4 w-4" />}
              {isLoading ? "Signing in..." : "Sign In"}
            </Button>
          </form>
          )}

          <p className="text-center text-sm text-muted-foreground">
            Don&apos;t have an account?{" "}
            <button
              onClick={() => router.push("/signup")}
              className="font-medium text-primary hover:text-primary/80 underline underline-offset-4 transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
            >
              Sign up
            </button>
          </p>
        </div>
      </div>
    </div>
  );
};

export default Login;
