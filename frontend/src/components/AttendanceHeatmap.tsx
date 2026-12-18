"use client";

import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { useAttendanceSettings } from '@/hooks/useAttendanceSettings';
import { addDaysToKey, formatDayKey, storedDayKey, todayKey, weekdayOfKey } from '@/lib/utils/orgTime';

interface HeatmapRecord {
  date: string;
  status?: string;
  checkIn?: string;
  checkOut?: string;
  totalHours?: number;
}

interface HeatmapProps {
  attendance: HeatmapRecord[];
}

const LEGEND = [
  { className: 'bg-success', label: 'Full hours' },
  { className: 'bg-success/50', label: 'Present, short' },
  { className: 'bg-info', label: 'Half day' },
  { className: 'bg-warning', label: 'Late / left early' },
  { className: 'bg-error', label: 'Absent' },
  { className: 'bg-muted', label: 'No record' },
];

export const AttendanceHeatmap = ({ attendance }: HeatmapProps) => {
  const { settings } = useAttendanceSettings();
  const today = todayKey(settings.timeZone);
  const byDay = new Map(attendance.map(record => [storedDayKey(record.date), record]));

  // Twelve weeks ending with the current one, Sunday first, on the organisation's calendar.
  const thisWeekStart = addDaysToKey(today, -weekdayOfKey(today));
  const weeks = Array.from({ length: 12 }, (_, w) => {
    const start = addDaysToKey(thisWeekStart, -(11 - w) * 7);
    return Array.from({ length: 7 }, (_, d) => addDaysToKey(start, d));
  });

  const hoursOf = (record: HeatmapRecord): number => {
    if (typeof record.totalHours === 'number') return record.totalHours;
    if (record.checkIn && record.checkOut) return (new Date(record.checkOut).getTime() - new Date(record.checkIn).getTime()) / 3_600_000;
    return 0;
  };

  const cellFor = (key: string): { className: string; label: string } => {
    if (key > today) return { className: 'bg-transparent', label: '' };
    const record = byDay.get(key);
    if (!record) return { className: 'bg-muted', label: 'No record' };
    switch (record.status) {
      case 'absent': return { className: 'bg-error', label: 'Absent' };
      case 'half-day': return { className: 'bg-info', label: 'Half day' };
      case 'late': return { className: 'bg-warning', label: 'Late' };
      case 'early_departure': return { className: 'bg-warning', label: 'Left early' };
      default: {
        const hours = hoursOf(record);
        return hours >= settings.fullDayHours
          ? { className: 'bg-success', label: `${hours.toFixed(1)} h` }
          : { className: 'bg-success/50', label: record.checkOut ? `${hours.toFixed(1)} h` : 'At work' };
      }
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Attendance Heatmap</CardTitle>
        <CardDescription>The last 12 weeks</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="space-y-1">
          <div className="flex gap-1 text-xs mb-2">
            <div className="w-8" />
            {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
              <div key={i} className="w-3 text-center text-muted-foreground">{d}</div>
            ))}
          </div>
          {weeks.map((week, weekIdx) => (
            <div key={week[0]} className="flex gap-1 items-center">
              <div className="w-8 text-xs text-muted-foreground">W{weekIdx + 1}</div>
              {week.map(key => {
                const cell = cellFor(key);
                return (
                  <div
                    key={key}
                    className={`w-3 h-3 rounded-sm ${cell.className}`}
                    title={cell.label ? `${formatDayKey(key)}: ${cell.label}` : undefined}
                  />
                );
              })}
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-4 mt-4 text-xs text-muted-foreground">
          {LEGEND.map(item => (
            <div key={item.label} className="flex items-center gap-1">
              <div className={`w-3 h-3 rounded-sm ${item.className}`} />
              <span>{item.label}</span>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
};
