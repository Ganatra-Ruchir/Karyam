"use client";

import React, { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Calendar, Loader2 } from 'lucide-react';
import holidayAPI, { Holiday, HolidayCounts } from '@/lib/api/holidayAPI';
import { describeRequestError } from '@/lib/api/requestError';
import { useAttendanceSettings } from '@/hooks/useAttendanceSettings';
import { formatDayKey, todayKey } from '@/lib/utils/orgTime';

interface HolidayCounterProps {
  year?: number;
  showUpcoming?: boolean;
}

const TYPE_CLASS: Record<string, string> = {
  public: 'bg-success-subtle text-success border-success',
  optional: 'bg-info-subtle text-info border-info',
  restricted: 'bg-warning-subtle text-warning border-warning',
  floating: 'bg-primary/10 text-primary border-primary',
};

const EMPTY: HolidayCounts = { total: 0, public: 0, optional: 0, restricted: 0, floating: 0 };

const HolidayCounter: React.FC<HolidayCounterProps> = ({ year, showUpcoming = true }) => {
  const { settings, loaded } = useAttendanceSettings();
  const tz = settings.timeZone;
  const shownYear = year ?? Number(todayKey(tz).slice(0, 4));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [counts, setCounts] = useState<HolidayCounts>(EMPTY);
  const [upcoming, setUpcoming] = useState<Holiday[]>([]);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!loaded) return;
    let alive = true;
    setLoading(true);
    Promise.all([
      holidayAPI.getCount(shownYear, tz),
      showUpcoming ? holidayAPI.getUpcoming(3, tz) : Promise.resolve([] as Holiday[]),
    ])
      .then(([countsData, upcomingData]) => {
        if (!alive) return;
        setCounts(countsData);
        setUpcoming(upcomingData);
        setError(null);
      })
      .catch(err => { if (alive) setError(describeRequestError(err, 'Could not load holidays')); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [shownYear, showUpcoming, tz, loaded, attempt]);

  if (loading) {
    return (
      <Card>
        <CardContent className="p-6 flex justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  if (error) {
    return (
      <Card>
        <CardContent className="p-6 text-sm text-error">
          <p>{error}</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => setAttempt(a => a + 1)}>Try again</Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Calendar className="h-4 w-4" />
            Holidays {shownYear}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="text-center">
              <p className="text-2xl font-bold text-primary">{counts.total}</p>
              <p className="text-xs text-muted-foreground">Total</p>
            </div>
            <div className="text-center">
              <p className="text-2xl font-bold text-success">{counts.public}</p>
              <p className="text-xs text-muted-foreground">Public</p>
            </div>
            <div className="text-center">
              <p className="text-2xl font-bold text-info">{counts.optional + counts.floating}</p>
              <p className="text-xs text-muted-foreground">Optional</p>
            </div>
            <div className="text-center">
              <p className="text-2xl font-bold text-warning">{counts.restricted}</p>
              <p className="text-xs text-muted-foreground">Restricted</p>
            </div>
          </div>
        </CardContent>
      </Card>

      {showUpcoming && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm">Upcoming Holidays</CardTitle>
          </CardHeader>
          <CardContent>
            {upcoming.length === 0 ? (
              <p className="text-sm text-muted-foreground">No holidays scheduled yet.</p>
            ) : (
              <div className="space-y-2">
                {upcoming.map(holiday => (
                  <div key={holiday._id} className="flex items-center justify-between p-2 rounded-md hover:bg-muted/50 transition-colors">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{holiday.name}</p>
                      <p className="text-xs text-muted-foreground">{formatDayKey(holiday.date)}</p>
                    </div>
                    <Badge variant="outline" className={`capitalize ${TYPE_CLASS[holiday.type] ?? 'bg-muted text-muted-foreground'}`}>
                      {holiday.type}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
};

export default HolidayCounter;
