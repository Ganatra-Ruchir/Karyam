"use client";

import { useState, useEffect } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Card, CardContent } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import {
  FileText,
  BarChart3,
  Users,
  Download,
  Shield,
  Target,
  LayoutTemplate,
  FolderOpen,
  AlertCircle,
  TrendingUp,
  Clock
} from 'lucide-react';
import api from '@/lib/api';
import { describeRequestError } from '@/lib/api/requestError';
import { formatPercent } from '@/lib/format';
import { toast } from '@/components/ui/use-toast';
import { usePermissions } from '@/contexts/PermissionContext';

import PolicyList from '@/components/policies/PolicyList';
import PolicyAnalyticsDashboard from '@/components/policies/PolicyAnalyticsDashboard';
import TargetAudienceManager from '@/components/policies/TargetAudienceManager';
import ComplianceReports from '@/components/policies/ComplianceReports';
import PolicyTemplateManager from '@/components/policies/PolicyTemplateManager';
import PolicyCategoryManager from '@/components/policies/PolicyCategoryManager';
import PolicySecuritySettings from '@/components/policies/PolicySecuritySettings';

export default function PolicyManagementPage() {
  const [activeTab, setActiveTab] = useState('policies');
  const { hasPermission } = usePermissions();
  const canSeeAcks = hasPermission('view_policy_acknowledgments');
  const canSeeReports = hasPermission('generate_compliance_reports');
  const canSeeCategories = hasPermission('view_policy_categories');
  const [counts, setCounts] = useState({
    policies: 0, draft: 0, published: 0,
    categories: 0, templates: 0, audiences: 0,
    pending: 0, overdue: 0, ackRate: 0
  });

  useEffect(() => {
    fetchCounts();
  }, []);

  const fetchCounts = async () => {
    try {
      const [policiesRes, categoriesRes, templatesRes, audiencesRes, analyticsRes] = await Promise.allSettled([
        api.get('/policies'),
        api.get('/policy-categories'),
        api.get('/policy-templates'),
        api.get('/target-audiences'),
        api.get('/policy-analytics/overall')
      ]);

      // A tab the caller may not open answers 403; its count simply stays at zero.
      const list = (r: PromiseSettledResult<{ data: unknown }>) =>
        r.status === 'fulfilled' && Array.isArray(r.value.data) ? (r.value.data as Array<{ status?: string }>) : [];
      const policies = list(policiesRes);
      const categories = list(categoriesRes);
      const templates = list(templatesRes);
      const audiences = list(audiencesRes);
      const analytics = analyticsRes.status === 'fulfilled' ? analyticsRes.value.data : null;

      setCounts({
        policies: policies.length,
        draft: policies.filter((p) => p.status === 'draft').length,
        published: policies.filter((p) => p.status === 'published').length,
        categories: categories.length,
        templates: templates.length,
        audiences: audiences.length,
        pending: analytics?.summary?.totalPending ?? 0,
        overdue: analytics?.summary?.totalOverdue ?? 0,
        ackRate: analytics?.summary?.overallAcknowledgmentRate ?? 0
      });
    } catch (error) {
      toast({
        title: 'Could not load the policy summary',
        description: describeRequestError(error, 'The counts above may be out of date.'),
        variant: 'destructive',
      });
    }
  };

  return (
    <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="Policy Management"
            description="Manage policies, track acknowledgments, and ensure compliance"
            icon={FileText}
          />

          {/* Summary Bar */}
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-4">
            <Card>
              <CardContent className="pt-4 pb-3">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 bg-info-subtle rounded">
                    <FileText className="h-3.5 w-3.5 text-info" />
                  </div>
                  <div>
                    <p className="text-xl font-bold leading-none">{counts.policies}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">Total Policies</p>
                  </div>
                </div>
                <div className="flex gap-2 mt-2">
                  <span className="text-xs text-muted-foreground">{counts.draft} draft</span>
                  <span className="text-xs text-muted-foreground">·</span>
                  <span className="text-xs text-success">{counts.published} published</span>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="pt-4 pb-3">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 bg-success-subtle rounded">
                    <TrendingUp className="h-3.5 w-3.5 text-success" />
                  </div>
                  <div>
                    <p className="text-xl font-bold leading-none">{formatPercent(counts.ackRate, { decimals: 0 })}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">Ack. Rate</p>
                  </div>
                </div>
                <Progress value={counts.ackRate} className="mt-2 h-1" />
              </CardContent>
            </Card>

            <Card>
              <CardContent className="pt-4 pb-3">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 bg-warning-subtle rounded">
                    <Clock className="h-3.5 w-3.5 text-warning" />
                  </div>
                  <div>
                    <p className="text-xl font-bold leading-none">{counts.pending}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">Pending</p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="pt-4 pb-3">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 bg-error-subtle rounded">
                    <AlertCircle className="h-3.5 w-3.5 text-error" />
                  </div>
                  <div>
                    <p className="text-xl font-bold leading-none text-error">{counts.overdue}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">Overdue</p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="pt-4 pb-3">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 bg-primary/10 rounded">
                    <FolderOpen className="h-3.5 w-3.5 text-primary" />
                  </div>
                  <div>
                    <p className="text-xl font-bold leading-none">{counts.categories}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">Categories</p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="pt-4 pb-3">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 bg-warning-subtle rounded">
                    <Users className="h-3.5 w-3.5 text-warning" />
                  </div>
                  <div>
                    <p className="text-xl font-bold leading-none">{counts.audiences}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">Audiences</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
            <TabsList className="flex flex-wrap h-auto gap-1">
              <TabsTrigger value="policies" className="flex items-center gap-2">
                <FileText className="h-4 w-4" />
                Policies
                {counts.policies > 0 && (
                  <span className="ml-1 text-xs bg-muted rounded-full px-1.5 py-0.5">{counts.policies}</span>
                )}
              </TabsTrigger>
              {canSeeAcks && (
                <TabsTrigger value="analytics" className="flex items-center gap-2">
                  <BarChart3 className="h-4 w-4" />
                  Analytics
                </TabsTrigger>
              )}
              <TabsTrigger value="audience" className="flex items-center gap-2">
                <Target className="h-4 w-4" />
                Audience
                {counts.audiences > 0 && (
                  <span className="ml-1 text-xs bg-muted rounded-full px-1.5 py-0.5">{counts.audiences}</span>
                )}
              </TabsTrigger>
              {canSeeReports && (
                <TabsTrigger value="reports" className="flex items-center gap-2">
                  <Download className="h-4 w-4" />
                  Reports
                </TabsTrigger>
              )}
              <TabsTrigger value="templates" className="flex items-center gap-2">
                <LayoutTemplate className="h-4 w-4" />
                Templates
                {counts.templates > 0 && (
                  <span className="ml-1 text-xs bg-muted rounded-full px-1.5 py-0.5">{counts.templates}</span>
                )}
              </TabsTrigger>
              {canSeeCategories && <TabsTrigger value="categories" className="flex items-center gap-2">
                <FolderOpen className="h-4 w-4" />
                Categories
                {counts.categories > 0 && (
                  <span className="ml-1 text-xs bg-muted rounded-full px-1.5 py-0.5">{counts.categories}</span>
                )}
              </TabsTrigger>}
              {canSeeAcks && (
                <TabsTrigger value="security" className="flex items-center gap-2">
                  <Shield className="h-4 w-4" />
                  Security
                </TabsTrigger>
              )}
            </TabsList>

            <TabsContent value="policies" className="space-y-4">
              <PolicyList onDataChange={fetchCounts} />
            </TabsContent>
            {canSeeAcks && (
              <TabsContent value="analytics" className="space-y-4">
                <PolicyAnalyticsDashboard />
              </TabsContent>
            )}
            <TabsContent value="audience" className="space-y-4">
              <TargetAudienceManager />
            </TabsContent>
            {canSeeReports && (
              <TabsContent value="reports" className="space-y-4">
                <ComplianceReports />
              </TabsContent>
            )}
            <TabsContent value="templates" className="space-y-4">
              <PolicyTemplateManager />
            </TabsContent>
            {canSeeCategories && (
              <TabsContent value="categories" className="space-y-4">
                <PolicyCategoryManager />
              </TabsContent>
            )}
            {canSeeAcks && (
              <TabsContent value="security" className="space-y-4">
                <PolicySecuritySettings />
              </TabsContent>
            )}
          </Tabs>
        </div>
    </PageShell>
  );
}