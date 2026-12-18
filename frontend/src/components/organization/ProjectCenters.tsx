'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from '@/components/ui/use-toast';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Building2, ChevronRight, MapPin, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useHasPermission } from '@/components/PermissionGuard';
import api from '@/lib/api/client';
import { Spinner } from '@/components/ui/spinner';
import { ErrorState } from '@/components/ui/error-state';
import { SubmitButton } from '@/components/ui/submit-button';
import { getErrorMessage } from '@/lib/errorHandler';

/**
 * The organisation's real shape: Project → Centre → sub-units.
 *
 * A centre is a locality — Narol, Naroda — and the sub-units are the kinds of
 * place the project runs there, with a count. Read the other way round, the same
 * locality would appear once per facility type and its address would be stored
 * several times over.
 *
 * Sub-unit types are free text on purpose: community centres, salons and studios
 * are one project's vocabulary, and another will have its own.
 */

interface SubUnit { type: string; count: number; notes?: string }

interface Center {
  _id: string;
  name: string;
  code?: string;
  address?: string;
  city?: string;
  state?: string;
  subUnits: SubUnit[];
}

interface ProjectNode {
  _id: string;
  name: string;
  status: string;
  centerCount: number;
  /** Rolled up by the server, so the headline and the breakdown cannot drift. */
  subUnitTotals: Array<{ type: string; count: number }>;
  centers: Center[];
}

const emptyDraft = { name: '', code: '', address: '', city: '', state: '' };

export default function ProjectCenters({ canManage }: { canManage: boolean }) {
  const router = useRouter();
  // The report asks for projects to be addable from here too. The link goes to
  // the project form rather than a copy of it: creating a project needs a
  // manager, dates and a status, and a second form for that is how two screens
  // start disagreeing about what a project is.
  const canCreateProject = useHasPermission('create_project');

  const [projects, setProjects] = useState<ProjectNode[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  /** The centre being edited, or null when the dialog is adding a new one. */
  const [editing, setEditing] = useState<Center | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<Center | null>(null);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [draft, setDraft] = useState(emptyDraft);
  const [draftProject, setDraftProject] = useState<string>('');
  const [draftUnits, setDraftUnits] = useState<SubUnit[]>([]);
  const [unitType, setUnitType] = useState('');
  const [unitCount, setUnitCount] = useState('1');

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/org/structure');
      const list: ProjectNode[] = data?.data ?? [];
      setProjects(list);
      setSelected(prev => prev && list.some(p => p._id === prev) ? prev : list[0]?._id ?? null);
      setLoadError(null);
    } catch (error) {
      setProjects([]);
      setLoadError(error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const addUnit = () => {
    const type = unitType.trim();
    const count = Number(unitCount);
    if (!type) return;
    if (!Number.isInteger(count) || count < 1) {
      toast({ title: 'Count must be a whole number of at least 1', variant: 'destructive' });
      return;
    }
    if (draftUnits.some(u => u.type.toLowerCase() === type.toLowerCase())) {
      toast({
        title: `"${type}" is already listed`,
        description: 'Give it a single row with the total count.',
        variant: 'destructive',
      });
      return;
    }
    setDraftUnits(prev => [...prev, { type, count }]);
    setUnitType('');
    setUnitCount('1');
  };

  const openAdd = () => {
    setEditing(null);
    setDraft(emptyDraft);
    setDraftUnits([]);
    setDraftProject(selected ?? '');
    setDialogOpen(true);
  };

  /**
   * Editing an existing centre. Without this the only way to correct an address
   * or a count was to delete the centre and enter it again, which is a poor
   * trade for a typo — and PATCH /org/centers/:id existed the whole time with
   * nothing calling it. The project is fixed while editing: moving a centre to
   * another project is a different decision, and the endpoint does not accept it.
   */
  const openEdit = (center: Center, projectId: string) => {
    setEditing(center);
    setDraft({
      name: center.name,
      code: center.code ?? '',
      address: center.address ?? '',
      city: center.city ?? '',
      state: center.state ?? '',
    });
    setDraftUnits(center.subUnits.map(u => ({ ...u })));
    setDraftProject(projectId);
    setDialogOpen(true);
  };

  const saveCenter = async () => {
    if (!draftProject) {
      toast({ title: 'Choose which project this centre belongs to', variant: 'destructive' });
      return;
    }
    if (!draft.name.trim()) {
      toast({ title: 'The centre needs a name', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        await api.patch(`/org/centers/${editing._id}`, { ...draft, subUnits: draftUnits });
        toast({ title: `${draft.name.trim()} updated` });
      } else {
        await api.post('/org/centers', { project: draftProject, ...draft, subUnits: draftUnits });
        toast({ title: `${draft.name.trim()} added` });
      }
      setDialogOpen(false);
      setEditing(null);
      setDraft(emptyDraft);
      setDraftUnits([]);
      setSelected(draftProject);
      await load();
    } catch (error: unknown) {
      toast({
        title: editing ? 'Could not update the centre' : 'Could not add the centre',
        description: getErrorMessage(error, 'Please try again.'),
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const removeCenter = async (center: Center) => {
    try {
      await api.delete(`/org/centers/${center._id}`);
      toast({ title: `Removed ${center.name}` });
      await load();
    } catch (error) {
      toast({ title: 'Could not remove the centre', description: getErrorMessage(error, 'Please try again.'), variant: 'destructive' });
    } finally {
      setConfirmRemove(null);
    }
  };

  if (loading) {
    return (
      <Spinner center label="Loading the organisation structure" className="py-8" />
    );
  }

  if (loadError) {
    return <ErrorState error={loadError} fallback="The organisation structure could not be loaded" onRetry={load} />;
  }

  const active = projects.find(p => p._id === selected) ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold">Projects and centres</h3>
          <p className="text-sm text-muted-foreground">
            Where each project operates, and what it runs there. Projects come from Project
            Management; the centres beneath them are managed here and nowhere else.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canCreateProject && (
            <Button variant="outline" onClick={() => router.push('/dashboard/projects/create')} className="gap-2">
              <Plus className="h-4 w-4" />
              Add project
            </Button>
          )}
          {canManage && projects.length > 0 && (
            <Button onClick={openAdd} className="gap-2">
              <Plus className="h-4 w-4" />
              Add centre
            </Button>
          )}
        </div>
      </div>

      {projects.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            <Building2 className="h-8 w-8 mx-auto mb-3 opacity-30" />
            <p>No projects yet. Add one, then record the centres it operates from.</p>
            {canCreateProject && (
              <Button className="mt-4 gap-2" onClick={() => router.push('/dashboard/projects/create')}>
                <Plus className="h-4 w-4" />
                Add project
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[16rem_1fr]">
          {/* Projects list */}
          <div className="space-y-1">
            {projects.map(project => (
              <button
                key={project._id}
                onClick={() => setSelected(project._id)}
                className={`w-full text-left rounded-lg border px-3 py-2.5 transition-colors ${
                  selected === project._id ? 'bg-primary text-primary-foreground' : 'hover:bg-accent'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium truncate">{project.name}</span>
                  <ChevronRight className="h-4 w-4 shrink-0 opacity-60" />
                </div>
                <span className={`text-xs ${selected === project._id ? 'opacity-80' : 'text-muted-foreground'}`}>
                  {project.centerCount} centre{project.centerCount === 1 ? '' : 's'}
                </span>
              </button>
            ))}
          </div>

          {/* Selected project's centres */}
          <div className="space-y-4">
            {active && active.subUnitTotals.length > 0 && (
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">{active.name} — totals</CardTitle>
                  <CardDescription>Added up across every centre, so this always matches the breakdown below.</CardDescription>
                </CardHeader>
                <CardContent className="flex flex-wrap gap-2">
                  {active.subUnitTotals.map(total => (
                    <Badge key={total.type} variant="secondary" className="text-sm">
                      {total.count} {total.type}{total.count === 1 ? '' : 's'}
                    </Badge>
                  ))}
                </CardContent>
              </Card>
            )}

            {!active || active.centers.length === 0 ? (
              <Card>
                <CardContent className="py-10 text-center text-sm text-muted-foreground">
                  <MapPin className="h-8 w-8 mx-auto mb-3 opacity-30" />
                  No centres recorded for this project yet.
                </CardContent>
              </Card>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {active.centers.map(center => (
                  <Card key={center._id}>
                    <CardHeader className="pb-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <CardTitle className="text-base truncate">{center.name}</CardTitle>
                          {(center.city || center.state || center.address) && (
                            <CardDescription className="truncate">
                              {[center.address, center.city, center.state].filter(Boolean).join(', ')}
                            </CardDescription>
                          )}
                        </div>
                        {canManage && (
                          <div className="flex shrink-0 gap-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              aria-label={`Edit ${center.name}`}
                              onClick={() => openEdit(center, active._id)}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              aria-label={`Remove ${center.name}`}
                              onClick={() => setConfirmRemove(center)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        )}
                      </div>
                    </CardHeader>
                    <CardContent>
                      {center.subUnits.length === 0 ? (
                        <p className="text-xs text-muted-foreground">No sub-units recorded.</p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {center.subUnits.map(unit => (
                            <Badge key={unit.type} variant="outline" className="font-normal">
                              {unit.count} × {unit.type}
                            </Badge>
                          ))}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.name}` : 'Add a centre'}</DialogTitle>
            <DialogDescription>
              A centre is a locality the project operates in. List what it runs there below.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="center-project">Project</Label>
              <Select value={draftProject} onValueChange={setDraftProject} disabled={!!editing}>
                <SelectTrigger id="center-project"><SelectValue placeholder="Choose a project" /></SelectTrigger>
                <SelectContent>
                  {projects.map(p => <SelectItem key={p._id} value={p._id}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
              {editing && (
                <p className="text-xs text-muted-foreground">
                  A centre stays with its project. Remove it and add it under the other one to move it.
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="center-name">Centre name</Label>
                <Input
                  id="center-name"
                  value={draft.name}
                  onChange={e => setDraft({ ...draft, name: e.target.value })}
                  placeholder="The locality"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="center-city">City</Label>
                <Input
                  id="center-city"
                  value={draft.city}
                  onChange={e => setDraft({ ...draft, city: e.target.value })}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="center-address">Address</Label>
              <Input
                id="center-address"
                value={draft.address}
                onChange={e => setDraft({ ...draft, address: e.target.value })}
              />
            </div>

            <div className="space-y-2 rounded-lg border p-3">
              <Label htmlFor="center-unit-type">Sub-units at this centre</Label>
              <div className="flex gap-2">
                <Input
                  id="center-unit-type"
                  value={unitType}
                  onChange={e => setUnitType(e.target.value)}
                  placeholder="Kind of place"
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addUnit(); } }}
                />
                <Input
                  type="number"
                  min={1}
                  value={unitCount}
                  onChange={e => setUnitCount(e.target.value)}
                  className="w-20"
                  aria-label="How many"
                />
                <Button type="button" variant="outline" onClick={addUnit}>Add</Button>
              </div>
              {draftUnits.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {draftUnits.map(unit => (
                    <Badge key={unit.type} variant="secondary" className="gap-1">
                      {unit.count} × {unit.type}
                      <button
                        type="button"
                        aria-label={`Remove ${unit.type}`}
                        onClick={() => setDraftUnits(prev => prev.filter(u => u.type !== unit.type))}
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>Cancel</Button>
            <SubmitButton type="button" onClick={saveCenter} pending={saving} className="gap-2">
              {editing ? 'Save changes' : 'Add centre'}
            </SubmitButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Removing a centre takes its sub-unit counts with it, and the totals
          above are summed from them — so it is asked about rather than done on
          a single click of a small icon. */}
      <AlertDialog open={!!confirmRemove} onOpenChange={open => { if (!open) setConfirmRemove(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {confirmRemove?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmRemove && confirmRemove.subUnits.length > 0
                ? `Its ${confirmRemove.subUnits.map(u => `${u.count} ${u.type}`).join(', ')} will stop counting towards this project's totals.`
                : "This centre will stop counting towards this project's totals."}
              {' '}This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => confirmRemove && removeCenter(confirmRemove)}>
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
