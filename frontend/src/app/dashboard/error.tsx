"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

/**
 * A page under /dashboard threw while rendering. The dashboard layout (sidebar,
 * navbar) stays mounted around this, so the person can still navigate away.
 */
export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[dashboard render error]", error);
  }, [error]);

  return (
    <div className="flex justify-center p-4 sm:p-6">
      <Card className="w-full max-w-lg" role="alert">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-destructive" aria-hidden="true" />
            This page ran into a problem
          </CardTitle>
          <CardDescription>
            Something on this screen failed to display. Your data has not been changed. Try again, or go back to
            your dashboard and reopen it.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {error.digest && (
            <p className="text-xs text-muted-foreground">
              Reference for your administrator: <code className="font-mono">{error.digest}</code>
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <Button onClick={reset}>
              <RefreshCw aria-hidden="true" />
              Try again
            </Button>
            <Button asChild variant="outline">
              <Link href="/dashboard">Back to your dashboard</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
