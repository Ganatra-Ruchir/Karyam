"use client";

import { useCallback, useEffect, useState } from 'react';
import { Sun, Moon, Laptop, Save, RotateCcw } from 'lucide-react';
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/use-toast";
import { cn } from "@/lib/utils";
import { Spinner } from "@/components/ui/spinner";
import { getErrorMessage } from "@/lib/errorHandler";
import { getSettings, bulkUpdateSettings } from '@/lib/api/index';
import { SettingScope } from '@/types/settings';

type Theme = 'light' | 'dark' | 'system';
type FontSize = 'small' | 'medium' | 'large';

interface Appearance {
  theme: Theme;
  fontSize: FontSize;
  compactMode: boolean;
}

const DEFAULTS: Appearance = { theme: 'system', fontSize: 'medium', compactMode: false };
const STORAGE_KEY = 'app-appearance-settings';

const applyToDOM = (s: Appearance) => {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;

  const wantsDark = s.theme === 'dark'
    || (s.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  root.classList.toggle('dark', wantsDark);
  root.setAttribute('data-theme', wantsDark ? 'dark' : 'light');

  root.classList.remove('text-small', 'text-medium', 'text-large');
  root.classList.add(`text-${s.fontSize}`);

  root.classList.toggle('compact-mode', s.compactMode);
};

const readLocal = (): Appearance | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : null;
  } catch {
    return null;
  }
};

const writeLocal = (s: Appearance) => {
  if (typeof window === 'undefined') return;
  try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); } catch { /* ignore */ }
};

export default function AppearanceSettings() {
  const { toast } = useToast();
  const [settings, setSettings] = useState<Appearance>(DEFAULTS);
  const [pristine, setPristine] = useState<Appearance>(DEFAULTS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const isDirty = JSON.stringify(settings) !== JSON.stringify(pristine);

  // Initial load: localStorage first for instant paint, then server overrides
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const cached = readLocal();
      if (cached) {
        setSettings(cached);
        setPristine(cached);
        applyToDOM(cached);
      }
      try {
        const remote = await getSettings(SettingScope.USER, 'appearance', 'keyValue');
        if (cancelled) return;
        if (remote?.appearance) {
          const merged: Appearance = { ...DEFAULTS, ...(remote.appearance as Partial<Appearance>) };
          setSettings(merged);
          setPristine(merged);
          applyToDOM(merged);
          writeLocal(merged);
        } else if (!cached) {
          setLoading(false);
          applyToDOM(DEFAULTS);
        }
      } catch {
        // Offline / 401 / etc — keep local cache. No toast spam.
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Track OS-level theme changes when in 'system' mode
  useEffect(() => {
    if (settings.theme !== 'system' || typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyToDOM(settings);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [settings]);

  const update = useCallback(<K extends keyof Appearance>(key: K, value: Appearance[K]) => {
    setSettings(prev => {
      const next = { ...prev, [key]: value };
      applyToDOM(next);
      writeLocal(next);
      return next;
    });
  }, []);

  const handleSave = async () => {
    try {
      setSaving(true);
      await bulkUpdateSettings([{ key: 'appearance', value: settings }], SettingScope.USER);
      setPristine(settings);
      toast({ title: 'Appearance saved' });
    } catch (error) {
      toast({ title: 'Save failed', description: `Applied locally but could not sync to server: ${getErrorMessage(error, 'request failed')}`, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    setSettings(pristine);
    applyToDOM(pristine);
    writeLocal(pristine);
  };

  if (loading) {
    return <Spinner center label="Loading appearance settings" />;
  }

  return (
    <div className="space-y-6">
      {/* Theme */}
      <section className="space-y-3">
        <p id="appearance-theme-label" className="text-base font-medium leading-none">Theme</p>
        <div className="grid grid-cols-3 gap-2" role="group" aria-labelledby="appearance-theme-label">
          {([
            { value: 'light', icon: Sun, label: 'Light' },
            { value: 'dark', icon: Moon, label: 'Dark' },
            { value: 'system', icon: Laptop, label: 'System' },
          ] as const).map(({ value, icon: Icon, label }) => (
            <Button
              key={value}
              type="button"
              variant={settings.theme === value ? 'default' : 'outline'}
              className={cn(
                'flex flex-col items-center justify-center h-24 gap-2',
                settings.theme === value && 'border-2 border-primary'
              )}
              onClick={() => update('theme', value)}
              aria-pressed={settings.theme === value}
            >
              <Icon className="h-6 w-6" aria-hidden="true" />
              <span>{label}</span>
            </Button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          {settings.theme === 'system' ? 'Matches your operating system.' : `Always ${settings.theme}.`}
        </p>
      </section>

      {/* Font size */}
      <section className="space-y-3 rounded-md border p-4">
        <p id="appearance-font-label" className="text-sm font-medium leading-none">Font size</p>
        <RadioGroup
          aria-labelledby="appearance-font-label"
          value={settings.fontSize}
          onValueChange={(v) => update('fontSize', v as FontSize)}
          className="flex flex-wrap gap-4"
        >
          <div className="flex items-center space-x-2">
            <RadioGroupItem value="small" id="font-small" />
            <Label htmlFor="font-small" className="text-sm">Small</Label>
          </div>
          <div className="flex items-center space-x-2">
            <RadioGroupItem value="medium" id="font-medium" />
            <Label htmlFor="font-medium" className="text-base">Medium</Label>
          </div>
          <div className="flex items-center space-x-2">
            <RadioGroupItem value="large" id="font-large" />
            <Label htmlFor="font-large" className="text-lg">Large</Label>
          </div>
        </RadioGroup>
      </section>

      {/* Compact mode */}
      <section className="flex items-center justify-between rounded-md border p-4">
        <div>
          <Label htmlFor="compactMode" className="font-medium">Compact mode</Label>
          <p className="text-sm text-muted-foreground">Tighten spacing across the app.</p>
        </div>
        <Switch
          id="compactMode"
          checked={settings.compactMode}
          onCheckedChange={(v) => update('compactMode', v)}
        />
      </section>

      {/* Actions */}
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
