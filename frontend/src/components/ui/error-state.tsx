"use client";

import * as React from "react";
import { AlertCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { getErrorMessage } from "@/lib/errorHandler";

export interface ErrorStateProps {
  /** Short headline. Default "Something went wrong". */
  title?: string;
  /** The thrown value; turned into a readable sentence. Ignored when `message` is given. */
  error?: unknown;
  /** Explicit sentence to show instead of deriving one from `error`. */
  message?: string;
  /** Shown as the fallback sentence when `error` carries nothing readable. */
  fallback?: string;
  /** Renders a "Try again" button. May be async; the button shows progress while it runs. */
  onRetry?: () => unknown | Promise<unknown>;
  retryLabel?: string;
  /** Extra actions next to retry, e.g. a link back. */
  actions?: React.ReactNode;
  /** Inline row for use inside cards and tables, instead of the centred block. */
  compact?: boolean;
  className?: string;
}

/**
 * What a list or page shows when its data failed to load — so a failure never
 * looks like "no data". Announced to assistive tech via `role="alert"`.
 *
 * @example
 * if (error) return <ErrorState error={error} fallback="Could not load leave requests" onRetry={refetch} />;
 *
 * @example
 * <ErrorState compact message="Could not load the approvers." onRetry={loadApprovers} />
 */
export function ErrorState({
  title = "Something went wrong",
  error,
  message,
  fallback = "The data could not be loaded",
  onRetry,
  retryLabel = "Try again",
  actions,
  compact = false,
  className,
}: ErrorStateProps) {
  const [retrying, setRetrying] = React.useState(false);
  const text = message ?? (error !== undefined ? getErrorMessage(error, fallback) : `${fallback}.`);

  const handleRetry = async () => {
    if (!onRetry) return;
    setRetrying(true);
    try {
      await onRetry();
    } finally {
      setRetrying(false);
    }
  };

  const retryButton = onRetry ? (
    <Button variant="outline" size={compact ? "sm" : "default"} onClick={handleRetry} loading={retrying}>
      {!retrying && <RefreshCw aria-hidden="true" />}
      {retryLabel}
    </Button>
  ) : null;

  if (compact) {
    return (
      <div
        role="alert"
        className={cn(
          "flex flex-wrap items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm",
          className
        )}
      >
        <AlertCircle className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
        <span className="flex-1 text-foreground">{text}</span>
        {retryButton}
        {actions}
      </div>
    );
  }

  return (
    <div role="alert" className={cn("flex flex-col items-center justify-center px-6 py-16 text-center", className)}>
      <div className="mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-destructive/10">
        <AlertCircle className="h-7 w-7 text-destructive" aria-hidden="true" />
      </div>
      <h3 className="mb-1.5 text-lg font-semibold text-foreground">{title}</h3>
      <p className="mb-6 max-w-md text-sm leading-relaxed text-muted-foreground">{text}</p>
      {(retryButton || actions) && (
        <div className="flex flex-wrap items-center justify-center gap-3">
          {retryButton}
          {actions}
        </div>
      )}
    </div>
  );
}

export default ErrorState;
