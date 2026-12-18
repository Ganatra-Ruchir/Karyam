"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { usePermissions } from "@/contexts/PermissionContext";
import EmptyState from "@/components/shared/EmptyState";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import api from "@/lib/api";
import { describeRequestError } from "@/lib/api/requestError";
import { formatDate } from "@/lib/format";
import {
  AlertCircle,
  CheckCircle,
  Clock,
  FileText,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
} from "lucide-react";

type PendingPolicy = {
  _id: string;
  title?: string;
  category?: string;
  version?: string;
  acknowledgmentType?: "mandatory_immediate" | "mandatory_grace" | "optional";
  requiresReacknowledgment?: boolean;
  isOverdue?: boolean;
  daysRemaining?: number;
};

type AcknowledgedPolicy = {
  _id: string;
  policyName?: string;
  policyVersion?: string;
  acknowledgedAt?: string;
  verificationMethod?: string;
};

type PublishedPolicy = {
  _id: string;
  title?: string;
  category?: string;
  version?: string;
};

type ComplianceStatus = {
  counts?: {
    overdue?: number;
  };
  policies?: {
    overdue?: PendingPolicy[];
  };
};

const fallbackPolicyTitle = "Untitled policy";
const fallbackPolicyCategory = "Uncategorized";

const formatPolicyTitle = (value?: string) => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : fallbackPolicyTitle;
};

const formatPolicyCategory = (value?: string) => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : fallbackPolicyCategory;
};

const formatPolicyVersion = (value?: string) => {
  const trimmed = value?.trim();
  return trimmed ? `v${trimmed}` : "Version unavailable";
};

const formatDateLabel = (value?: string) => {
  const label = formatDate(value);
  return label === "—" ? "Date unavailable" : label;
};

const getVerificationLabel = (value?: string) => {
  if (value === "otp") return "OTP verified";
  if (value === "signature") return "Signed";
  return "Acknowledged";
};

export default function PoliciesPage() {
  const [pendingPolicies, setPendingPolicies] = useState<PendingPolicy[]>([]);
  const [acknowledgedPolicies, setAcknowledgedPolicies] = useState<AcknowledgedPolicy[]>([]);
  const [publishedPolicies, setPublishedPolicies] = useState<PublishedPolicy[]>([]);
  const [complianceStatus, setComplianceStatus] = useState<ComplianceStatus | null>(null);
  const [hasTeamMemberRecord, setHasTeamMemberRecord] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const router = useRouter();
  const { toast } = useToast();
  const { hasAnyPermission, loading: permissionsLoading } = usePermissions();

  const canManagePolicies = hasAnyPermission(["create_policy", "update_policy", "publish_policy"]);

  const filterBySearch = <T,>(list: T[], getSearchText: (item: T) => string) => {
    const query = search.trim().toLowerCase();
    if (!query) return list;

    return list.filter((item) => getSearchText(item).toLowerCase().includes(query));
  };

  const fetchPublishedPolicies = async () => {
    try {
      const response = await api.get("/policies/published");
      setPublishedPolicies(Array.isArray(response.data) ? response.data : []);
    } catch (error) {
      setPublishedPolicies([]);
      toast({
        title: "Could not load published policies",
        description: describeRequestError(error, "Try refreshing."),
        variant: "destructive",
      });
    }
  };

  const fetchPendingPolicies = async (empId: string) => {
    try {
      const response = await api.get(`/policies/pending/${empId}`);
      setPendingPolicies(Array.isArray(response.data) ? response.data : []);
    } catch (error) {
      setPendingPolicies([]);
      toast({
        title: "Could not load your pending policies",
        description: describeRequestError(error, "Try refreshing."),
        variant: "destructive",
      });
    }
  };

  const fetchAcknowledgedPolicies = async (empId: string) => {
    try {
      const response = await api.get(`/policy-acknowledgments/team-member/${empId}`);
      setAcknowledgedPolicies(Array.isArray(response.data) ? response.data : []);
    } catch (error) {
      setAcknowledgedPolicies([]);
      toast({
        title: "Could not load your signed policies",
        description: describeRequestError(error, "Try refreshing."),
        variant: "destructive",
      });
    }
  };

  const fetchComplianceStatus = async (empId: string) => {
    try {
      const response = await api.get(`/policies/compliance/${empId}`);
      setComplianceStatus(response.data || null);
    } catch (error) {
      // The counts fall back to the pending list; say so rather than show them as authoritative.
      setComplianceStatus(null);
      toast({
        title: "Could not load your compliance status",
        description: describeRequestError(error, "Overdue counts may be incomplete."),
        variant: "destructive",
      });
    }
  };

  const fetchCurrentUser = async () => {
    try {
      const response = await api.get("/team-members/me");
      const empId = response.data?._id;

      if (empId) {
        setHasTeamMemberRecord(true);
        await Promise.all([
          fetchPendingPolicies(empId),
          fetchAcknowledgedPolicies(empId),
          fetchComplianceStatus(empId),
        ]);
      } else {
        setHasTeamMemberRecord(false);
        setPendingPolicies([]);
        setAcknowledgedPolicies([]);
        setComplianceStatus(null);
        await fetchPublishedPolicies();
      }
    } catch {
      setHasTeamMemberRecord(false);
      setPendingPolicies([]);
      setAcknowledgedPolicies([]);
      setComplianceStatus(null);
      await fetchPublishedPolicies();
    }
  };

  useEffect(() => {
    const loadPolicies = async () => {
      setLoading(true);
      await fetchCurrentUser();
      setLoading(false);
    };

    void loadPolicies();
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    await fetchCurrentUser();
    setRefreshing(false);
    toast({ title: "Policies refreshed" });
  };

  const handleManagePolicies = () => {
    if (!canManagePolicies) {
      toast({
        title: "Access denied",
        description: "You do not have permission to manage policies.",
        variant: "destructive",
      });
      return;
    }

    router.push("/dashboard/policies/management");
  };

  const mandatoryImmediate = useMemo(
    () =>
      filterBySearch(
        pendingPolicies.filter((policy) => policy.acknowledgmentType === "mandatory_immediate"),
        (policy) =>
          `${formatPolicyTitle(policy.title)} ${formatPolicyCategory(policy.category)} ${policy.version || ""}`
      ),
    [pendingPolicies, search]
  );

  const mandatoryGrace = useMemo(
    () =>
      filterBySearch(
        pendingPolicies.filter((policy) => policy.acknowledgmentType === "mandatory_grace"),
        (policy) =>
          `${formatPolicyTitle(policy.title)} ${formatPolicyCategory(policy.category)} ${policy.version || ""}`
      ),
    [pendingPolicies, search]
  );

  const optionalPolicies = useMemo(
    () =>
      filterBySearch(
        pendingPolicies.filter((policy) => policy.acknowledgmentType === "optional"),
        (policy) =>
          `${formatPolicyTitle(policy.title)} ${formatPolicyCategory(policy.category)} ${policy.version || ""}`
      ),
    [pendingPolicies, search]
  );

  const filteredAcknowledged = useMemo(
    () =>
      filterBySearch(acknowledgedPolicies, (policy) => {
        return `${formatPolicyTitle(policy.policyName)} ${policy.policyVersion || ""} ${policy.verificationMethod || ""}`;
      }).sort((a, b) => {
        const left = new Date(b.acknowledgedAt || 0).getTime();
        const right = new Date(a.acknowledgedAt || 0).getTime();
        return left - right;
      }),
    [acknowledgedPolicies, search]
  );

  const filteredPublishedPolicies = useMemo(
    () =>
      filterBySearch(
        publishedPolicies,
        (policy) =>
          `${formatPolicyTitle(policy.title)} ${formatPolicyCategory(policy.category)} ${policy.version || ""}`
      ),
    [publishedPolicies, search]
  );

  const overduePolicies = useMemo(
    () =>
      filterBySearch(
        complianceStatus?.policies?.overdue || [],
        (policy) =>
          `${formatPolicyTitle(policy.title)} ${formatPolicyCategory(policy.category)} ${policy.version || ""}`
      ),
    [complianceStatus, search]
  );

  const missingOverduePolicies = overduePolicies.filter(
    (policy) => !pendingPolicies.some((pendingPolicy) => pendingPolicy._id === policy._id)
  );
  const overdueCount =
    complianceStatus?.counts?.overdue ?? pendingPolicies.filter((policy) => policy.isOverdue).length;
  const pendingCount = pendingPolicies.length;
  const acknowledgedCount = acknowledgedPolicies.length;
  const optionalCount = pendingPolicies.filter(
    (policy) => policy.acknowledgmentType === "optional"
  ).length;

  if (loading) {
    return (
      <PageShell>
        <div className="text-muted-foreground">Loading policies...</div>
      </PageShell>
    );
  }

  return (
    <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="My Policies"
            description="Review required policies, track your signed history, and refresh your compliance status."
            icon={ShieldCheck}
            actions={
              <>
                <Button variant="outline" onClick={handleRefresh} disabled={refreshing}>
                  <RefreshCw className={`mr-2 h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
                  Refresh
                </Button>
                <Button
                  variant="outline"
                  onClick={handleManagePolicies}
                  disabled={permissionsLoading || !canManagePolicies}
                >
                  <Settings className="mr-2 h-4 w-4" />
                  Manage Policies
                </Button>
              </>
            }
          />

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <Card>
              <CardContent className="p-5">
                <p className="text-sm text-muted-foreground">Pending</p>
                <p className="mt-2 text-3xl font-semibold">{pendingCount}</p>
                <p className="mt-1 text-xs text-muted-foreground">Policies still waiting for action</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-5">
                <p className="text-sm text-muted-foreground">Overdue</p>
                <p className="mt-2 text-3xl font-semibold text-error">{overdueCount}</p>
                <p className="mt-1 text-xs text-muted-foreground">Items already past their grace period</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-5">
                <p className="text-sm text-muted-foreground">Optional</p>
                <p className="mt-2 text-3xl font-semibold">{optionalCount}</p>
                <p className="mt-1 text-xs text-muted-foreground">Policies available to review anytime</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-5">
                <p className="text-sm text-muted-foreground">Acknowledged</p>
                <p className="mt-2 text-3xl font-semibold text-success">{acknowledgedCount}</p>
                <p className="mt-1 text-xs text-muted-foreground">Recorded acknowledgments on file</p>
              </CardContent>
            </Card>
          </div>

          {(hasTeamMemberRecord === true || publishedPolicies.length > 0) && (
            <div className="relative">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search policies by title, category, version, or status..."
                aria-label="Search policies"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="pl-9"
              />
            </div>
          )}

          {hasTeamMemberRecord === false && (
            <>
              <Card className="border-info bg-info-subtle">
                <CardContent className="py-4">
                  <p className="text-sm text-info">
                    Your account is not linked to a team member record. You can still review published
                    policies here, but acknowledgments and compliance tracking require a team member profile.
                  </p>
                </CardContent>
              </Card>

              {filteredPublishedPolicies.length === 0 ? (
                <EmptyState
                  icon={FileText}
                  title="No published policies found"
                  description="Try a different search or check back after new policies are published."
                />
              ) : (
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <FileText className="h-5 w-5" />
                      Published Policies
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {filteredPublishedPolicies.map((policy) => (
                      <div
                        key={policy._id}
                        className="flex flex-col gap-4 rounded-lg border p-4 md:flex-row md:items-center md:justify-between"
                      >
                        <div className="flex items-center gap-3">
                          <FileText className="h-8 w-8 shrink-0 text-info" />
                          <div>
                            <p className="font-semibold">{formatPolicyTitle(policy.title)}</p>
                            <p className="text-sm text-muted-foreground">
                              {formatPolicyCategory(policy.category)} · {formatPolicyVersion(policy.version)}
                            </p>
                          </div>
                        </div>
                        <Button
                          variant="outline"
                          onClick={() => router.push(`/dashboard/policies/acknowledge/${policy._id}`)}
                        >
                          View
                        </Button>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              )}
            </>
          )}

          {hasTeamMemberRecord === true && pendingCount === 0 && (
            <Card>
              <CardContent className="py-10 text-center text-muted-foreground">
                <CheckCircle className="mx-auto mb-3 h-10 w-10 text-success" />
                <p className="font-medium">You&apos;re all caught up!</p>
                <p className="mt-1 text-sm">No pending policies to acknowledge.</p>
                <div className="mt-4 flex justify-center gap-2">
                  <Badge variant="outline" className="px-3 py-1">
                    <ShieldCheck className="mr-1 h-3.5 w-3.5" />
                    Compliance up to date
                  </Badge>
                  <Badge variant="outline" className="px-3 py-1">
                    {acknowledgedCount} signed total
                  </Badge>
                </div>
              </CardContent>
            </Card>
          )}

          {hasTeamMemberRecord === true && mandatoryImmediate.length > 0 && (
            <Card className="border-2 border-error">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-error">
                  <AlertCircle className="h-5 w-5" />
                  Critical - Immediate Action Required
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm text-error">
                  You must acknowledge these policies to continue using the system.
                </p>
                {mandatoryImmediate.map((policy) => (
                  <div
                    key={policy._id}
                    className="flex flex-col gap-4 rounded-lg border border-error bg-error-subtle p-4 md:flex-row md:items-center md:justify-between"
                  >
                    <div className="flex items-center gap-3">
                      <FileText className="h-8 w-8 shrink-0 text-error" />
                      <div>
                        <p className="font-semibold">{formatPolicyTitle(policy.title)}</p>
                        <p className="text-sm text-muted-foreground">
                          {formatPolicyCategory(policy.category)} · {formatPolicyVersion(policy.version)}
                        </p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          <Badge variant="destructive">Blocks Access</Badge>
                          {policy.requiresReacknowledgment ? (
                            <Badge
                              variant="outline"
                              className="border-warning text-warning"
                            >
                              Updated - Re-acknowledgment Required
                            </Badge>
                          ) : null}
                        </div>
                      </div>
                    </div>
                    <Button
                      variant="destructive"
                      onClick={() => router.push(`/dashboard/policies/acknowledge/${policy._id}`)}
                    >
                      View & Sign Now
                    </Button>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {hasTeamMemberRecord === true && overduePolicies.length > 0 && (
            <Card className="border-2 border-error">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-error">
                  <AlertCircle className="h-5 w-5" />
                  Overdue Policies
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm text-error">
                  These policies are currently marked overdue by compliance checks and need attention.
                </p>
                {missingOverduePolicies.length > 0 ? (
                  <div className="rounded-lg border border-error bg-error-subtle p-3 text-xs text-error">
                    {missingOverduePolicies.length} overdue item{missingOverduePolicies.length > 1 ? "s are" : " is"} only
                    appearing in compliance status. They are still shown below so you can open them directly.
                  </div>
                ) : null}
                {overduePolicies.map((policy) => (
                  <div
                    key={policy._id}
                    className="flex flex-col gap-4 rounded-lg border border-error bg-error-subtle p-4 md:flex-row md:items-center md:justify-between"
                  >
                    <div className="flex items-center gap-3">
                      <FileText className="h-8 w-8 shrink-0 text-error" />
                      <div>
                        <p className="font-semibold">{formatPolicyTitle(policy.title)}</p>
                        <p className="text-sm text-muted-foreground">
                          {formatPolicyCategory(policy.category)} · {formatPolicyVersion(policy.version)}
                        </p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          <Badge variant="destructive">Overdue</Badge>
                          {policy.requiresReacknowledgment ? (
                            <Badge
                              variant="outline"
                              className="border-warning text-warning"
                            >
                              Re-acknowledgment Required
                            </Badge>
                          ) : null}
                        </div>
                      </div>
                    </div>
                    <Button
                      variant="destructive"
                      onClick={() => router.push(`/dashboard/policies/acknowledge/${policy._id}`)}
                    >
                      View & Sign
                    </Button>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {hasTeamMemberRecord === true && mandatoryGrace.length > 0 && (
            <Card className="border-warning">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Clock className="h-5 w-5 text-warning" />
                  Important - Action Required
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {mandatoryGrace.map((policy) => {
                  const isOverdue = policy.isOverdue;
                  const days = policy.daysRemaining ?? 0;

                  return (
                    <div
                      key={policy._id}
                      className={`flex flex-col gap-4 rounded-lg border p-4 md:flex-row md:items-center md:justify-between ${
                        isOverdue
                          ? "border-error bg-error-subtle"
                          : "border-warning bg-warning-subtle"
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <FileText
                          className={`h-8 w-8 shrink-0 ${isOverdue ? "text-error" : "text-warning"}`}
                        />
                        <div>
                          <p className="font-semibold">{formatPolicyTitle(policy.title)}</p>
                          <p className="text-sm text-muted-foreground">
                            {formatPolicyCategory(policy.category)} · {formatPolicyVersion(policy.version)}
                          </p>
                          {isOverdue ? (
                            <Badge variant="destructive" className="mt-1">
                              Overdue
                            </Badge>
                          ) : (
                            <Badge variant="default" className="mt-1">
                              {days} day{days !== 1 ? "s" : ""} remaining
                            </Badge>
                          )}
                        </div>
                      </div>
                      <Button
                        variant={isOverdue ? "destructive" : "default"}
                        onClick={() => router.push(`/dashboard/policies/acknowledge/${policy._id}`)}
                      >
                        View & Sign
                      </Button>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          )}

          {hasTeamMemberRecord === true && optionalPolicies.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileText className="h-5 w-5 text-info" />
                  Optional Policies
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {optionalPolicies.map((policy) => (
                  <div
                    key={policy._id}
                    className="flex flex-col gap-4 rounded-lg border p-4 md:flex-row md:items-center md:justify-between"
                  >
                    <div className="flex items-center gap-3">
                      <FileText className="h-8 w-8 shrink-0 text-info" />
                      <div>
                        <p className="font-semibold">{formatPolicyTitle(policy.title)}</p>
                        <p className="text-sm text-muted-foreground">
                          {formatPolicyCategory(policy.category)} · {formatPolicyVersion(policy.version)}
                        </p>
                        <Badge variant="outline" className="mt-1">
                          Optional
                        </Badge>
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      onClick={() => router.push(`/dashboard/policies/acknowledge/${policy._id}`)}
                    >
                      View
                    </Button>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {hasTeamMemberRecord === true && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <CheckCircle className="h-5 w-5 text-success" />
                  Acknowledged Policies
                </CardTitle>
              </CardHeader>
              <CardContent>
                {acknowledgedCount === 0 ? (
                  <p className="text-sm text-muted-foreground">No policies acknowledged yet.</p>
                ) : filteredAcknowledged.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No acknowledged policies match your search.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {filteredAcknowledged.map((ack) => (
                      <div
                        key={ack._id}
                        className="flex flex-col gap-4 rounded-lg border p-4 md:flex-row md:items-center md:justify-between"
                      >
                        <div className="flex items-center gap-3">
                          <FileText className="h-8 w-8 shrink-0 text-muted-foreground" />
                          <div>
                            <p className="font-semibold">{formatPolicyTitle(ack.policyName)}</p>
                            <p className="text-sm text-muted-foreground">
                              {formatPolicyVersion(ack.policyVersion)} · Acknowledged{" "}
                              {formatDateLabel(ack.acknowledgedAt)}
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Badge
                            variant="outline"
                            className="border-success text-success"
                          >
                            <CheckCircle className="mr-1 h-3 w-3" />
                            {getVerificationLabel(ack.verificationMethod)}
                          </Badge>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
    </PageShell>
  );
}
