// frontend/src/app/dashboard/settings/page.tsx
"use client";

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import NotificationSettings from '@/components/settings/NotificationSettings';
import CalendarSyncSettings from '@/components/settings/CalendarSyncSettings';
import AppearanceSettings from '@/components/settings/AppearanceSettings';
import SecuritySettings from '@/components/settings/SecuritySettings';
import OrganizationSettings from '@/components/settings/OrganizationSettings';
import Link from 'next/link';
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { toast } from '@/components/ui/use-toast';
import { useHasAnyPermission } from '@/components/PermissionGuard';
import { Settings } from 'lucide-react';

/** What the Google callback reports back through the URL it redirects to. */
const CALENDAR_OUTCOMES: Record<string, { title: string; description: string; destructive?: boolean }> = {
  connected: {
    title: 'Google Calendar connected',
    description: 'Meetings you organise will be copied across from now on.',
  },
  declined: {
    title: 'Authorisation declined',
    description: 'Nothing was connected. You can try again whenever you like.',
    destructive: true,
  },
  expired: {
    title: 'That link expired',
    description: 'Authorisation links are valid for a few minutes. Start again.',
    destructive: true,
  },
  failed: {
    title: 'Could not connect Google Calendar',
    description: 'The reason is in the server log. Check the Google credentials and try again.',
    destructive: true,
  },
};

function SettingsTabs() {
  const searchParams = useSearchParams();
  const [activeTab, setActiveTab] = useState(searchParams.get('tab') || 'notifications');

  // Everything else here is a personal preference. The organisation's own
  // defaults — its timezone, its check-in window — moved across when
  // Organization Setup was trimmed to structure and people, so this one tab is
  // org-wide and only appears to somebody entitled to read those settings.
  const canViewOrgSettings = useHasAnyPermission(['view_settings', 'view_admin_settings']);

  // The Google callback redirects here rather than returning JSON to a browser,
  // and this is where its outcome is reported.
  useEffect(() => {
    const outcome = searchParams.get('calendar');
    if (!outcome) return;
    const message = CALENDAR_OUTCOMES[outcome];
    if (message) {
      toast({
        title: message.title,
        description: message.description,
        variant: message.destructive ? 'destructive' : undefined,
      });
    }
    // Clear it so a refresh does not repeat the toast.
    window.history.replaceState({}, '', '/dashboard/settings');
  }, [searchParams]);

  return (
    <PageShell maxWidth="lg">
      <div className="space-y-6">
        <PageHeader
          title="Settings"
          description="Manage how the app behaves for you."
          icon={Settings}
        />

        <p className="text-sm text-muted-foreground">
          To edit your personal information, visit your{' '}
          <Link href="/dashboard/profile" className="underline underline-offset-2 hover:text-foreground">profile</Link>.
        </p>

        <Tabs defaultValue="notifications" value={activeTab} onValueChange={setActiveTab} className="space-y-6">
          <TabsList className={canViewOrgSettings ? 'grid grid-cols-5 w-full max-w-3xl' : 'grid grid-cols-4 w-full max-w-2xl'}>
            <TabsTrigger value="notifications">Notifications</TabsTrigger>
            <TabsTrigger value="appearance">Appearance</TabsTrigger>
            <TabsTrigger value="security">Security</TabsTrigger>
            <TabsTrigger value="calendar">Calendar</TabsTrigger>
            {canViewOrgSettings && <TabsTrigger value="organisation">Organisation</TabsTrigger>}
          </TabsList>

          <TabsContent value="notifications">
            <Card>
              <CardHeader>
                <CardTitle>Notification Preferences</CardTitle>
                <CardDescription>Configure how and when you receive notifications</CardDescription>
              </CardHeader>
              <CardContent>
                <NotificationSettings />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="appearance">
            <Card>
              <CardHeader>
                <CardTitle>Appearance Settings</CardTitle>
                <CardDescription>Customize the look and feel of your application</CardDescription>
              </CardHeader>
              <CardContent>
                <AppearanceSettings />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="calendar">
            <Card>
              <CardHeader>
                <CardTitle>Calendar Sync</CardTitle>
                <CardDescription>Connect your own Google Calendar to keep meetings in step</CardDescription>
              </CardHeader>
              <CardContent>
                <CalendarSyncSettings />
              </CardContent>
            </Card>
          </TabsContent>

          {canViewOrgSettings && (
            <TabsContent value="organisation">
              <Card>
                <CardHeader>
                  <CardTitle>Organisation Defaults</CardTitle>
                  <CardDescription>
                    Company identity, localization and the check-in window. These apply to
                    everybody, not just to you.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <OrganizationSettings />
                </CardContent>
              </Card>
            </TabsContent>
          )}

          <TabsContent value="security">
            <Card>
              <CardHeader>
                <CardTitle>Security Settings</CardTitle>
                <CardDescription>Manage your password and security preferences</CardDescription>
              </CardHeader>
              <CardContent>
                <SecuritySettings />
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </PageShell>
  );
}

/**
 * useSearchParams needs a Suspense boundary, or the whole route opts out of
 * static rendering at build time.
 */
export default function SettingsPage() {
  return (
    <Suspense fallback={null}>
      <SettingsTabs />
    </Suspense>
  );
}
