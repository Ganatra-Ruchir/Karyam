"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/error-state";
import { Users, MapPin } from "lucide-react";
import teamGroupsAPI, { type TeamLiveStatus as Team, type LiveStatusPerson } from "@/lib/api/teamGroupsAPI";
import { describeRequestError } from "@/lib/api/requestError";
import { formatTime } from "@/lib/format";

/**
 * Who is in today, team by team.
 *
 * Online and checked-in are separate columns because they answer different
 * questions: presence is a socket being open, checked-in is the working day
 * having been opened in attendance. Someone can be checked in from the field
 * with no tab open, and someone can be at their desk having not checked in yet —
 * collapsing the two would misreport both.
 */

const timeOf = (value: string | null) => formatTime(value);

function PersonRow({ person }: { person: LiveStatusPerson }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2 border-b last:border-b-0">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span
            className={`h-2 w-2 rounded-full shrink-0 ${person.online ? "bg-success" : "bg-muted-foreground/40"}`}
            aria-hidden="true"
          />
          <span className="text-sm font-medium truncate">{person.name}</span>
          <span className="text-xs text-muted-foreground">{person.position || person.role}</span>
        </div>
        <div className="text-xs text-muted-foreground mt-1 flex items-center gap-3 flex-wrap">
          <span>In: {timeOf(person.checkInTime)}</span>
          <span>Out: {timeOf(person.checkOutTime)}</span>
          {person.locationName && (
            <span className="flex items-center gap-1">
              <MapPin className="h-3 w-3" aria-hidden="true" />
              {person.locationName}
            </span>
          )}
        </div>
      </div>
      <div className="flex flex-col items-end gap-1 shrink-0">
        <Badge variant={person.online ? "default" : "secondary"} className="text-[10px]">
          {person.online ? "Online" : "Offline"}
        </Badge>
        <Badge variant="outline" className="text-[10px]">
          {person.checkedIn ? "Checked in" : person.checkOutTime ? "Checked out" : "Not in"}
        </Badge>
      </div>
    </div>
  );
}

export default function TeamLiveStatus() {
  const [teams, setTeams] = useState<Team[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await teamGroupsAPI.getLiveStatus();
      setTeams(data);
      setError(null);
    } catch (err) {
      setTeams([]);
      setError(describeRequestError(err, "Team status could not be loaded"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    // Presence and check-ins move during the day; without a refresh the card
    // would show whoever was in when the dashboard was first opened.
    const timer = setInterval(load, 60_000);
    return () => clearInterval(timer);
  }, [load]);

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Users className="h-4 w-4 text-primary" aria-hidden="true" />
          Team Live Status
        </CardTitle>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="space-y-2">
            {[0, 1, 2].map(i => <Skeleton key={i} className="h-10 w-full" />)}
          </div>
        ) : error ? (
          <ErrorState compact message={error} onRetry={load} />
        ) : teams.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-2">No teams to show</p>
        ) : (
          <div className="space-y-4">
            {teams.map(team => (
              <div key={team._id}>
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1">
                  {team.name}
                </p>
                {team.manager && <PersonRow person={team.manager} />}
                {team.members.map(m => <PersonRow key={m._id} person={m} />)}
                {!team.manager && team.members.length === 0 && (
                  <p className="text-xs text-muted-foreground py-2">No members yet</p>
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
