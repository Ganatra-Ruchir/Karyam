"use client";

import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { TrendingUp, FileText, AlertCircle, CheckCircle, Clock, PenLine } from 'lucide-react';
import api from '@/lib/api';
import { describeRequestError } from '@/lib/api/requestError';
import { useToast } from '@/hooks/use-toast';
import { ErrorState } from '@/components/ui/error-state';
import { formatDateTime } from '@/lib/format';

export default function PolicyAnalyticsDashboard() {
  const { toast } = useToast();
  const [analytics, setAnalytics] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [policies, setPolicies] = useState<any[]>([]);
  const [selectedPolicyId, setSelectedPolicyId] = useState<string | undefined>(undefined);
  const [breakdown, setBreakdown] = useState<any>(null);
  const [breakdownLoading, setBreakdownLoading] = useState(false);

  useEffect(() => {
    fetchAnalytics();
    fetchPolicies();
  }, []);

  const handlePolicySelect = (policyId: string) => {
    setSelectedPolicyId(policyId);
    void fetchBreakdown(policyId);
  };

  const fetchAnalytics = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await api.get('/policy-analytics/overall');
      setAnalytics(response.data);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };

  const fetchPolicies = async () => {
    try {
      const response = await api.get('/policies');
      const all = Array.isArray(response.data) ? response.data : [];
      setPolicies(all.filter((p: any) => p.status === 'published'));
    } catch {
      try {
        // fallback: derive from acknowledgment records
        const response = await api.get('/policy-acknowledgments', { params: { limit: 200 } });
        const acks = Array.isArray(response.data) ? response.data : [];
        const seen = new Set<string>();
        const unique: any[] = [];
        for (const a of acks) {
          const id = a.policyId?._id ?? a.policyId;
          if (id && !seen.has(id)) {
            seen.add(id);
            unique.push({ _id: id, title: a.policyName, version: a.policyVersion });
          }
        }
        setPolicies(unique);
      } catch (error) {
        toast({ title: describeRequestError(error, 'Policies could not be loaded.'), variant: 'destructive' });
      }
    }
  };

  const fetchBreakdown = async (policyId: string) => {
    setBreakdownLoading(true);
    setBreakdown(null);
    try {
      const response = await api.get(`/policy-acknowledgments/breakdown/${policyId}`);
      setBreakdown(response.data);
    } catch (error) {
      toast({ title: describeRequestError(error, 'The acknowledgment breakdown could not be loaded.'), variant: 'destructive' });
    } finally {
      setBreakdownLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="p-6 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => (
            <Card key={i}>
              <CardContent className="pt-6">
                <div className="h-8 bg-muted animate-pulse rounded mb-2" />
                <div className="h-4 bg-muted animate-pulse rounded w-2/3" />
              </CardContent>
            </Card>
          ))}
        </div>
        <Card>
          <CardContent className="pt-6">
            <div className="h-40 bg-muted animate-pulse rounded" />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (error || !analytics) {
    return (
      <div className="p-6">
        <Card>
          <CardContent className="py-6">
            <ErrorState
              title="Failed to load analytics"
              error={error}
              fallback="The server may be calculating data for the first time. This can take a moment."
              onRetry={fetchAnalytics}
            />
          </CardContent>
        </Card>
      </div>
    );
  }

  const { summary, categoryStats, acknowledgmentTypeStats } = analytics;

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold">Policy Analytics Dashboard</h1>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Total Policies</CardTitle>
            <FileText className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{summary.totalPolicies}</div>
            <p className="text-xs text-muted-foreground">Published policies</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Acknowledgment Rate</CardTitle>
            <TrendingUp className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{summary.overallAcknowledgmentRate.toFixed(1)}%</div>
            <Progress value={summary.overallAcknowledgmentRate} className="mt-2" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Pending</CardTitle>
            <AlertCircle className="h-4 w-4 text-warning" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{summary.totalPending}</div>
            <p className="text-xs text-muted-foreground">Awaiting acknowledgment</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Overdue</CardTitle>
            <AlertCircle className="h-4 w-4 text-error" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-error">{summary.totalOverdue}</div>
            <p className="text-xs text-muted-foreground">Requires immediate action</p>
          </CardContent>
        </Card>
      </div>

      {/* Category Stats */}
      <Card>
        <CardHeader>
          <CardTitle>Acknowledgment by Category</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {categoryStats.map((cat: any) => (
              <div key={cat.category} className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{cat.category}</span>
                    <Badge variant="outline">{cat.rate.toFixed(1)}%</Badge>
                  </div>
                  <span className="text-sm text-muted-foreground">
                    {cat.acknowledged} / {cat.total}
                  </span>
                </div>
                <Progress value={cat.rate} />
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Acknowledgment Type Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Mandatory Immediate</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              <div className="flex justify-between text-sm">
                <span>Total:</span>
                <span className="font-bold">{acknowledgmentTypeStats.mandatory_immediate.total}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span>Acknowledged:</span>
                <span className="text-success">{acknowledgmentTypeStats.mandatory_immediate.acknowledged}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span>Pending:</span>
                <span className="text-error">{acknowledgmentTypeStats.mandatory_immediate.pending}</span>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Mandatory Grace Period</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              <div className="flex justify-between text-sm">
                <span>Total:</span>
                <span className="font-bold">{acknowledgmentTypeStats.mandatory_grace.total}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span>Acknowledged:</span>
                <span className="text-success">{acknowledgmentTypeStats.mandatory_grace.acknowledged}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span>Pending:</span>
                <span className="text-warning">{acknowledgmentTypeStats.mandatory_grace.pending}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span>Overdue:</span>
                <span className="text-error">{acknowledgmentTypeStats.mandatory_grace.overdue}</span>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Optional</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              <div className="flex justify-between text-sm">
                <span>Total:</span>
                <span className="font-bold">{acknowledgmentTypeStats.optional.total}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span>Acknowledged:</span>
                <span className="text-success">{acknowledgmentTypeStats.optional.acknowledged}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span>Pending:</span>
                <span className="text-muted-foreground">{acknowledgmentTypeStats.optional.pending}</span>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Overall Stats */}
      <Card>
        <CardHeader>
          <CardTitle>Overall Statistics</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="text-center">
              <div className="text-3xl font-bold text-success">{summary.totalAcknowledged}</div>
              <p className="text-sm text-muted-foreground">Acknowledged</p>
            </div>
            <div className="text-center">
              <div className="text-3xl font-bold text-warning">{summary.totalPending}</div>
              <p className="text-sm text-muted-foreground">Pending</p>
            </div>
            <div className="text-center">
              <div className="text-3xl font-bold text-error">{summary.totalOverdue}</div>
              <p className="text-sm text-muted-foreground">Overdue</p>
            </div>
            <div className="text-center">
              <div className="text-3xl font-bold">{analytics.totalTeamMembers}</div>
              <p className="text-sm text-muted-foreground">Total Team Members</p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Per-Policy Signature Breakdown */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <PenLine className="h-5 w-5" />
            Signature Details
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <select
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring"
            defaultValue=""
            onChange={(e) => { if (e.target.value) handlePolicySelect(e.target.value); }}
          >
            <option value="" disabled>Select a policy to view signatures</option>
            {policies.map((p) => (
              <option key={p._id} value={p._id}>{p.title} · v{p.version}</option>
            ))}
          </select>

          {breakdownLoading && (
            <div className="space-y-2">
              {[...Array(3)].map((_, i) => <div key={i} className="h-16 bg-muted animate-pulse rounded" />)}
            </div>
          )}

          {!breakdownLoading && breakdown && (
            <div className="space-y-4">
              <div className="flex gap-4 text-sm">
                <span className="flex items-center gap-1 text-success font-medium">
                  <CheckCircle className="h-4 w-4" />
                  {breakdown.acknowledged?.length ?? 0} signed
                </span>
                <span className="flex items-center gap-1 text-warning font-medium">
                  <Clock className="h-4 w-4" />
                  {breakdown.pending?.length ?? 0} pending
                </span>
                <span className="text-muted-foreground">of {breakdown.total} targeted</span>
              </div>

              {breakdown.acknowledged?.length > 0 && (
                <div className="space-y-3">
                  <p className="text-sm font-semibold text-success">Signed</p>
                  {breakdown.acknowledged.map((a: any, i: number) => (
                    <div key={i} className="rounded-lg border bg-success-subtle p-4 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-medium text-sm">
                            {a.teamMember?.firstName} {a.teamMember?.lastName}
                            <span className="ml-2 text-xs text-muted-foreground font-normal">({a.teamMember?.teamMemberId})</span>
                          </p>
                          <p className="text-xs text-muted-foreground">{a.teamMember?.email}</p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-xs text-muted-foreground">{formatDateTime(a.acknowledgedAt)}</p>
                          <Badge variant="outline" className="mt-1 text-xs">
                            {a.verificationMethod === 'otp' ? 'OTP verified' : 'Signature only'}
                          </Badge>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 rounded-md border bg-card px-3 py-2 text-sm">
                        <PenLine className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <span className="font-medium text-muted-foreground">&quot;{a.signature}&quot;</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {breakdown.pending?.length > 0 && (
                <div className="space-y-2">
                  <p className="text-sm font-semibold text-warning">Not yet signed</p>
                  <div className="divide-y rounded-lg border">
                    {breakdown.pending.map((e: any) => (
                      <div key={e._id} className="flex items-center justify-between px-4 py-2.5 text-sm">
                        <span>
                          {e.firstName} {e.lastName}
                          <span className="ml-2 text-xs text-muted-foreground">({e.teamMemberId})</span>
                        </span>
                        <span className="text-xs text-muted-foreground">{e.email}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {!breakdownLoading && !breakdown && !selectedPolicyId && (
            <p className="text-sm text-muted-foreground text-center py-6">
              {policies.length === 0 ? 'No published policies found.' : 'Select a policy above to view its signature details.'}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
