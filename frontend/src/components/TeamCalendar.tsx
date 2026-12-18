import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { ChevronLeft, ChevronRight, Users, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import leaveAPI, { TeamCalendarEntry } from '@/lib/api/leaveAPI';
import { describeRequestError } from '@/lib/api/requestError';
import { useSocketEvent } from '@/lib/socket';
import { storedDayKey, todayKey } from '@/lib/utils/orgTime';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "2026-12" for a year and a 1-based month. */
const monthLabel = (year: number, month: number) =>
  new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export const TeamCalendar = () => {
  const today = todayKey();
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [month, setMonth] = useState(Number(today.slice(5, 7)));
  const [teamLeaves, setTeamLeaves] = useState<TeamCalendarEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setTeamLeaves(await leaveAPI.getTeamCalendar(month, year));
    } catch (err) {
      setError(describeRequestError(err, 'Failed to load the team calendar'));
      setTeamLeaves([]);
    } finally {
      setLoading(false);
    }
  }, [month, year]);

  useEffect(() => { load(); }, [load]);

  // Events carry ids only; refetch the month when any leave changes.
  useSocketEvent('leave:updated', () => { load(); }, [load], true);
  useSocketEvent('leave:cancelled', () => { load(); }, [load], true);
  useSocketEvent('leave:created', () => { load(); }, [load], true);

  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const startingDayOfWeek = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();

  const leavesOn = (day: number) => {
    const key = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return teamLeaves.filter(leave => key >= storedDayKey(leave.startDate) && key <= storedDayKey(leave.endDate));
  };

  const shift = (delta: number) => {
    const next = new Date(Date.UTC(year, month - 1 + delta, 1));
    setYear(next.getUTCFullYear());
    setMonth(next.getUTCMonth() + 1);
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2"><Users className="h-5 w-5" />Team Calendar</CardTitle>
            <CardDescription>Approved team leave for {monthLabel(year, month)}</CardDescription>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => shift(-1)} aria-label="Previous month">
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => { setYear(Number(today.slice(0, 4))); setMonth(Number(today.slice(5, 7))); }}
            >
              Today
            </Button>
            <Button variant="outline" size="sm" onClick={() => shift(1)} aria-label="Next month">
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="space-y-2">
            <div className="h-8 w-full bg-muted animate-pulse rounded" />
            <div className="h-64 w-full bg-muted animate-pulse rounded" />
          </div>
        ) : error ? (
          <div className="text-center py-12">
            <AlertCircle className="h-12 w-12 mx-auto text-destructive mb-4" />
            <p className="text-muted-foreground">{error}</p>
            <Button variant="outline" size="sm" className="mt-4" onClick={load}>Retry</Button>
          </div>
        ) : (
          <div className="grid grid-cols-7 gap-1">
            {WEEKDAYS.map(day => (
              <div key={day} className="text-center font-semibold text-xs p-2 text-muted-foreground">{day}</div>
            ))}
            {Array.from({ length: startingDayOfWeek }).map((_, i) => (
              <div key={`empty-${i}`} className="p-2" />
            ))}
            {Array.from({ length: daysInMonth }).map((_, i) => {
              const day = i + 1;
              const leaves = leavesOn(day);
              const key = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
              return (
                <div
                  key={day}
                  className={`border border-border rounded p-1 min-h-16 text-xs ${key === today ? 'bg-primary/10 border-primary' : ''}`}
                >
                  <div className="font-semibold mb-1 text-foreground">{day}</div>
                  {leaves.slice(0, 2).map(leave => (
                    <div
                      key={leave._id}
                      className="text-xs bg-info-subtle text-info rounded px-1 mb-1 truncate"
                      title={`${leave.teamMember.name} — ${leave.type}${leave.halfDay ? ' (half day)' : ''}`}
                    >
                      {leave.teamMember.name.split(' ')[0]}{leave.halfDay ? ' ½' : ''}
                    </div>
                  ))}
                  {leaves.length > 2 && <div className="text-xs text-muted-foreground">+{leaves.length - 2}</div>}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
};
