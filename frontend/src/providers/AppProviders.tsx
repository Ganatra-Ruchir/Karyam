"use client";

import React, { useEffect } from "react";
import { ThemeProvider } from "next-themes";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { setOrgTimeZone } from "@/lib/format";
import { PermissionProvider } from "@/contexts/PermissionContext";
import { RealTimeProvider } from "@/contexts/RealTimeContext";
import { Toaster } from "@/components/ui/toaster";
import { ThemeEnforcer } from "@/components/theme-enforcer";
import { ConfirmProvider } from "@/components/ui/confirm-dialog";
import { ReactQueryProvider } from "@/providers/ReactQueryProvider";

/**
 * Points `@/lib/format` at the organisation's time zone once the session
 * carries it; until then (and for sessions that never do) it stays on
 * Asia/Kolkata.
 */
function OrgTimeZoneSync() {
  const { user } = useAuth();
  const zone = (user as { orgTimeZone?: string } | null)?.orgTimeZone;
  useEffect(() => {
    setOrgTimeZone(zone);
  }, [zone]);
  return null;
}

/**
 * Every client-side provider the app needs, in dependency order.
 *
 * Kept out of `app/layout.tsx` so the root layout can stay a server component
 * and export metadata (title template, description).
 */
export function AppProviders({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange={false}
      storageKey="theme"
    >
      <ThemeEnforcer />
      <ReactQueryProvider>
        <AuthProvider>
          <OrgTimeZoneSync />
          <PermissionProvider>
            <RealTimeProvider>
              <ConfirmProvider>
                {children}
                <Toaster />
              </ConfirmProvider>
            </RealTimeProvider>
          </PermissionProvider>
        </AuthProvider>
      </ReactQueryProvider>
    </ThemeProvider>
  );
}
