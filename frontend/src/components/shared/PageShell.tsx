"use client";

import React from "react";
import { cn } from "@/lib/utils";

interface PageShellProps {
  children: React.ReactNode;
  className?: string;
  /** Remove default padding (useful for full-width content) */
  noPadding?: boolean;
  /** Maximum width constraint */
  maxWidth?: "sm" | "md" | "lg" | "xl" | "full" | "none";
}

const maxWidthClasses = {
  sm: "max-w-container-sm",
  md: "max-w-container-md",
  lg: "max-w-container-lg",
  xl: "max-w-container-xl",
  full: "max-w-container-full",
  none: "",
};

/**
 * PageShell wraps page content with consistent spacing, animation, and layout.
 * Use this as the outermost wrapper inside each page component.
 */
export function PageShell({
  children,
  className,
  noPadding = false,
  maxWidth = "none",
}: PageShellProps) {
  return (
    <div
      className={cn(
        "animate-fade-in",
        !noPadding && "p-4 md:p-6",
        maxWidth !== "none" && maxWidthClasses[maxWidth],
        maxWidth !== "none" && "mx-auto",
        className
      )}
    >
      {children}
    </div>
  );
}
