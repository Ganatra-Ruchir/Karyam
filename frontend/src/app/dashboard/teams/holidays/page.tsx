"use client";

import React from 'react';
import HolidayCounter from '@/components/HolidayCounter';
import HolidayCalendar from '@/components/HolidayCalendar';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import { CalendarDays } from 'lucide-react';

export default function HolidaysPage() {
  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title="Holiday Calendar"
          description="Holidays for the year, by location and department. Everyone can see them; holiday administrators can change them."
          icon={CalendarDays}
        />

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Holiday Counter - Takes 1 column */}
          <div className="lg:col-span-1">
            <HolidayCounter showUpcoming={true} />
          </div>

          {/* Holiday Calendar - Takes 2 columns */}
          <div className="lg:col-span-2">
            <HolidayCalendar />
          </div>
        </div>
      </div>
    </PageShell>
  );
}
