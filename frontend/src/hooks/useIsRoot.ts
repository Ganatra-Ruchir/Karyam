"use client";

import { useAuth } from '@/contexts/AuthContext';

/**
 * Is the signed-in account the Root account?
 *
 * Used by the pages that are readable by every team member but writable only by
 * Root — the Holiday Calendar, Partners, Contacts and Messages. The server is
 * the boundary that actually enforces this (see `requireRoot`); this only keeps
 * the UI honest, so people are not shown buttons that will be refused.
 */
export function useIsRoot(): boolean {
  const { user } = useAuth();
  return user?.role === 'root';
}
