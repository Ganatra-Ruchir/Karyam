'use client';

import React from 'react';
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Calendar, Clock, Wifi, WifiOff } from "lucide-react";
import { AuthedAvatarImage } from "@/components/ui/authed-image";
import { formatDate, formatTime, toTimeInputValue } from "@/lib/format";

interface DashboardHeaderProps {
  user: { name?: string; firstName?: string; avatarUrl?: string } | null | undefined;
  isAuthenticated: boolean;
  socketConnected: boolean;
  refreshData?: () => void;
}

const DashboardHeader: React.FC<DashboardHeaderProps> = ({ 
  user, 
  isAuthenticated,
  socketConnected,
  refreshData,
}) => {
  // The clock is read after mount, not during render: the server's render and
  // the browser's would otherwise disagree and React would throw away the
  // markup. It ticks each minute so a tab left open stays right.
  const [now, setNow] = React.useState<Date | null>(null);
  React.useEffect(() => {
    setNow(new Date());
    const interval = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(interval);
  }, []);

  const hour = now ? Number(toTimeInputValue(now).slice(0, 2)) : null;
  const greeting = hour === null ? 'Welcome' : hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const firstName = user?.firstName || user?.name?.split(' ')[0] || 'there';

  const formattedDate = now ? formatDate(now, 'weekday') : '';
  const formattedTime = now ? formatTime(now) : '';

  return (
    <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2">
      <div className="flex items-center gap-3">
        <Avatar className="h-11 w-11 flex-shrink-0">
          <AuthedAvatarImage src={user?.avatarUrl} alt={firstName} />
          <AvatarFallback className="text-sm font-semibold">
            {firstName.charAt(0).toUpperCase()}
          </AvatarFallback>
        </Avatar>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{greeting}, {firstName}</h1>
          <div className="flex items-center text-sm text-muted-foreground mt-1">
            <Calendar className="mr-1 h-4 w-4" />
            <span>{formattedDate}</span>
            <span className="mx-2">•</span>
            <Clock className="mr-1 h-4 w-4" />
            <span>{formattedTime}</span>
            {isAuthenticated && (
              <>
                <span className="mx-2">•</span>
                {socketConnected ? (
                  <div className="flex items-center text-success">
                    <Wifi className="mr-1 h-4 w-4" />
                    <span>Live</span>
                  </div>
                ) : (
                  <div className="flex items-center text-warning">
                    <WifiOff className="mr-1 h-4 w-4" />
                    <span>Polling</span>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      {isAuthenticated && refreshData && (
        <Button variant="outline" className="h-9 self-start md:self-auto" onClick={refreshData}>
          Refresh Dashboard
        </Button>
      )}
    </div>
  );
};

export default DashboardHeader;