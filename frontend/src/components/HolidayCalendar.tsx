"use client";

import React, { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { toast } from '@/components/ui/use-toast';
import { Calendar, ChevronLeft, ChevronRight, Edit, Loader2, MapPin, Plus, Trash2 } from 'lucide-react';
import holidayAPI, { Holiday, HolidayInput, HolidayType, HOLIDAY_TYPES } from '@/lib/api/holidayAPI';
import { describeRequestError } from '@/lib/api/requestError';
import { useAuth } from '@/contexts/AuthContext';
import { useAttendanceSettings } from '@/hooks/useAttendanceSettings';
import { formatDayKey, storedDayKey, todayKey } from '@/lib/utils/orgTime';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const TYPE_CLASS: Record<string, string> = {
  public: 'bg-success-subtle text-success border-success',
  optional: 'bg-info-subtle text-info border-info',
  restricted: 'bg-warning-subtle text-warning border-warning',
  floating: 'bg-primary/10 text-primary border-primary',
};

interface HolidayForm {
  name: string;
  date: string;
  type: HolidayType;
  description: string;
  departments: string;
  locations: string;
  state: string;
  country: string;
  isActive: boolean;
}

const EMPTY_FORM: HolidayForm = {
  name: '', date: '', type: 'public', description: '', departments: '', locations: '', state: '', country: '', isActive: true,
};

const splitList = (value: string): string[] => value.split(',').map(s => s.trim()).filter(Boolean);

/** Where a holiday applies, in words; empty when it applies to everyone. */
const scopeOf = (h: Holiday): string => [
  h.departments?.length ? h.departments.join(', ') : '',
  h.locations?.length ? h.locations.join(', ') : '',
  h.state ?? '',
  h.country ?? '',
].filter(Boolean).join(' · ');

const HolidayCalendar: React.FC = () => {
  const { hasPermission } = useAuth();
  const canCreate = hasPermission('create_holiday');
  const canUpdate = hasPermission('update_holiday');
  const canDelete = hasPermission('delete_holiday');
  const { settings } = useAttendanceSettings();

  const [year, setYear] = useState(() => Number(todayKey().slice(0, 4)));
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id?: string; form: HolidayForm } | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Holiday | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fetchHolidays = useCallback(async () => {
    setLoading(true);
    try {
      setHolidays(await holidayAPI.getAll({ year }));
      setLoadError(null);
    } catch (error) {
      setLoadError(describeRequestError(error, 'Could not load holidays'));
    } finally {
      setLoading(false);
    }
  }, [year]);

  useEffect(() => { fetchHolidays(); }, [fetchHolidays]);

  const openNew = () => setEditing({ form: { ...EMPTY_FORM, date: todayKey(settings.timeZone) } });
  const openEdit = (h: Holiday) => setEditing({
    id: h._id,
    form: {
      name: h.name,
      date: storedDayKey(h.date),
      type: h.type,
      description: h.description ?? '',
      departments: (h.departments ?? []).join(', '),
      locations: (h.locations ?? []).join(', '),
      state: h.state ?? '',
      country: h.country ?? '',
      isActive: h.isActive !== false,
    },
  });

  const save = async () => {
    if (!editing) return;
    const { form } = editing;
    if (!form.name.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(form.date)) {
      toast({ title: 'Check the holiday', description: 'A name and a date are required', variant: 'destructive' });
      return;
    }
    const body: HolidayInput = {
      name: form.name.trim(),
      date: form.date,
      type: form.type,
      description: form.description.trim(),
      departments: splitList(form.departments),
      locations: splitList(form.locations),
      state: form.state.trim(),
      country: form.country.trim(),
      isActive: form.isActive,
    };
    setSaving(true);
    try {
      if (editing.id) await holidayAPI.update(editing.id, body);
      else await holidayAPI.create(body);
      toast({ title: editing.id ? 'Holiday updated' : 'Holiday added' });
      setEditing(null);
      // Show the saved holiday's year, or it would seem to vanish when added to another year.
      const savedYear = Number(form.date.slice(0, 4));
      if (savedYear !== year) setYear(savedYear);
      else fetchHolidays();
    } catch (error) {
      toast({ title: 'Error', description: describeRequestError(error, 'Failed to save holiday'), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await holidayAPI.delete(deleteTarget._id);
      toast({ title: 'Holiday deleted' });
      fetchHolidays();
    } catch (error) {
      toast({ title: 'Error', description: describeRequestError(error, 'Failed to delete holiday'), variant: 'destructive' });
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  };

  // Holiday dates are date-only values stored at UTC midnight.
  const byMonth = (month: number) => holidays
    .filter(h => Number(storedDayKey(h.date).slice(5, 7)) === month + 1)
    .sort((a, b) => storedDayKey(a.date).localeCompare(storedDayKey(b.date)));

  const form = editing?.form;
  const setForm = (patch: Partial<HolidayForm>) => setEditing(prev => (prev ? { ...prev, form: { ...prev.form, ...patch } } : prev));

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle className="flex items-center gap-2">
              <Calendar className="h-5 w-5" />
              Holiday Calendar
            </CardTitle>
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => setYear(y => y - 1)} aria-label="Previous year">
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <span className="text-lg font-semibold min-w-[80px] text-center">{year}</span>
                <Button variant="outline" size="sm" onClick={() => setYear(y => y + 1)} aria-label="Next year">
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
              {canCreate && (
                <Button size="sm" onClick={openNew}>
                  <Plus className="h-4 w-4 mr-2" />
                  Add Holiday
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
      </Card>

      {loadError ? (
        <Card>
          <CardContent className="p-6 text-sm text-error">
            <p>{loadError}</p>
            <Button variant="outline" size="sm" className="mt-3" onClick={fetchHolidays}>Try again</Button>
          </CardContent>
        </Card>
      ) : loading ? (
        <Card>
          <CardContent className="p-12 flex justify-center">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {MONTHS.map((month, index) => {
            const monthHolidays = byMonth(index);
            return (
              <Card key={month}>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-semibold flex items-center justify-between">
                    <span>{month}</span>
                    <Badge variant="secondary" className="text-xs">{monthHolidays.length}</Badge>
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {monthHolidays.length === 0 ? (
                    <p className="text-xs text-muted-foreground text-center py-4">No holidays</p>
                  ) : (
                    <div className="space-y-2">
                      {monthHolidays.map(holiday => {
                        const scope = scopeOf(holiday);
                        return (
                          <div key={holiday._id} className={`p-2 rounded-md border border-border ${holiday.isActive === false ? 'opacity-60' : ''}`}>
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium truncate">{holiday.name}</p>
                                <p className="text-xs text-muted-foreground">{formatDayKey(holiday.date)}</p>
                                {scope && (
                                  <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                                    <MapPin className="h-3 w-3 shrink-0" />{scope}
                                  </p>
                                )}
                              </div>
                              {(canUpdate || canDelete) && (
                                <div className="flex items-center gap-1 shrink-0">
                                  {canUpdate && (
                                    <Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={() => openEdit(holiday)} aria-label={`Edit ${holiday.name}`}>
                                      <Edit className="h-3 w-3" />
                                    </Button>
                                  )}
                                  {canDelete && (
                                    <Button variant="ghost" size="sm" className="h-6 w-6 p-0 text-destructive hover:text-destructive" onClick={() => setDeleteTarget(holiday)} aria-label={`Delete ${holiday.name}`}>
                                      <Trash2 className="h-3 w-3" />
                                    </Button>
                                  )}
                                </div>
                              )}
                            </div>
                            <div className="mt-1 flex flex-wrap gap-1">
                              <Badge variant="outline" className={`text-xs capitalize ${TYPE_CLASS[holiday.type] ?? 'bg-muted text-foreground border-border'}`}>
                                {holiday.type}
                              </Badge>
                              {holiday.isActive === false && <Badge variant="outline" className="text-xs">Inactive</Badge>}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog open={!!editing} onOpenChange={(open) => { if (!open && !saving) setEditing(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing?.id ? 'Edit Holiday' : 'Add Holiday'}</DialogTitle>
            <DialogDescription>
              Leave departments and locations empty for a holiday everyone gets. Optional and floating holidays count as a day off only for team members who opt in.
            </DialogDescription>
          </DialogHeader>
          {form && (
            <div className="space-y-4">
              <div>
                <Label htmlFor="holiday-name">Holiday name</Label>
                <Input id="holiday-name" value={form.name} onChange={e => setForm({ name: e.target.value })} placeholder="e.g. Independence Day" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="holiday-date">Date</Label>
                  <Input id="holiday-date" type="date" value={form.date} onChange={e => setForm({ date: e.target.value })} />
                </div>
                <div>
                  <Label htmlFor="holiday-type">Type</Label>
                  <Select value={form.type} onValueChange={(value) => setForm({ type: value as HolidayType })}>
                    <SelectTrigger id="holiday-type"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {HOLIDAY_TYPES.map(t => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div>
                <Label htmlFor="holiday-locations">Locations (cities or states, comma separated)</Label>
                <Input id="holiday-locations" value={form.locations} onChange={e => setForm({ locations: e.target.value })} placeholder="e.g. Mumbai, Pune" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="holiday-state">State</Label>
                  <Input id="holiday-state" value={form.state} onChange={e => setForm({ state: e.target.value })} placeholder="e.g. Maharashtra" />
                </div>
                <div>
                  <Label htmlFor="holiday-country">Country</Label>
                  <Input id="holiday-country" value={form.country} onChange={e => setForm({ country: e.target.value })} placeholder="e.g. India" />
                </div>
              </div>
              <div>
                <Label htmlFor="holiday-departments">Departments (comma separated)</Label>
                <Input id="holiday-departments" value={form.departments} onChange={e => setForm({ departments: e.target.value })} placeholder="Leave empty for every department" />
              </div>
              <div>
                <Label htmlFor="holiday-description">Description (optional)</Label>
                <Textarea id="holiday-description" rows={2} value={form.description} onChange={e => setForm({ description: e.target.value })} />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={form.isActive} onCheckedChange={(checked) => setForm({ isActive: !!checked })} />
                Active (inactive holidays are not counted as days off)
              </label>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)} disabled={saving}>Cancel</Button>
            <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : editing?.id ? 'Update' : 'Create'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => { if (!open && !deleting) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleteTarget?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Leave already approved around this date keeps the days it was charged. To stop counting a holiday without losing its history, mark it inactive instead.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={deleting} onClick={(e) => { e.preventDefault(); confirmDelete(); }}>
              {deleting ? 'Deleting…' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default HolidayCalendar;
