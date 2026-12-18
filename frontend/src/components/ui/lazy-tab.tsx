"use client";

import React, { useState, useEffect, useRef } from "react";

interface LazyTabProps {
  /** Whether this tab is currently active */
  active: boolean;
  children: React.ReactNode;
  /** Skeleton/placeholder shown before first render */
  fallback?: React.ReactNode;
}

/**
 * LazyTab — defers rendering children until the tab is first activated.
 * Once rendered, the content stays mounted (hidden via CSS) so state is
 * preserved when switching tabs, but the initial page load only renders
 * the active tab.
 */
export function LazyTab({ active, children, fallback }: LazyTabProps) {
  const [hasBeenActive, setHasBeenActive] = useState(active);

  useEffect(() => {
    if (active && !hasBeenActive) setHasBeenActive(true);
  }, [active, hasBeenActive]);

  if (!hasBeenActive) {
    return active ? <>{fallback ?? null}</> : null;
  }

  return (
    <div style={{ display: active ? undefined : "none" }}>
      {children}
    </div>
  );
}
