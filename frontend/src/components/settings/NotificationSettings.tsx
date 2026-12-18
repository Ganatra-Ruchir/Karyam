"use client";

import { useEffect, useMemo, useState } from 'react';
import { Bell, Calendar, CalendarClock, ClipboardList, FileCheck, MessageSquare, Save, RotateCcw, Users } from 'lucide-react';
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/components/ui/use-toast";
import api from '@/lib/api/client';
import { Spinner } from "@/components/ui/spinner";
import { ErrorState } from "@/components/ui/error-state";
import { getErrorMessage } from "@/lib/errorHandler";

type Category = 'tasks' | 'leave' | 'attendance' | 'policies' | 'meetings' | 'messages' | 'allocations';
type Channel = 'inApp' | 'email';

interface Prefs {
  inApp: Record<Category, boolean>;
  email: Record<Category, boolean>;
}

const CATEGORIES: { key: Category; title: string; description: string; icon: React.ComponentType<{ className?: string }> }[] = [
  {
    key: 'tasks',
    title: 'Tasks',
    description: 'When you are assigned a task, when its status changes, or when someone comments on it.',
    icon: ClipboardList,
  },
  {
    key: 'leave',
    title: 'Absence',
    description: 'When your absence request is approved or rejected.',
    icon: Calendar,
  },
  {
    key: 'attendance',
    title: 'Attendance',
    description: 'When work hours fall outside the expected range (under/over-hours alerts).',
    icon: Bell,
  },
  {
    key: 'policies',
    title: 'Policies',
    description: 'When a new policy is published, when an acknowledgment is due, or when one is overdue.',
    icon: FileCheck,
  },
  {
    key: 'meetings',
    title: 'Meetings',
    description: 'When you are invited to a meeting, or a meeting you are in is changed or cancelled.',
    icon: CalendarClock,
  },
  {
    key: 'messages',
    title: 'Messages',
    description: 'When someone sends you a message.',
    icon: MessageSquare,
  },
  {
    key: 'allocations',
    title: 'Resource allocation',
    description: 'When you are allocated to a project, or your allocation goes over capacity.',
    icon: Users,
  },
];

const allOn = (): Record<Category, boolean> =>
  Object.fromEntries(CATEGORIES.map(({ key }) => [key, true])) as Record<Category, boolean>;

const ALL_ON: Prefs = { inApp: allOn(), email: allOn() };

export default function NotificationSettings() {
  const { toast } = useToast();
  const [prefs, setPrefs] = useState<Prefs>(ALL_ON);
  const [pristine, setPristine] = useState<Prefs>(ALL_ON);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [saving, setSaving] = useState(false);

  const isDirty = useMemo(() => JSON.stringify(prefs) !== JSON.stringify(pristine), [prefs, pristine]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        setLoadError(null);
        const res = await api.get('/notification-preferences/me');
        if (cancelled) return;
        const data = res.data?.data;
        if (data) {
          const next: Prefs = {
            inApp: { ...ALL_ON.inApp, ...(data.inApp || {}) },
            email: { ...ALL_ON.email, ...(data.email || {}) },
          };
          setPrefs(next);
          setPristine(next);
        }
      } catch (error) {
        // Showing the all-on defaults here would let a save overwrite the real choices.
        if (!cancelled) setLoadError(error);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [reloadKey]);

  const toggle = (category: Category, channel: Channel) => {
    setPrefs(prev => ({
      ...prev,
      [channel]: { ...prev[channel], [category]: !prev[channel][category] },
    }));
  };

  const handleSave = async () => {
    try {
      setSaving(true);
      const res = await api.put('/notification-preferences/me', prefs);
      const data = res.data?.data;
      const next: Prefs = data
        ? {
            inApp: { ...ALL_ON.inApp, ...(data.inApp || {}) },
            email: { ...ALL_ON.email, ...(data.email || {}) },
          }
        : prefs;
      setPrefs(next);
      setPristine(next);
      toast({ title: 'Notification preferences updated' });
    } catch (err: unknown) {
      toast({
        title: 'Save failed',
        description: getErrorMessage(err, 'Could not update preferences.'),
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => setPrefs(pristine);

  if (loading) {
    return <Spinner center label="Loading notification preferences" />;
  }

  if (loadError) {
    return (
      <ErrorState
        error={loadError}
        fallback="Failed to load notification preferences"
        onRetry={() => setReloadKey(k => k + 1)}
      />
    );
  }

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Choose which events you&apos;d like to be notified about, and on which channel.
        In-app notifications appear in your bell menu. Email notifications go to your registered address.
      </p>

      {/* Column header (desktop) */}
      <div className="hidden md:grid grid-cols-[1fr_120px_120px] items-center gap-4 px-4 text-xs uppercase tracking-wide text-muted-foreground">
        <span>Event</span>
        <span className="text-center">In-app</span>
        <span className="text-center">Email</span>
      </div>

      <div className="space-y-3">
        {CATEGORIES.map(({ key, title, description, icon: Icon }) => (
          <Card key={key}>
            <CardContent className="pt-6">
              <div className="grid grid-cols-1 md:grid-cols-[1fr_120px_120px] gap-4 items-center">
                <div className="flex gap-3 min-w-0">
                  <div className="shrink-0 rounded-md border bg-muted/40 p-2">
                    <Icon className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-base font-medium leading-none">{title}</p>
                    <p className="text-sm text-muted-foreground">{description}</p>
                  </div>
                </div>

                {/* In-app */}
                <div className="flex items-center justify-between md:justify-center">
                  <span className="text-sm md:hidden">In-app</span>
                  <Switch
                    aria-label={`${title} in-app`}
                    checked={prefs.inApp[key]}
                    onCheckedChange={() => toggle(key, 'inApp')}
                  />
                </div>

                {/* Email */}
                <div className="flex items-center justify-between md:justify-center">
                  <span className="text-sm md:hidden">Email</span>
                  <Switch
                    aria-label={`${title} email`}
                    checked={prefs.email[key]}
                    onCheckedChange={() => toggle(key, 'email')}
                  />
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card className="bg-muted/30 border-dashed">
        <CardHeader>
          <CardTitle className="text-base">Not configurable yet</CardTitle>
          <CardDescription>
            Payroll events (payslip available, FNF finalized) and weekly attendance summaries don&apos;t have a
            backend dispatcher yet. They&apos;ll show up here once they&apos;re wired.
          </CardDescription>
        </CardHeader>
      </Card>

      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={handleReset} disabled={!isDirty || saving}>
          <RotateCcw className="mr-2 h-4 w-4" /> Reset
        </Button>
        <Button onClick={handleSave} disabled={!isDirty || saving}>
          <Save className="mr-2 h-4 w-4" /> {saving ? 'Saving…' : 'Save changes'}
        </Button>
      </div>
    </div>
  );
}
