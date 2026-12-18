"use client";

import { BarChart2, CheckCircle, Clock, Minus, Star, TrendingDown, TrendingUp } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { usePermissions } from '@/contexts/PermissionContext';
import { scoreBand, improvementBand, formatImprovement, TONE_TEXT_CLASS } from '@/lib/performanceBands';
import type { Scorecard } from '@/lib/api/performanceAPI';

/** Bands for everyone; the raw percentage only for view_team_member_performance_metrics. */
export function useMetricText() {
  const { hasPermission } = usePermissions();
  const exact = hasPermission('view_team_member_performance_metrics');
  return (v: number) => (exact ? `${v}%` : scoreBand(v).label);
}

function ImprovementBadge({ value }: { value: number }) {
  const { hasPermission } = usePermissions();
  const band = improvementBand(value);
  const text = hasPermission('view_team_member_performance_metrics') ? formatImprovement(value) : band.label;
  const Icon = value > 0 ? TrendingUp : value < 0 ? TrendingDown : Minus;
  return (
    <span className={`flex items-center gap-1 text-sm font-medium ${TONE_TEXT_CLASS[band.tone]}`}>
      <Icon className="h-4 w-4" />{text}
    </span>
  );
}

function ScoreBar({ label, value }: { label: string; value: number }) {
  const metricText = useMetricText();
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-sm">
        <span className="text-muted-foreground">{label}</span>
        <span className={`font-semibold ${TONE_TEXT_CLASS[scoreBand(value).tone]}`}>{metricText(value)}</span>
      </div>
      <Progress value={value} className="h-2" />
    </div>
  );
}

export function ScorecardView({ data }: { data: Scorecard }) {
  const metricText = useMetricText();
  const c = data.current;
  const tiles = [
    { label: 'Consistency', value: c.consistencyScore, icon: <CheckCircle className="h-4 w-4 text-info" /> },
    { label: 'Quality', value: c.qualityScore, icon: <Star className="h-4 w-4 text-warning" /> },
    { label: 'Punctuality', value: c.punctualityScore, icon: <Clock className="h-4 w-4 text-primary" /> },
    { label: 'Regularity', value: c.regularityScore, icon: <BarChart2 className="h-4 w-4 text-success" /> },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
        {tiles.map(({ label, value, icon }) => (
          <Card key={label}>
            <CardContent className="px-4 pb-3 pt-4">
              <div className="mb-1 flex items-center justify-between">
                <span className="text-xs text-muted-foreground">{label}</span>
                {icon}
              </div>
              <div className="text-2xl font-bold">{metricText(value)}</div>
            </CardContent>
          </Card>
        ))}
        <Card>
          <CardContent className="px-4 pb-3 pt-4">
            <div className="mb-1 flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Improvement</span>
              <TrendingUp className="h-4 w-4 text-muted-foreground" />
            </div>
            <div className="text-2xl font-bold"><ImprovementBadge value={c.improvementRate} /></div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium">Score breakdown</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <ScoreBar label="Consistency (work due that was done)" value={c.consistencyScore} />
          <ScoreBar label="Quality (reviewer ratings)" value={c.qualityScore} />
          <ScoreBar label="Punctuality (delivered by the deadline)" value={c.punctualityScore} />
          <ScoreBar label="Regularity (attendance on working days)" value={c.regularityScore} />
          <p className="pt-1 text-xs text-muted-foreground">
            {c.totalCompleted} of {c.totalTasks} tasks done this period · {c.feedbackCount} reviewer rating{c.feedbackCount === 1 ? '' : 's'}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium">Last 12 months</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Month</TableHead>
                  <TableHead className="text-right">Consistency</TableHead>
                  <TableHead className="text-right">Quality</TableHead>
                  <TableHead className="text-right">Punctuality</TableHead>
                  <TableHead className="text-right">Regularity</TableHead>
                  <TableHead className="text-right">Tasks</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.monthlyBreakdown?.map((row) => (
                  <TableRow key={`${row.year}-${row.month}`}>
                    <TableCell className="font-medium">{row.month} {row.year}</TableCell>
                    <TableCell className="text-right">{metricText(row.consistencyScore)}</TableCell>
                    <TableCell className="text-right">{metricText(row.qualityScore)}</TableCell>
                    <TableCell className="text-right">{metricText(row.punctualityScore)}</TableCell>
                    <TableCell className="text-right">{metricText(row.regularityScore)}</TableCell>
                    <TableCell className="text-right text-muted-foreground">{row.totalCompleted}/{row.totalTasks}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export default ScorecardView;
