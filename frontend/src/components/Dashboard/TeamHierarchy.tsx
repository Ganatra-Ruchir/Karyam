"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/error-state";
import {
  Tooltip, TooltipContent, TooltipProvider, TooltipTrigger,
} from "@/components/ui/tooltip";
import { Users, UserCog } from "lucide-react";
import teamGroupsAPI, { type TeamLiveStatus as Team, type LiveStatusPerson } from "@/lib/api/teamGroupsAPI";
import { describeRequestError } from "@/lib/api/requestError";

/**
 * Each team drawn as what it is: a manager with people reporting to them.
 *
 * This replaced a calendar-style grid, which showed who was around on a given
 * day but never who reports to whom — the question the section is named for.
 * Hovering a person gives their role, the projects they are on, and the manager
 * they sit under, so the shape is readable without opening anybody's record.
 */

function PersonCard({ person, managerName }: { person: LiveStatusPerson; managerName: string | null }) {
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <div
            tabIndex={0}
            className="flex items-center gap-2 rounded-lg border px-3 py-2 transition-colors hover:border-primary hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${person.online ? "bg-success" : "bg-muted-foreground/40"}`}
              aria-hidden="true"
            />
            <span className="sr-only">{person.online ? "Online:" : "Offline:"}</span>
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{person.name}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{person.position || person.role}</span>
          </div>
        </TooltipTrigger>
        <TooltipContent side="right" className="max-w-xs">
          <p className="font-medium">{person.name}</p>
          <p className="text-xs">Role: {person.position || person.role}</p>
          <p className="text-xs">
            Projects: {person.projects.length > 0 ? person.projects.join(", ") : "None assigned"}
          </p>
          <p className="text-xs">Team manager: {managerName ?? "—"}</p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export default function TeamHierarchy() {
  const [teams, setTeams] = useState<Team[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setTeams(await teamGroupsAPI.getLiveStatus());
      setError(null);
    } catch (err) {
      setTeams([]);
      setError(describeRequestError(err, "Teams could not be loaded"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  if (loading) {
    return (
      <div className="space-y-3">
        {[0, 1].map(i => <Skeleton key={i} className="h-32 w-full" />)}
      </div>
    );
  }

  if (error) {
    return <ErrorState message={error} onRetry={load} />;
  }

  if (teams.length === 0) {
    return <p className="py-8 text-center text-sm text-muted-foreground">You are not in any team yet</p>;
  }

  return (
    <div className="space-y-4">
      {teams.map(team => (
        <Card key={team._id}>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Users className="h-4 w-4 text-primary" aria-hidden="true" />
              {team.name}
            </CardTitle>
            <CardDescription>
              {team.members.length} member{team.members.length === 1 ? "" : "s"}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {team.manager && (
              <div className="mb-3">
                <p className="mb-1 flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <UserCog className="h-3 w-3" aria-hidden="true" />
                  Team Manager
                </p>
                <PersonCard person={team.manager} managerName={team.manager.name} />
              </div>
            )}
            {team.members.length > 0 ? (
              // Indented under the manager: the line between them is the point.
              <div className="space-y-1.5 border-l-2 pl-4">
                {team.members.map(member => (
                  <PersonCard
                    key={member._id}
                    person={member}
                    managerName={team.manager?.name ?? null}
                  />
                ))}
              </div>
            ) : (
              <p className="pl-4 text-sm text-muted-foreground">No members yet</p>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
