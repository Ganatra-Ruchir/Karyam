"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { toast } from '@/components/ui/use-toast';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { ArrowLeft, Loader2, Calendar, AlertCircle, Upload, X, AlertTriangle, CalendarDays, ShieldAlert, Info } from 'lucide-react';
import { IconButton } from '@/components/ui/icon-button';
import { SubmitButton } from '@/components/ui/submit-button';
import { ColleaguePicker, type ComboboxOption } from '@/components/hr/ColleaguePicker';
import { useHasPermission } from '@/components/PermissionGuard';
import leaveAPI, { LeaveType, LeaveBalance, LeavePreview, leaveDocumentProblem } from '@/lib/api/leaveAPI';
import holidayAPI from '@/lib/api/holidayAPI';
import api from '@/lib/api/client';
import { describeRequestError } from '@/lib/api/requestError';
import { formatDay, formatDayShort, todayInput } from '@/lib/leaveDates';

const WORK_STATUS_OPTIONS = [
  { value: 'completed', label: 'Work Completed' },
  { value: 'delegated', label: 'Delegated to Colleague' },
  { value: 'pending', label: 'Pending / On Hold' },
  { value: 'urgent', label: 'Urgent — Needs Immediate Cover' },
];

/** The earliest date this type may start, as the server says; today when the field is missing. */
const earliestStartDate = (type?: LeaveType): string => type?.earliestStartDate ?? todayInput();

const emptyForm = {
  leaveType: '',
  startDate: '',
  endDate: '',
  halfDay: false,
  reason: '',
  workStatus: '',
  emergencyContact: '',
};

export default function ApplyLeavePage() {
  const router = useRouter();
  const { user } = useAuth();

  // Mirrors the server rule in constants/absenceEligibility: an account that
  // administers the absence system is not a subject of it. Root is exempt.
  const isAdministrator = useHasPermission('access_admin_dashboard') && user?.role !== 'root';

  const [teamMemberId, setTeamMemberId] = useState<string | null>(null);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [balance, setBalance] = useState<LeaveBalance | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [docFile, setDocFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [handover, setHandover] = useState<ComboboxOption | null>(null);
  const [preview, setPreview] = useState<LeavePreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [holidayCount, setHolidayCount] = useState({ total: 0, public: 0, optional: 0, restricted: 0 });

  useEffect(() => {
    holidayAPI.getCount(new Date().getFullYear())
      .then(setHolidayCount)
      .catch(() => { /* The holiday summary is informational; the form works without it. */ });
  }, []);

  useEffect(() => {
    if (!user) return;
    api.get('/team-members/me')
      .then(res => { if (res.data?._id) setTeamMemberId(res.data._id); })
      .catch(err => toast({ title: 'Your profile could not be loaded', description: describeRequestError(err, 'Could not load your team member profile'), variant: 'destructive' }))
      .finally(() => setLoading(false));
  }, [user]);

  // Each request settles on its own, so a failure in one cannot blank the rest.
  useEffect(() => {
    if (!teamMemberId) return;
    let cancelled = false;

    leaveAPI.getLeaveTypes()
      .then(types => {
        if (cancelled) return;
        setLeaveTypes(types);
        if (types.length > 0) setForm(f => (f.leaveType ? f : { ...f, leaveType: types[0].type }));
      })
      .catch(err => {
        if (!cancelled) toast({ title: 'Absence types could not be loaded', description: describeRequestError(err, 'Reload the page, or ask HR to check the absence policy'), variant: 'destructive' });
      });

    leaveAPI.getMyBalance()
      .then(bal => { if (!cancelled) setBalance(bal); })
      .catch(() => { /* The balance is shown by the preview too; it is not a precondition for filing. */ });

    return () => { cancelled = true; };
  }, [teamMemberId]);

  const selectedType = leaveTypes.find(lt => lt.type === form.leaveType);
  const selectedBalance = balance?.balances.find(b => b.leaveType === form.leaveType);
  const singleDay = !!form.startDate && form.startDate === form.endDate;

  // A half day is only ever one day.
  useEffect(() => {
    if (form.halfDay && !singleDay) setForm(f => ({ ...f, halfDay: false }));
  }, [singleDay, form.halfDay]);

  // The server counts the days — weekly offs from the member's shift, holidays
  // that apply to them, the sandwich rule, the balance and what overflows it.
  useEffect(() => {
    setPreviewError(null);
    if (!teamMemberId || !form.leaveType || !form.startDate || !form.endDate) { setPreview(null); return; }
    if (form.endDate < form.startDate) { setPreview(null); setPreviewError('End date cannot be before start date'); return; }
    let cancelled = false;
    setPreviewing(true);
    const timer = setTimeout(() => {
      leaveAPI.preview({ leaveType: form.leaveType, startDate: form.startDate, endDate: form.endDate, halfDay: form.halfDay })
        .then(result => { if (!cancelled) setPreview(result); })
        .catch(err => {
          if (cancelled) return;
          setPreview(null);
          setPreviewError(describeRequestError(err, 'These dates could not be checked'));
        })
        .finally(() => { if (!cancelled) setPreviewing(false); });
    }, 350);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [teamMemberId, form.leaveType, form.startDate, form.endDate, form.halfDay]);

  const docRequired = preview?.documentRequired ?? selectedType?.documentRequired === true;

  // Things the server will refuse. Overflow past the allowance is not one of
  // them — it is a warning about how the extra days will be treated.
  const blockers: string[] = [];
  if (previewError) blockers.push(previewError);
  if (preview?.overlap) blockers.push(`This overlaps your ${preview.overlap.status} leave from ${formatDay(preview.overlap.startDate)} to ${formatDay(preview.overlap.endDate)}.`);
  if (preview?.blackout && !preview.blackout.allowExceptions) blockers.push(`Leave cannot be taken during "${preview.blackout.name}".`);
  if (preview && form.leaveType === 'comp-off' && preview.balance.overflowDays > 0) {
    blockers.push(`You have ${Math.max((preview.balance.available ?? 0) - preview.balance.pendingDays, 0)} comp-off day(s) available for these dates.`);
  }

  const onDocSelected = (file: File | null) => {
    if (!file) { setDocFile(null); return; }
    const problem = leaveDocumentProblem(file);
    if (problem) {
      toast({ title: 'File not accepted', description: problem, variant: 'destructive' });
      return;
    }
    setDocFile(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.leaveType || !form.startDate || !form.endDate || !form.reason.trim()) {
      toast({ title: 'Validation', description: 'Absence type, dates and reason are required', variant: 'destructive' });
      return;
    }
    if (blockers.length > 0) {
      toast({ title: 'This request cannot be filed', description: blockers[0], variant: 'destructive' });
      return;
    }
    if (docRequired && !docFile) {
      toast({ title: 'Validation', description: 'A supporting document is required for this absence type', variant: 'destructive' });
      return;
    }
    setSubmitting(true);
    try {
      const leave = await leaveAPI.create({
        leaveType: form.leaveType,
        startDate: form.startDate,
        endDate: form.endDate,
        reason: form.reason.trim(),
        ...(form.halfDay && { halfDay: true }),
        ...(handover && { handoverTo: handover.value }),
        ...(form.workStatus && { workStatus: form.workStatus }),
        ...(form.emergencyContact && { emergencyContact: form.emergencyContact }),
      });
      if (docFile && leave._id) {
        try {
          await leaveAPI.uploadDocument(leave._id, docFile);
        } catch (err) {
          toast({
            title: 'Request filed, but the document did not upload',
            description: `${describeRequestError(err, 'Upload failed')} — attach it again from My Absences.`,
            variant: 'destructive',
          });
        }
      }
      const notice = leave?.overflowNotice;
      if (notice && notice.overflowDays > 0) {
        toast({
          title: 'Submitted — part of this is beyond your allowance',
          description: `${notice.pooledDays} day(s) come from your allowance and ${notice.overflowDays} day(s) will be treated as ${notice.overflowLeaveType} leave.`,
        });
      } else {
        toast({ title: 'Submitted', description: leave?.status === 'approved' ? 'Your absence was approved automatically.' : 'Your absence request was sent for approval.' });
      }
      router.push('/dashboard/self-service?tab=my-leaves');
    } catch (err) {
      toast({ title: 'Request not submitted', description: describeRequestError(err, 'Failed to submit request'), variant: 'destructive' });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <PageShell>
        <div className="flex justify-center items-center min-h-[60vh]">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      </PageShell>
    );
  }

  if (!teamMemberId) {
    return (
      <PageShell maxWidth="sm">
        <Card>
          <CardContent className="p-8 text-center text-muted-foreground">
            <AlertCircle className="h-8 w-8 mx-auto mb-3 opacity-50" />
            <p>Your account is not linked to a team member profile. Please contact HR.</p>
          </CardContent>
        </Card>
      </PageShell>
    );
  }

  if (isAdministrator) {
    return (
      <PageShell maxWidth="md">
        <div className="space-y-6">
          <PageHeader
            title="Request Absence"
            description="Administrators manage absence rather than request it"
            icon={CalendarDays}
            breadcrumb={<Button variant="ghost" size="sm" onClick={() => router.back()}><ArrowLeft className="h-4 w-4 mr-1" />Back</Button>}
          />
          <Alert>
            <ShieldAlert className="h-4 w-4" />
            <AlertDescription>
              Your account administers the absence system, so it cannot raise its own request.
              Ask another approver to record the absence for you — that way the record names both of you.
            </AlertDescription>
          </Alert>
        </div>
      </PageShell>
    );
  }

  const bal = preview?.balance;

  return (
    <PageShell maxWidth="md">
      <div className="space-y-6">
        <PageHeader
          title="Request Absence"
          description="Submit a new absence request"
          icon={CalendarDays}
          breadcrumb={<Button variant="ghost" size="sm" onClick={() => router.back()}><ArrowLeft className="h-4 w-4 mr-1" />Back</Button>}
        />

        <Card className="border-border">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm flex items-center gap-2"><CalendarDays className="h-4 w-4" />Holidays {new Date().getFullYear()}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-4 gap-2 text-center">
              <div><p className="text-xl font-bold text-primary">{holidayCount.total}</p><p className="text-xs text-muted-foreground">Total</p></div>
              <div><p className="text-xl font-bold text-success">{holidayCount.public}</p><p className="text-xs text-muted-foreground">Public</p></div>
              <div><p className="text-xl font-bold text-info">{holidayCount.optional}</p><p className="text-xs text-muted-foreground">Optional</p></div>
              <div><p className="text-xl font-bold text-warning">{holidayCount.restricted}</p><p className="text-xs text-muted-foreground">Restricted</p></div>
            </div>
          </CardContent>
        </Card>

        {/* What the request would cost, as the server counts it */}
        {(selectedType || selectedBalance) && (
          <div className="flex items-center gap-3 p-3 rounded-lg border border-border bg-muted/40">
            <Calendar className="h-5 w-5 text-muted-foreground shrink-0" />
            <div className="flex-1 text-sm">
              <span className="font-medium">{selectedType?.displayName || form.leaveType}</span>
              <span className="text-muted-foreground ml-2">
                {bal?.unlimited || selectedType?.unlimited
                  ? 'No limit — days taken are recorded, not deducted'
                  : bal
                    ? `${bal.available ?? 0} day(s) available${bal.pendingDays > 0 ? `, ${bal.pendingDays} reserved by pending requests` : ''}`
                    : selectedBalance
                      ? `${selectedBalance.available} day(s) available${selectedBalance.carriedForward > 0 ? ` (incl. ${selectedBalance.carriedForward} carried forward)` : ''}`
                      : 'Pick dates to see the cost'}
              </span>
            </div>
            {previewing ? (
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            ) : preview ? (
              <Badge variant={bal && bal.overflowDays > 0 ? 'destructive' : 'secondary'}>{preview.totalDays} day(s) charged</Badge>
            ) : null}
          </div>
        )}

        {preview && (
          <Card className="border-border">
            <CardContent className="p-4 space-y-3 text-sm">
              <div className="grid grid-cols-3 gap-3 text-center">
                <div><p className="text-xs text-muted-foreground">Working days</p><p className="text-lg font-bold text-foreground">{preview.halfDay ? 0.5 : preview.workingDays}</p></div>
                <div><p className="text-xs text-muted-foreground">Sandwiched days</p><p className="text-lg font-bold text-foreground">{preview.sandwichDays}</p></div>
                <div><p className="text-xs text-muted-foreground">Total charged</p><p className="text-lg font-bold text-foreground">{preview.totalDays}</p></div>
              </div>
              {preview.nonWorkingDays.length > 0 && (
                <div>
                  <p className="text-xs font-medium text-muted-foreground mb-1">Weekly offs and holidays in this period</p>
                  <ul className="space-y-1 text-xs text-muted-foreground">
                    {preview.nonWorkingDays.map(day => (
                      <li key={day.date} className="flex items-center gap-2">
                        <span className="w-1.5 h-1.5 rounded-full bg-primary" />
                        {formatDayShort(day.date)} · {day.kind === 'holiday' ? (day.name || 'Holiday') : 'Weekly off'}
                        {preview.sandwichDates.includes(day.date) && <Badge variant="outline" className="text-[10px] py-0">charged</Badge>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {preview.sandwichDays > 0 && (
                <p className="flex items-start gap-2 text-xs text-warning">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  {preview.ruleApplied ?? 'The sandwich rule'} charges {preview.sandwichDays} weekly off / holiday day(s) that fall between leave days
                  {preview.sandwichDates.some(d => d < preview.startDate || d > preview.endDate) ? ', including the days bridging to your other leave' : ''}.
                </p>
              )}
              {preview.sandwichDays === 0 && preview.nonWorkingDays.length > 0 && (
                <p className="flex items-start gap-2 text-xs text-muted-foreground"><Info className="h-4 w-4 shrink-0" />Weekly offs and holidays in this period are not charged.</p>
              )}
            </CardContent>
          </Card>
        )}

        {bal && bal.overflowDays > 0 && form.leaveType !== 'comp-off' && (
          <Alert>
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription>
              {bal.coveredDays} day(s) fit in your allowance; the other {bal.overflowDays} day(s) will be treated as <strong>{bal.overflowLeaveType}</strong> leave
              {bal.overflowLeaveType === 'unpaid' ? ' and deducted from pay' : ''}. You can still submit the request.
            </AlertDescription>
          </Alert>
        )}

        {preview?.blackout?.allowExceptions && (
          <Alert>
            <ShieldAlert className="h-4 w-4" />
            <AlertDescription>
              These dates fall in the &quot;{preview.blackout.name}&quot; blackout period. The request can be filed but needs an additional {preview.blackout.approvalLevel === 'ceo' ? 'director' : 'HR'} approval.
            </AlertDescription>
          </Alert>
        )}

        {blockers.length > 0 && (
          <div className="space-y-2">
            {blockers.map((v, i) => (
              <div key={i} className="flex items-start gap-2 p-3 rounded-lg border border-destructive/50 bg-destructive/5 text-sm text-destructive">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" /><span>{v}</span>
              </div>
            ))}
          </div>
        )}

        {selectedType && (
          <Card className="border-border">
            <CardHeader className="pb-2 pt-4 px-4">
              <CardTitle className="text-sm text-muted-foreground font-medium">Policy Rules — {selectedType.displayName || selectedType.type}</CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4">
              <ul className="grid grid-cols-2 md:grid-cols-3 gap-2 text-xs text-foreground">
                {!selectedType.unlimited && form.leaveType !== 'comp-off' && <li><span className="font-medium">{selectedType.totalDays}</span> days/year</li>}
                {!!selectedType.maxConsecutiveDays && selectedType.maxConsecutiveDays > 0 && <li>Max <span className="font-medium">{selectedType.maxConsecutiveDays}</span> consecutive days</li>}
                {selectedType.carryForwardLimit > 0 && <li>Carry forward up to <span className="font-medium">{selectedType.carryForwardLimit}</span> days</li>}
                <li>{selectedType.requiresApproval === false ? 'Approved automatically' : 'Requires approval'}</li>
                <li>{selectedType.documentRequired ? 'Document required' : 'No document needed'}</li>
                {(selectedType.sandwichRuleApplies || selectedType.extendedSandwichRuleApplies) && <li>Sandwich rule applies</li>}
                <li>{selectedType.encashmentAllowed ? `Encashable (max ${selectedType.maxEncashmentDays}d)` : 'Not encashable'}</li>
              </ul>
            </CardContent>
          </Card>
        )}

        <form onSubmit={handleSubmit}>
          <Card>
            <CardHeader className="pb-4"><CardTitle className="text-base">Absence Details</CardTitle></CardHeader>
            <CardContent className="space-y-5">
              <div>
                <Label htmlFor="leave-type">Absence Type <span className="text-destructive">*</span></Label>
                <Select value={form.leaveType} onValueChange={v => setForm({ ...form, leaveType: v })}>
                  <SelectTrigger id="leave-type" className="mt-1"><SelectValue placeholder="Select type" /></SelectTrigger>
                  <SelectContent>
                    {leaveTypes.map(lt => {
                      const row = balance?.balances.find(b => b.leaveType === lt.type);
                      return (
                        <SelectItem key={lt.type} value={lt.type}>
                          {lt.displayName || lt.type}
                          {lt.unlimited
                            ? <span className="ml-2 text-muted-foreground text-xs">(no limit)</span>
                            : row && <span className="ml-2 text-muted-foreground text-xs">({row.available} left)</span>}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="leave-start">Start Date <span className="text-destructive">*</span></Label>
                  <Input id="leave-start" type="date" className="mt-1" value={form.startDate} min={earliestStartDate(selectedType)}
                    onChange={e => setForm(f => ({ ...f, startDate: e.target.value, endDate: f.endDate && f.endDate >= e.target.value ? f.endDate : e.target.value }))} required />
                </div>
                <div>
                  <Label htmlFor="leave-end">End Date <span className="text-destructive">*</span></Label>
                  <Input id="leave-end" type="date" className="mt-1" value={form.endDate} min={form.startDate || earliestStartDate(selectedType)}
                    onChange={e => setForm({ ...form, endDate: e.target.value })} required />
                </div>
              </div>

              {selectedType?.noticeDays ? (
                <p className="text-xs text-muted-foreground">
                  A planned absence needs {selectedType.noticeDays} day{selectedType.noticeDays === 1 ? '' : 's'} notice, so the earliest start is {formatDay(earliestStartDate(selectedType))}. For an emergency, choose SOS or Critical.
                </p>
              ) : selectedType ? (
                <p className="text-xs text-muted-foreground">This is an emergency type — it can be dated from {formatDay(earliestStartDate(selectedType))}, including days already past.</p>
              ) : null}

              <div className="flex items-center justify-between rounded-lg border border-border p-3">
                <div>
                  <Label htmlFor="leave-half-day" className="text-sm font-medium">Half Day Absence</Label>
                  <p className="text-xs text-muted-foreground">{singleDay ? 'Half of a single working day' : 'Choose the same start and end date to take half a day'}</p>
                </div>
                <Switch id="leave-half-day" checked={form.halfDay} disabled={!singleDay} onCheckedChange={v => setForm({ ...form, halfDay: v })} />
              </div>

              <div>
                <Label htmlFor="leave-reason">Reason <span className="text-destructive">*</span></Label>
                <Textarea id="leave-reason" className="mt-1 resize-none" rows={4} maxLength={500}
                  placeholder="Please provide a reason for your absence request"
                  value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} required />
                <p className="text-xs text-muted-foreground mt-1 text-right">{form.reason.length}/500 characters</p>
              </div>

              <div>
                <Label htmlFor="leave-handover">Work Handover To</Label>
                <ColleaguePicker
                  id="leave-handover"
                  className="mt-1"
                  value={handover}
                  onChange={setHandover}
                  placeholder="Select colleague"
                />
              </div>

              <div>
                <Label id="leave-work-status">Work Status</Label>
                <div className="mt-1 flex flex-wrap gap-2" role="group" aria-labelledby="leave-work-status">
                  {WORK_STATUS_OPTIONS.map(o => (
                    <button key={o.value} type="button"
                      onClick={() => setForm({ ...form, workStatus: form.workStatus === o.value ? '' : o.value })}
                      aria-pressed={form.workStatus === o.value}
                      className={`px-3 py-1.5 rounded-md border text-sm font-medium transition-all ${form.workStatus === o.value ? 'bg-primary text-primary-foreground border-primary' : 'bg-background border-border text-muted-foreground hover:bg-muted'}`}>
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <Label htmlFor="leave-emergency-contact">Emergency Contact Number</Label>
                <Input id="leave-emergency-contact" className="mt-1" placeholder="Contact number where you can be reached during absence"
                  value={form.emergencyContact} onChange={e => setForm({ ...form, emergencyContact: e.target.value })} />
              </div>

              <div>
                <Label className="flex items-center gap-1.5">
                  Supporting Document
                  {docRequired ? <span className="text-destructive">*</span> : <span className="text-xs text-muted-foreground font-normal">(Optional)</span>}
                </Label>
                {docRequired && <p className="text-xs text-warning mt-0.5 mb-1">This absence type requires a supporting document (e.g. a medical certificate).</p>}
                {docFile ? (
                  <div className="mt-1 flex items-center gap-2 p-2 border border-border rounded-md bg-muted/40">
                    <Upload className="h-4 w-4 text-muted-foreground shrink-0" />
                    <span className="text-sm flex-1 truncate">{docFile.name}</span>
                    <IconButton size="sm" className="h-6 w-6 p-0 shrink-0" onClick={() => setDocFile(null)} label="Remove file" icon={<X className="h-3.5 w-3.5" />} />
                  </div>
                ) : (
                  <label className="mt-1 flex items-center justify-center gap-2 border-2 border-dashed border-border rounded-md p-4 cursor-pointer hover:bg-muted/40 transition-colors">
                    <Upload className="h-4 w-4 text-muted-foreground" />
                    <span className="text-sm text-muted-foreground">PDF, JPG or PNG, up to 5 MB</span>
                    <input type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                      onChange={e => { onDocSelected(e.target.files?.[0] ?? null); e.target.value = ''; }} />
                  </label>
                )}
              </div>
            </CardContent>
          </Card>

          <div className="flex justify-end gap-3 mt-4">
            <Button type="button" variant="outline" onClick={() => router.back()}>Cancel</Button>
            <SubmitButton pending={submitting} pendingText="Submitting…" disabled={previewing || blockers.length > 0}>
              Submit Request
            </SubmitButton>
          </div>
        </form>
      </div>
    </PageShell>
  );
}
