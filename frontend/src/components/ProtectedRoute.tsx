// src/components/ProtectedRoute.tsx
'use client';

import { useEffect, ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { Spinner } from '@/components/ui/spinner';

interface ProtectedRouteProps {
  children: ReactNode;
}

const ProtectedRoute = ({ children }: ProtectedRouteProps) => {
  const { loading, isAuthenticated, checkAuth, user } = useAuth();
  const router = useRouter();

  useEffect(() => {
    const verifyAuth = async () => {
      if (!loading && !isAuthenticated) {
        const authenticated = await checkAuth();
        if (!authenticated) {
          router.push('/login');
        }
      }
    };

    verifyAuth();
  }, [isAuthenticated, loading, router, checkAuth]);

  // All three account gates, enforced server-side as 403s. Redirecting here
  // means a protected page shows the right screen instead of a wall of failed
  // requests. Order matters and mirrors the server: approval first (an
  // unapproved account has nothing to onboard into), then the temporary
  // password, then the policy acknowledgements.
  useEffect(() => {
    if (loading || !isAuthenticated || !user) return;
    if (user.approvalPending) {
      router.replace('/pending-approval');
    } else if (user.mustChangePassword) {
      router.replace('/change-password');
    } else if (user.onboardingRequired) {
      router.replace('/onboarding');
    }
  }, [loading, isAuthenticated, user, router]);

  // Show loading state
  if (loading) {
    return <Spinner center size="lg" label="Checking your session" className="h-screen bg-background" />;
  }

  // Only render children if authenticated
  return isAuthenticated ? <>{children}</> : null;
};

export default ProtectedRoute;