"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { TrendingUp, TrendingDown } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { usePermissions } from "@/contexts/PermissionContext";
import { feedbackAPI } from "@/lib/api/feedbackAPI";
import { scoreBand, improvementBand, TONE_TEXT_CLASS, formatImprovement, resolveScore } from "@/lib/performanceBands";
import { todayInputValue } from "@/lib/format";

/** The figures this card reads from the monthly scorecard. */
interface Scorecard {
  consistencyScore?: number | null;
  qualityScore?: number | null;
  punctualityScore?: number | null;
  regularityScore?: number | null;
  improvementRate?: number | null;
}

/**
 * The signed-in user's own scorecard.
 *
 * Lifted out of /dashboard/me so it can appear on the admin dashboard too.
 * /dashboard routes anyone holding `access_admin_dashboard` — an HR Executive
 * among them — to /dashboard/admin, which had no scorecard on it, so those users
 * had no way to reach their own performance box at all.
 *
 * It fetches its own data, so it can be dropped anywhere without the host page
 * having to thread state through.
 */
export default function MyPerformanceOverview() {
  const { user } = useAuth();
  const { hasPermission } = usePermissions();
  const canSeeMetricPercentages = hasPermission('view_team_member_performance_metrics');

  const [scorecard, setScorecard] = useState<Scorecard | null>(null);
  const [loading, setLoading] = useState(true);
  // A failed fetch is not the same as a clean record. The figures below still
  // show the baseline, because that is what they mean, but the card says the
  // numbers could not be refreshed rather than passing them off as measured.
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (!user?._id) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    // This month on the organisation's calendar, not the browser's.
    const [year, month] = todayInputValue().split('-').map(Number);
    feedbackAPI
      .getScorecard(user._id, { period: 'monthly', year, month })
      .then(data => {
        if (cancelled) return;
        setScorecard(data?.current ?? null);
        setLoadFailed(false);
      })
      .catch(() => {
        if (cancelled) return;
        setScorecard(null);
        setLoadFailed(true);
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [user?._id]);

  if (loading || !scorecard || loadFailed) {
    return <Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><TrendingUp className="h-5 w-5 text-primary" />My Performance Overview</CardTitle></CardHeader><CardContent className="text-sm text-muted-foreground">{loading ? "Loading scorecard…" : "No verified performance metrics available yet."}</CardContent></Card>;
  }

  // `resolveScore` supplies the baseline wherever the server sent nothing, so a
  // person with no activity reads 100% — a clean record — rather than a dash.
  const metrics = [
    { label: 'Consistency Score', value: resolveScore(scorecard?.consistencyScore), desc: 'Task completion rate', colorClass: 'bg-blue-50 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800', textClass: 'text-blue-700 dark:text-blue-300' },
    { label: 'Performance Quality', value: resolveScore(scorecard?.qualityScore), desc: 'Work rating', colorClass: 'bg-yellow-50 dark:bg-yellow-950/30 border-yellow-200 dark:border-yellow-800', textClass: 'text-yellow-700 dark:text-yellow-300' },
    { label: 'Punctuality Score', value: resolveScore(scorecard?.punctualityScore), desc: 'On-time delivery', colorClass: 'bg-purple-50 dark:bg-purple-950/30 border-purple-200 dark:border-purple-800', textClass: 'text-purple-700 dark:text-purple-300' },
    { label: 'Regularity Score', value: resolveScore(scorecard?.regularityScore), desc: 'Attendance rate', colorClass: 'bg-green-50 dark:bg-green-950/30 border-green-200 dark:border-green-800', textClass: 'text-green-700 dark:text-green-300' },
  ];

  return (
    <Card className="border-0 shadow-lg ring-1 ring-black/5">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg">
          <TrendingUp className="h-5 w-5 text-primary" />
          My Performance Overview
        </CardTitle>
        <CardDescription>Your work metrics and achievements</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {metrics.map(({ label, value, desc, colorClass, textClass }) => (
          <div key={label} className={`rounded-xl p-3 border flex items-center justify-between ${colorClass}`}>
            <div>
              <p className={`text-xs font-semibold ${textClass}`}>{label}</p>
              <p className="text-xs text-muted-foreground">{desc}</p>
            </div>
            <div className="text-right min-w-[104px]">
              {canSeeMetricPercentages ? (
                <p className={`text-2xl font-bold ${textClass}`}>{value}%</p>
              ) : (
                <p className={`text-sm font-semibold ${TONE_TEXT_CLASS[scoreBand(value).tone]}`}>
                  {scoreBand(value).label}
                </p>
              )}
              <Progress value={value} className="h-1 mt-1" />
            </div>
          </div>
        ))}

        <div className="rounded-xl p-3 border bg-orange-50 dark:bg-orange-950/30 border-orange-200 dark:border-orange-800 flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-orange-700 dark:text-orange-300">Improvement Rate</p>
            <p className="text-xs text-muted-foreground">vs previous period</p>
          </div>
          <div className="text-right">
            {scorecard?.improvementRate != null ? (
              <p className={`flex items-center justify-end gap-1 ${
                canSeeMetricPercentages ? 'text-2xl font-bold' : 'text-sm font-semibold'
              } ${TONE_TEXT_CLASS[improvementBand(scorecard.improvementRate).tone]}`}>
                {scorecard.improvementRate > 0 ? <TrendingUp className="w-4 h-4" /> : scorecard.improvementRate < 0 ? <TrendingDown className="w-4 h-4" /> : null}
                {canSeeMetricPercentages
                  ? formatImprovement(scorecard.improvementRate)
                  : improvementBand(scorecard.improvementRate).label}
              </p>
            ) : (
              <p className="text-2xl font-bold text-muted-foreground">—</p>
            )}
          </div>
        </div>

        {!loading && loadFailed && (
          <p className="text-xs text-muted-foreground text-center py-1">
            Showing the starting baseline — this month&apos;s figures could not be loaded.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
