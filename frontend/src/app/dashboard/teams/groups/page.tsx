"use client";

/**
 * Teams.
 *
 * Until now the system had no concept of a team: `TeamMember.manager` recorded a
 * single reporting line and nothing grouped people together, so a manager had no
 * team to look at and no way to see how their people were doing.
 *
 * This page is both halves of that:
 *   - a roster view — each team, its manager, and its members;
 *   - a Team Performance view a manager reaches for their own team without
 *     needing any extra permission.
 *
 * What is shown is scoped server-side: without `view_teams` you see the teams
 * you manage or belong to, and nothing else.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { PageShell } from "@/components/shared/PageShell";
import { PageHeader } from "@/components/shared/PageHeader";
import EmptyState from "@/components/shared/EmptyState";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  BarChart3, Loader2, Plus, Trash2, UserRound, Users, UsersRound,
} from "lucide-react";
import { toast } from "@/components/ui/use-toast";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { TeamMemberPicker } from "@/components/hr/TeamMemberPicker";
import MemberMultiSelect from "@/components/training/MemberMultiSelect";
import type { DirectoryMember } from "@/lib/api/teamMembersAPI";
import { usePermissions } from "@/contexts/PermissionContext";
import { useAuth } from "@/contexts/AuthContext";
import teamGroupsAPI, {
  type Team,
  type TeamMemberSummary,
  type TeamPerformance,
} from "@/lib/api/teamGroupsAPI";
import { projectsAPI } from "@/lib/api/projectsAPI";
import { describeRequestError } from "@/lib/api/requestError";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const fullName = (m?: Pick<TeamMemberSummary, "firstName" | "lastName">) =>
  m ? `${m.firstName ?? ""} ${m.lastName ?? ""}`.trim() : "—";

/** Roles for the members actually selected, dropping blanks and stale entries. */
const buildMemberRoles = (members: string[], roles: Record<string, string>) =>
  members
    .map(id => ({ member: id, role: (roles[id] ?? "").trim() }))
    .filter(entry => entry.role.length > 0);

const asDirectoryMember = (m: TeamMemberSummary): DirectoryMember => ({
  _id: m._id,
  firstName: m.firstName,
  lastName: m.lastName,
  teamMemberId: m.teamMemberId,
  position: m.position,
  status: m.status as DirectoryMember["status"],
});

const emptyForm = {
  name: "",
  description: "",
  manager: "",
  members: [] as DirectoryMember[],
  project: "",
  // Keyed by member id so a role follows its member through the picker.
  roles: {} as Record<string, string>,
};

/**
 * Rendered both as its own route and as the "Teams" tab of Team Management.
 *
 * Team Management and Teams were two sidebar entries onto the same subject —
 * one the directory of people, the other the groups they sit in — so the two
 * were merged into one module. Embedded, the host supplies the page chrome and
 * heading; standalone, this still renders them, which keeps the route usable and
 * the component honest about what it owns.
 */
export default function TeamsPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { user } = useAuth();
  const { hasPermission } = usePermissions();
  const isRoot = user?.role === "root";
  const canManage = isRoot || hasPermission("manage_teams");
  const confirm = useConfirm();

  const [teams, setTeams] = useState<Team[]>([]);
  const [loading, setLoading] = useState(true);

  const [projects, setProjects] = useState<{ _id: string; name: string }[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Team | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  const [selectedTeamId, setSelectedTeamId] = useState<string>("");
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [performance, setPerformance] = useState<TeamPerformance | null>(null);
  const [perfLoading, setPerfLoading] = useState(false);
  const [perfError, setPerfError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await teamGroupsAPI.getAll();
      setTeams(data);
      setSelectedTeamId(prev => prev || data[0]?._id || "");
    } catch (error) {
      toast({
        title: "Could not load teams",
        description: describeRequestError(error, "Could not load teams"),
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const loadPerformance = useCallback(async () => {
    if (!selectedTeamId) { setPerformance(null); return; }
    setPerfLoading(true);
    setPerfError(null);
    try {
      setPerformance(await teamGroupsAPI.getPerformance(selectedTeamId, { year, month }));
    } catch (error) {
      setPerformance(null);
      setPerfError(describeRequestError(error, "This team's performance could not be loaded."));
    } finally {
      setPerfLoading(false);
    }
  }, [selectedTeamId, year, month]);

  // The team form offers an existing project rather than a typed name, so the
  // team points at the project record instead of duplicating it.
  useEffect(() => {
    if (!canManage) return;
    projectsAPI
      .getAll({ limit: 200 })
      .then((data: { _id: string; name: string }[]) => setProjects(Array.isArray(data) ? data : []))
      .catch(() => setProjects([]));
  }, [canManage]);

  useEffect(() => { loadPerformance(); }, [loadPerformance]);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setDialogOpen(true);
  };

  const openEdit = (team: Team) => {
    setEditing(team);
    setForm({
      name: team.name,
      description: team.description ?? "",
      manager: team.manager?._id ?? "",
      members: team.members.map(asDirectoryMember),
      project: team.project?._id ?? "",
      roles: Object.fromEntries((team.memberRoles ?? []).map(r => [r.member, r.role])),
    });
    setDialogOpen(true);
  };

  const save = async () => {
    if (!form.name.trim() || !form.manager) {
      toast({
        title: "Incomplete",
        description: "A team needs a name and a manager.",
        variant: "destructive",
      });
      return;
    }
    setSaving(true);
    // The manager is on the team by managing it; listing them as a member too
    // would double-count every roll-up.
    const memberIds = form.members.map(m => m._id).filter(id => id !== form.manager);
    try {
      if (editing) {
        await teamGroupsAPI.update(editing._id, {
          name: form.name.trim(),
          description: form.description.trim(),
          manager: form.manager,
          members: memberIds,
          memberRoles: buildMemberRoles(memberIds, form.roles),
          project: form.project,
        });
        toast({ title: "Team updated", description: form.name.trim() });
      } else {
        await teamGroupsAPI.create({
          name: form.name.trim(),
          description: form.description.trim() || undefined,
          manager: form.manager,
          members: memberIds,
          memberRoles: buildMemberRoles(memberIds, form.roles),
          project: form.project || undefined,
        });
        toast({ title: "Team created", description: form.name.trim() });
      }
      setDialogOpen(false);
      await load();
      await loadPerformance();
    } catch (error) {
      toast({
        title: "Could not save the team",
        description: describeRequestError(error, "Could not save the team"),
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (team: Team) => {
    const ok = await confirm({
      title: `Delete the team "${team.name}"?`,
      description: "The team and its member roles are removed. Its members keep their records.",
      confirmLabel: "Delete team",
      destructive: true,
    });
    if (!ok) return;
    try {
      await teamGroupsAPI.remove(team._id);
      toast({ title: "Team deleted", description: team.name });
      if (selectedTeamId === team._id) setSelectedTeamId("");
      await load();
    } catch (error) {
      toast({
        title: "Could not delete the team",
        description: describeRequestError(error, "Could not delete the team"),
        variant: "destructive",
      });
    }
  };

  const periodOptions = useMemo(
    () => Array.from({ length: 12 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      return { value: `${d.getFullYear()}-${d.getMonth() + 1}`, label: `${MONTHS[d.getMonth()]} ${d.getFullYear()}` };
    }),
    // Recomputing the last twelve months on every render is wasteful and the
    // list only changes when the month rolls over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const newTeamAction = canManage ? (
    <Button onClick={openCreate}>
      <Plus className="mr-2 h-4 w-4" />
      New team
    </Button>
  ) : undefined;

  const content = (
        <div className="space-y-6">
          {embedded ? (
            newTeamAction ? <div className="flex justify-end">{newTeamAction}</div> : null
          ) : (
            <PageHeader
              title="Teams"
              description="Team members grouped under a manager, and how each team is doing."
              icon={UsersRound}
              actions={newTeamAction}
            />
          )}

          {loading ? (
            <div className="flex justify-center py-16">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : teams.length === 0 ? (
            <Card>
              <CardContent className="p-6">
                <EmptyState
                  icon={Users}
                  title="No teams yet"
                  description={
                    canManage
                      ? "Create a team, choose its manager, and add the people who report to them."
                      : "You are not in a team yet. An administrator can add you to one."
                  }
                  action={canManage ? { label: "New team", onClick: openCreate } : undefined}
                />
              </CardContent>
            </Card>
          ) : (
            <Tabs defaultValue="roster" className="space-y-4">
              <TabsList>
                <TabsTrigger value="roster">Teams</TabsTrigger>
                <TabsTrigger value="performance">Team Performance</TabsTrigger>
              </TabsList>

              <TabsContent value="roster" className="space-y-4">
                <div className="grid gap-4 lg:grid-cols-2">
                  {teams.map(team => (
                    <Card key={team._id}>
                      <CardHeader className="pb-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <CardTitle className="flex items-center gap-2 text-base">
                              <UsersRound className="h-4 w-4" />
                              {team.name}
                            </CardTitle>
                            <CardDescription className="mt-1 flex items-center gap-1">
                              <UserRound className="h-3.5 w-3.5" />
                              Manager: {fullName(team.manager)}
                              {team.manager?.position ? ` · ${team.manager.position}` : ""}
                            </CardDescription>
                            {team.description && (
                              <p className="mt-2 text-sm text-muted-foreground">{team.description}</p>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <Badge variant="secondary">
                              {team.members.length} member{team.members.length === 1 ? "" : "s"}
                            </Badge>
                            {canManage && (
                              <>
                                <Button size="sm" variant="ghost" onClick={() => openEdit(team)}>
                                  Edit
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="text-destructive hover:text-destructive"
                                  onClick={() => remove(team)}
                                  aria-label={`Delete ${team.name}`}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </>
                            )}
                          </div>
                        </div>
                      </CardHeader>
                      <CardContent>
                        {team.members.length === 0 ? (
                          <p className="py-4 text-center text-sm text-muted-foreground">
                            No members yet.
                          </p>
                        ) : (
                          <ul className="divide-y">
                            {team.members.map(member => (
                              <li key={member._id} className="flex items-center justify-between py-2">
                                <div className="min-w-0">
                                  <p className="truncate text-sm font-medium">{fullName(member)}</p>
                                  <p className="truncate text-xs text-muted-foreground">
                                    {member.position || member.teamMemberId || member.email}
                                  </p>
                                </div>
                                {member.status && member.status !== "active" && (
                                  <Badge variant="outline" className="text-xs capitalize">
                                    {member.status}
                                  </Badge>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </TabsContent>

              <TabsContent value="performance" className="space-y-4">
                <div className="flex flex-wrap items-center gap-3">
                  <Select value={selectedTeamId} onValueChange={setSelectedTeamId}>
                    <SelectTrigger className="w-[240px]">
                      <SelectValue placeholder="Choose a team" />
                    </SelectTrigger>
                    <SelectContent>
                      {teams.map(t => (
                        <SelectItem key={t._id} value={t._id}>{t.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select
                    value={`${year}-${month}`}
                    onValueChange={(v) => {
                      const [y, m] = v.split("-").map(Number);
                      setYear(y);
                      setMonth(m);
                    }}
                  >
                    <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {periodOptions.map(o => (
                        <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {perfLoading ? (
                  <div className="flex justify-center py-16">
                    <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                  </div>
                ) : perfError ? (
                  <Card>
                    <CardContent className="flex flex-col items-center gap-3 p-8 text-center">
                      <BarChart3 className="h-8 w-8 text-muted-foreground" />
                      <p className="text-sm text-muted-foreground">{perfError}</p>
                      <Button variant="outline" onClick={loadPerformance}>Try again</Button>
                    </CardContent>
                  </Card>
                ) : !performance ? (
                  <Card>
                    <CardContent className="p-6">
                      <EmptyState
                        icon={BarChart3}
                        title="Choose a team"
                        description="Pick a team above to see how its members are doing this month."
                      />
                    </CardContent>
                  </Card>
                ) : (
                  <>
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      {[
                        { label: "Consistency", value: performance.summary.consistencyScore },
                        { label: "Quality", value: performance.summary.qualityScore },
                        { label: "Punctuality", value: performance.summary.punctualityScore },
                        { label: "Regularity", value: performance.summary.regularityScore },
                      ].map(({ label, value }) => (
                        <Card key={label}>
                          <CardContent className="p-5">
                            <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
                            <p className="mt-1 text-3xl font-bold">{value}%</p>
                            <Progress value={value} className="mt-2 h-1.5" />
                          </CardContent>
                        </Card>
                      ))}
                    </div>

                    <Card>
                      <CardHeader>
                        <CardTitle className="text-base">
                          {performance.team.name} — {MONTHS[performance.period.month - 1]} {performance.period.year}
                        </CardTitle>
                        <CardDescription>
                          {performance.summary.headcount} member
                          {performance.summary.headcount === 1 ? "" : "s"} ·{" "}
                          {performance.summary.totalCompleted} of {performance.summary.totalTasks} tasks completed
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="overflow-x-auto">
                        {performance.members.length === 0 ? (
                          <p className="py-6 text-center text-sm text-muted-foreground">
                            This team has no members to report on yet.
                          </p>
                        ) : (
                          <table className="w-full text-sm">
                            <thead>
                              <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                                <th className="px-2 py-2">Member</th>
                                <th className="px-2 py-2 text-right">Tasks</th>
                                <th className="px-2 py-2 text-right">Completed</th>
                                <th className="px-2 py-2 text-right">Consistency</th>
                                <th className="px-2 py-2 text-right">Punctuality</th>
                                <th className="px-2 py-2 text-right">Quality</th>
                                <th className="px-2 py-2 text-right">Regularity</th>
                              </tr>
                            </thead>
                            <tbody>
                              {performance.members.map(row => (
                                <tr key={row.teamMember._id} className="border-b last:border-0">
                                  <td className="px-2 py-2">
                                    <p className="font-medium">{fullName(row.teamMember)}</p>
                                    {row.teamMember.position && (
                                      <p className="text-xs text-muted-foreground">{row.teamMember.position}</p>
                                    )}
                                  </td>
                                  <td className="px-2 py-2 text-right">{row.totalTasks}</td>
                                  <td className="px-2 py-2 text-right">{row.totalCompleted}</td>
                                  <td className="px-2 py-2 text-right">{row.consistencyScore}%</td>
                                  <td className="px-2 py-2 text-right">{row.punctualityScore}%</td>
                                  <td className="px-2 py-2 text-right">{row.qualityScore}%</td>
                                  <td className="px-2 py-2 text-right">{row.regularityScore}%</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </CardContent>
                    </Card>
                  </>
                )}
              </TabsContent>
            </Tabs>
          )}

          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <DialogContent className="max-w-lg">
              <DialogHeader>
                <DialogTitle>{editing ? `Edit ${editing.name}` : "New team"}</DialogTitle>
                <DialogDescription>
                  A team has one manager and the members who report to them.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4">
                <div>
                  <Label htmlFor="teamName">Name</Label>
                  <Input
                    id="teamName"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g. Field Operations"
                  />
                </div>

                <div>
                  <Label htmlFor="teamDescription">Description</Label>
                  <Textarea
                    id="teamDescription"
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    placeholder="What this team is responsible for"
                    rows={2}
                  />
                </div>

                <div>
                  <Label htmlFor="teamManager">Manager</Label>
                  <TeamMemberPicker
                    id="teamManager"
                    value={form.manager || null}
                    onChange={(id) => setForm(f => ({ ...f, manager: id ?? "" }))}
                    placeholder="Choose a manager"
                  />
                </div>

                <div>
                  <Label htmlFor="teamProject">Project</Label>
                  <Select
                    value={form.project || "none"}
                    onValueChange={v => setForm(f => ({ ...f, project: v === "none" ? "" : v }))}
                  >
                    <SelectTrigger id="teamProject" className="mt-1">
                      <SelectValue placeholder="No project" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">No project</SelectItem>
                      {projects.map(p => (
                        <SelectItem key={p._id} value={p._id}>{p.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="teamMembers">Members</Label>
                  <MemberMultiSelect
                    id="teamMembers"
                    value={form.members.filter(m => m._id !== form.manager)}
                    onChange={(members) => setForm(f => ({ ...f, members }))}
                  />
                  {form.members.filter(m => m._id !== form.manager).length > 0 && (
                    <div className="space-y-1 rounded-lg border border-border p-2">
                      <p className="text-xs text-muted-foreground">Role on this team (optional)</p>
                      {form.members
                        .filter(m => m._id !== form.manager)
                        .map(m => (
                          <div key={m._id} className="flex items-center gap-2">
                            <span className="min-w-0 flex-1 truncate text-sm">{fullName(m)}</span>
                            <Input
                              aria-label={`Role of ${fullName(m)} on this team`}
                              value={form.roles[m._id] ?? ""}
                              onChange={e =>
                                setForm(f => ({ ...f, roles: { ...f.roles, [m._id]: e.target.value } }))
                              }
                              placeholder="e.g. Field coordinator"
                              className="h-8 w-48 text-xs"
                            />
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              </div>

              <DialogFooter>
                <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
                <Button onClick={save} disabled={saving}>
                  {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  {editing ? "Save changes" : "Create team"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
  );

  return embedded ? content : (
    <PageShell>{content}</PageShell>
  );
}
