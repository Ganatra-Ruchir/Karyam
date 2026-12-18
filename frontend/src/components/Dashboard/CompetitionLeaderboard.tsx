"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ErrorState } from "@/components/ui/error-state";
import { Loader2, Medal, Trophy } from "lucide-react";
import { championAPI, LeaderboardResult } from "@/lib/api/feedbackAPI";

/**
 * Competition leaderboard — team member rankings by performance for the current
 * month. Replaces the Champion of the Month card on the shared dashboard.
 *
 * Deliberately shows only rank, name and the composite score. The underlying
 * scoring breaks down into punctuality and attendance-regularity components, and
 * broadcasting those to everyone would put each person's attendance record on the
 * company dashboard. Holders of `view_champion` get the full breakdown on the
 * Champion page instead.
 */

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** Distinct treatment for the top three; everyone else gets the plain number. */
const rankStyle = (rank: number): string => {
  if (rank === 1) return "bg-yellow-100 text-yellow-900 dark:bg-yellow-950 dark:text-yellow-200";
  if (rank === 2) return "bg-slate-200 text-slate-900 dark:bg-slate-800 dark:text-slate-100";
  if (rank === 3) return "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200";
  return "bg-muted text-muted-foreground";
};

interface Props {
  limit?: number;
}

export default function CompetitionLeaderboard({ limit = 10 }: Props) {
  const [result, setResult] = useState<LeaderboardResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const fetchLeaderboard = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      setResult(await championAPI.getLeaderboard({ limit }));
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [limit]);

  useEffect(() => {
    fetchLeaderboard();
  }, [fetchLeaderboard]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Trophy className="h-5 w-5 text-yellow-500" />
          Competition Leaderboard
          {result && (
            <span className="ml-auto text-xs font-normal text-muted-foreground">
              {MONTH_NAMES[result.month - 1]} {result.year}
            </span>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : error ? (
          <ErrorState compact error={error} fallback="Could not load the leaderboard" onRetry={fetchLeaderboard} />
        ) : !result || result.entries.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            No rankings yet for this month
          </p>
        ) : (
          <div className="space-y-1.5">
            {result.entries.map((entry) => (
              <div
                key={entry.userId}
                className={`flex items-center gap-3 rounded-lg px-2 py-2 ${
                  entry.isCurrentUser ? "bg-primary/5 ring-1 ring-primary/30" : ""
                }`}
              >
                <span
                  className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full text-xs font-bold ${rankStyle(
                    entry.rank,
                  )}`}
                >
                  {entry.rank <= 3 ? (
                    <>
                      <Medal className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="sr-only">Rank {entry.rank}</span>
                    </>
                  ) : entry.rank}
                </span>

                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {entry.name}
                    {entry.isCurrentUser && (
                      <span className="ml-1.5 text-xs text-muted-foreground">(you)</span>
                    )}
                  </p>
                  {(entry.department || entry.position) && (
                    <p className="truncate text-xs text-muted-foreground">
                      {[entry.position, entry.department].filter(Boolean).join(" · ")}
                    </p>
                  )}
                </div>

                <div className="flex flex-shrink-0 items-center gap-2">
                  <span className="text-xs text-muted-foreground">
                    {entry.tasksCompleted} done
                  </span>
                  <Badge variant="secondary" className="font-semibold">
                    {Math.round(entry.score)}
                  </Badge>
                </div>
              </div>
            ))}

            {/* Where the viewer sits when they are not in the visible top N. */}
            {result.ownRank?.outsideTop && (
              <div className="mt-2 flex items-center gap-3 rounded-lg border border-dashed px-2 py-2">
                <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold text-muted-foreground">
                  {result.ownRank.rank}
                </span>
                <p className="flex-1 text-sm font-medium">
                  You <span className="text-xs text-muted-foreground">
                    · of {result.totalRanked}
                  </span>
                </p>
                <Badge variant="secondary" className="font-semibold">
                  {Math.round(result.ownRank.score)}
                </Badge>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
