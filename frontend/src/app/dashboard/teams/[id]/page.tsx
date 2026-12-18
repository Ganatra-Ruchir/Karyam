"use client";

import React, { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft, Calendar, Download, Edit, IndianRupee, Link2, Mail, MapPin, Phone, User,
} from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import SkeletonLoader from '@/components/shared/SkeletonLoader';
import EmptyState from '@/components/shared/EmptyState';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { AuthedAvatarImage } from '@/components/ui/authed-image';
import { StatusBadge } from '@/components/ui/status-badge';
import { SubmitButton } from '@/components/ui/submit-button';
import { toast } from '@/components/ui/use-toast';
import { useHasAllPermissions, useHasPermission } from '@/components/PermissionGuard';
import { useAuth } from '@/contexts/AuthContext';
import MemberLifecyclePanel from '@/components/hr/lifecycle/MemberLifecyclePanel';
import MemberDocuments from '@/components/team-members/MemberDocuments';
import LinkLoginDialog from '@/components/team-members/LinkLoginDialog';
import teamMemberAPI, { type OrgOption } from '@/lib/api/teamMembersAPI';
import attendanceAPI from '@/lib/api/attendanceAPI';
import leaveAPI, { type LeaveBalance } from '@/lib/api/leaveAPI';
import salaryAPI from '@/lib/api/salaryAPI';
import { describeRequestError } from '@/lib/api/requestError';
import { formatDate, formatINR, formatTime, toDateInputValue } from '@/lib/format';

interface PopulatedManager {
  _id: string;
  firstName?: string;
  lastName?: string;
}

/**
 * The member as the API returns it to this viewer: salary is present only for
 * view_salaries holders; date of birth, address and emergency contact only for
 * the member themself or HR. Every section below renders only what arrived.
 */
interface TeamMemberDetail {
  _id: string;
  teamMemberId?: string;
  userId?: string | null;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  avatarUrl?: string;
  department?: string;
  departmentId?: string | null;
  locationId?: string | null;
  manager?: PopulatedManager | string | null;
  position?: string;
  salary?: number;
  hireDate?: string;
  status: 'active' | 'inactive' | 'terminated';
  dateOfBirth?: string;
  address?: { street?: string; city?: string; state?: string; zipCode?: string; country?: string };
  emergencyContact?: { name?: string; relationship?: string; phone?: string };
  skills?: Array<{ name?: string; proficiency?: string } | string>;
}

interface AttendanceRow {
  _id: string;
  date: string;
  checkIn?: string;
  checkOut?: string;
  status: string;
  totalHours?: number;
}

interface LeaveRow {
  _id: string;
  leaveType: string;
  startDate: string;
  endDate: string;
  totalDays?: number;
  status: string;
}

const EMPTY_STATS = { totalDays: 0, presentDays: 0, lateDays: 0, halfDays: 0, totalHours: 0, averageHours: 0 };

const rowsOf = <T,>(body: unknown): T[] => {
  if (Array.isArray(body)) return body as T[];
  const data = (body as { data?: unknown })?.data;
  return Array.isArray(data) ? (data as T[]) : [];
};

const hasAny = (o?: Record<string, unknown>) => !!o && Object.values(o).some((v) => typeof v === 'string' && v.trim());

const tenure = (hireDate?: string): string => {
  if (!hireDate) return '—';
  const months = Math.max(
    0,
    Math.floor((Date.now() - new Date(hireDate).getTime()) / (1000 * 60 * 60 * 24 * 30.44)),
  );
  const years = Math.floor(months / 12);
  const rest = months % 12;
  if (years === 0) return `${rest} month${rest === 1 ? '' : 's'}`;
  return `${years} year${years === 1 ? '' : 's'}${rest ? `, ${rest} month${rest === 1 ? '' : 's'}` : ''}`;
};

export default function TeamMemberDetailPage() {
  const router = useRouter();
  const params = useParams();
  const teamMemberId = params?.id as string;
  const { user } = useAuth();

  const canEdit = useHasPermission('update_team_member');
  const canViewSalaries = useHasPermission('view_salaries');
  const canLinkLogin = useHasAllPermissions(['update_user', 'update_team_member']);

  const [teamMember, setTeamMember] = useState<TeamMemberDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [attendanceStats, setAttendanceStats] = useState(EMPTY_STATS);
  const [leaveBalance, setLeaveBalance] = useState<LeaveBalance['balances']>([]);
  const [recentAttendance, setRecentAttendance] = useState<AttendanceRow[]>([]);
  const [recentLeaves, setRecentLeaves] = useState<LeaveRow[]>([]);
  const [locationName, setLocationName] = useState<string | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [downloadingSlip, setDownloadingSlip] = useState(false);

  const fetchTeamMemberDetails = useCallback(async () => {
    try {
      setLoading(true);
      setTeamMember(await teamMemberAPI.getById(teamMemberId));
    } catch (error) {
      setTeamMember(null);
      toast({
        title: 'Could not load the team member',
        description: describeRequestError(error, 'Failed to fetch team member details'),
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, [teamMemberId]);

  // Secondary panels fail on their own: a missing permission for attendance or
  // absences must not take the profile down with it.
  const fetchPanels = useCallback(async () => {
    const now = new Date();
    const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const [stats, balance, attendance, leaves] = await Promise.allSettled([
      attendanceAPI.getStats({
        teamMemberId,
        month: String(now.getMonth() + 1),
        year: String(now.getFullYear()),
      }),
      leaveAPI.getBalance(teamMemberId),
      attendanceAPI.getAll({
        teamMember: teamMemberId,
        startDate: toDateInputValue(weekAgo),
        endDate: toDateInputValue(now),
      }),
      leaveAPI.getAll({ teamMember: teamMemberId }),
    ]);
    if (stats.status === 'fulfilled' && stats.value) setAttendanceStats({ ...EMPTY_STATS, ...stats.value });
    if (balance.status === 'fulfilled') setLeaveBalance(balance.value?.balances ?? []);
    if (attendance.status === 'fulfilled') setRecentAttendance(rowsOf<AttendanceRow>(attendance.value));
    if (leaves.status === 'fulfilled') setRecentLeaves(rowsOf<LeaveRow>(leaves.value).slice(0, 5));
  }, [teamMemberId]);

  useEffect(() => {
    if (!teamMemberId) return;
    fetchTeamMemberDetails();
    fetchPanels();
  }, [teamMemberId, fetchTeamMemberDetails, fetchPanels]);

  useEffect(() => {
    if (!teamMember?.locationId) {
      setLocationName(null);
      return;
    }
    teamMemberAPI
      .listLocationOptions()
      .then((rows: OrgOption[]) => setLocationName(rows.find((l) => l._id === teamMember.locationId)?.name ?? null))
      .catch(() => setLocationName(null));
  }, [teamMember?.locationId]);

  const downloadLatestSlip = async () => {
    setDownloadingSlip(true);
    try {
      const history = rowsOf<{ _id: string }>(await salaryAPI.getHistory(teamMemberId));
      if (history.length === 0) {
        toast({ title: 'No salary record', description: 'No salary slip is available for this team member.' });
        return;
      }
      await salaryAPI.downloadSlip(history[0]._id);
    } catch (error) {
      toast({
        title: 'Could not download the salary slip',
        description: describeRequestError(error, 'Failed to download salary slip'),
        variant: 'destructive',
      });
    } finally {
      setDownloadingSlip(false);
    }
  };

  const backLink = (
    <Link href="/dashboard/teams">
      <Button variant="ghost" size="sm" className="-ml-2">
        <ArrowLeft className="mr-1 h-4 w-4" />
        Back to Team
      </Button>
    </Link>
  );

  if (!teamMemberId) {
    return <div>Invalid Team Member ID</div>;
  }

  if (loading && !teamMember) {
    return (
      <PageShell>
        <div className="space-y-6">
          <PageHeader title="Loading..." description="Fetching team member details" icon={User} breadcrumb={backLink} />
          <SkeletonLoader type="card" count={3} />
        </div>
      </PageShell>
    );
  }

  if (!teamMember) {
    return (
      <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="Team Member Not Found"
            description="The requested team member could not be found"
            icon={User}
            breadcrumb={backLink}
          />
          <EmptyState
            icon={User}
            title="Team member not found"
            description="This record may have been removed or the link is incorrect."
            action={{ label: 'Back to Team', onClick: () => router.push('/dashboard/teams') }}
          />
        </div>
      </PageShell>
    );
  }

  const fullName = `${teamMember.firstName} ${teamMember.lastName}`.trim();
  const isOwnRecord = !!user?._id && !!teamMember.userId && String(teamMember.userId) === String(user._id);
  const manager = teamMember.manager && typeof teamMember.manager === 'object' ? teamMember.manager : null;
  const showSalary = canViewSalaries && typeof teamMember.salary === 'number';
  const address = teamMember.address;
  const showAddress = hasAny(address);
  const showEmergency = hasAny(teamMember.emergencyContact);
  const skills = (teamMember.skills ?? [])
    .map((s) => (typeof s === 'string' ? s : s?.name))
    .filter((s): s is string => !!s);

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title={fullName}
          description={[teamMember.position, teamMember.department].filter(Boolean).join(' - ')}
          icon={User}
          breadcrumb={backLink}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {canLinkLogin && !teamMember.userId && (
                <Button variant="outline" onClick={() => setLinkOpen(true)}>
                  <Link2 className="mr-2 h-4 w-4" />
                  Link login
                </Button>
              )}
              {canEdit && (
                <Link href={`/dashboard/teams/${teamMember._id}/edit`}>
                  <Button>
                    <Edit className="mr-2 h-4 w-4" />
                    Edit Team Member
                  </Button>
                </Link>
              )}
              {canViewSalaries && (
                <SubmitButton
                  type="button"
                  variant="outline"
                  onClick={downloadLatestSlip}
                  pending={downloadingSlip}
                  pendingText="Preparing…"
                >
                  <Download className="mr-2 h-4 w-4" />
                  Download Salary Slip
                </SubmitButton>
              )}
            </div>
          }
        />

        <div className={`grid grid-cols-1 gap-4 ${showSalary ? 'md:grid-cols-3' : 'md:grid-cols-2'}`}>
          <Card>
            <CardContent className="p-6">
              <div className="flex items-center gap-4">
                <Avatar className="h-16 w-16">
                  <AuthedAvatarImage src={teamMember.avatarUrl} alt={fullName} />
                  <AvatarFallback className="bg-primary/10">
                    <User className="h-8 w-8 text-primary" />
                  </AvatarFallback>
                </Avatar>
                <div className="space-y-1">
                  <h3 className="font-medium text-foreground">{teamMember.teamMemberId ?? '—'}</h3>
                  <p className="text-sm text-muted-foreground">Team Member ID</p>
                  <StatusBadge status={teamMember.status} />
                  {!teamMember.userId && (
                    <p className="text-xs text-muted-foreground">No login linked</p>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>

          {showSalary && (
            <Card>
              <CardContent className="p-6">
                <div className="flex items-center gap-4">
                  <div className="flex h-16 w-16 items-center justify-center rounded-full bg-success-subtle">
                    <IndianRupee className="h-8 w-8 text-success" />
                  </div>
                  <div>
                    <h3 className="font-medium text-foreground">{formatINR(teamMember.salary)}</h3>
                    <p className="text-sm text-muted-foreground">Annual Salary</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardContent className="p-6">
              <div className="flex items-center gap-4">
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-info-subtle">
                  <Calendar className="h-8 w-8 text-info" />
                </div>
                <div>
                  <h3 className="font-medium text-foreground">{formatDate(teamMember.hireDate)}</h3>
                  <p className="text-sm text-muted-foreground">Joining Date</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <Tabs defaultValue="overview" className="space-y-6">
          <TabsList className="flex-wrap">
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="attendance">Attendance</TabsTrigger>
            <TabsTrigger value="leaves">Absences</TabsTrigger>
            <TabsTrigger value="documents">Documents</TabsTrigger>
            <TabsTrigger value="lifecycle">Lifecycle</TabsTrigger>
          </TabsList>

          <TabsContent value="overview">
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle>Contact Information</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex items-center gap-3">
                    <Mail className="h-4 w-4 text-muted-foreground" />
                    <span className="break-all">{teamMember.email}</span>
                  </div>
                  {teamMember.phone && (
                    <div className="flex items-center gap-3">
                      <Phone className="h-4 w-4 text-muted-foreground" />
                      <span>{teamMember.phone}</span>
                    </div>
                  )}
                  {showAddress && address && (
                    <div className="flex items-start gap-3">
                      <MapPin className="mt-1 h-4 w-4 text-muted-foreground" />
                      <div>
                        {address.street && <p>{address.street}</p>}
                        <p>{[address.city, address.state, address.zipCode].filter(Boolean).join(', ')}</p>
                        {address.country && <p>{address.country}</p>}
                      </div>
                    </div>
                  )}
                  {teamMember.dateOfBirth && (
                    <div className="flex items-center gap-3">
                      <Calendar className="h-4 w-4 text-muted-foreground" />
                      <span>Born {formatDate(teamMember.dateOfBirth)}</span>
                    </div>
                  )}
                </CardContent>
              </Card>

              {showEmergency && (
                <Card>
                  <CardHeader>
                    <CardTitle>Emergency Contact</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div>
                      <p className="font-medium text-foreground">{teamMember.emergencyContact?.name}</p>
                      <p className="text-sm text-muted-foreground">{teamMember.emergencyContact?.relationship}</p>
                    </div>
                    {teamMember.emergencyContact?.phone && (
                      <div className="flex items-center gap-3">
                        <Phone className="h-4 w-4 text-muted-foreground" />
                        <span>{teamMember.emergencyContact.phone}</span>
                      </div>
                    )}
                  </CardContent>
                </Card>
              )}

              <Card>
                <CardHeader>
                  <CardTitle>Service Details</CardTitle>
                </CardHeader>
                <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <p className="text-sm text-muted-foreground">Department</p>
                    <p className="font-medium text-foreground">{teamMember.department || '—'}</p>
                  </div>
                  <div>
                    <p className="text-sm text-muted-foreground">Position</p>
                    <p className="font-medium text-foreground">{teamMember.position || '—'}</p>
                  </div>
                  <div>
                    <p className="text-sm text-muted-foreground">Location</p>
                    <p className="font-medium text-foreground">{locationName ?? '—'}</p>
                  </div>
                  <div>
                    <p className="text-sm text-muted-foreground">Reports to</p>
                    <p className="font-medium text-foreground">
                      {manager ? `${manager.firstName ?? ''} ${manager.lastName ?? ''}`.trim() : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-sm text-muted-foreground">Tenure</p>
                    <p className="font-medium text-foreground">{tenure(teamMember.hireDate)}</p>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Skills</CardTitle>
                </CardHeader>
                <CardContent>
                  {skills.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {skills.map((skill) => (
                        <Badge key={skill} variant="secondary">
                          {skill}
                        </Badge>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">No skills recorded.</p>
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="attendance">
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                {[
                  { label: 'Present Days', value: attendanceStats.presentDays, tone: 'text-success' },
                  { label: 'Late Days', value: attendanceStats.lateDays, tone: 'text-warning' },
                  { label: 'Total Hours', value: (attendanceStats.totalHours || 0).toFixed(1), tone: 'text-info' },
                  { label: 'Avg Hours/Day', value: (attendanceStats.averageHours || 0).toFixed(1), tone: 'text-primary' },
                ].map((stat) => (
                  <Card key={stat.label}>
                    <CardContent className="p-4 text-center">
                      <p className={`text-2xl font-bold ${stat.tone}`}>{stat.value}</p>
                      <p className="text-sm text-muted-foreground">{stat.label}</p>
                    </CardContent>
                  </Card>
                ))}
              </div>

              <Card>
                <CardHeader>
                  <CardTitle>Recent Attendance (Last 7 Days)</CardTitle>
                </CardHeader>
                <CardContent>
                  {recentAttendance.length > 0 ? (
                    <ul className="space-y-3">
                      {recentAttendance.map((record) => (
                        <li key={record._id} className="flex items-center justify-between rounded-lg border border-border p-3">
                          <div>
                            <p className="font-medium text-foreground">{formatDate(record.date)}</p>
                            <p className="text-sm text-muted-foreground">
                              {record.checkIn ? formatTime(record.checkIn) : '—'} –{' '}
                              {record.checkOut ? formatTime(record.checkOut) : 'Not checked out'}
                            </p>
                          </div>
                          <div className="text-right">
                            <StatusBadge status={record.status} />
                            <p className="mt-1 text-sm text-muted-foreground">{(record.totalHours || 0).toFixed(1)}h</p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="py-4 text-center text-muted-foreground">No attendance records found</p>
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="leaves">
            <div className="space-y-6">
              <Card>
                <CardHeader>
                  <CardTitle>Absence Balance (Current Year)</CardTitle>
                </CardHeader>
                <CardContent>
                  {leaveBalance.length > 0 ? (
                    <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
                      {leaveBalance.map((balance) => (
                        <div key={balance.leaveType} className="rounded-lg border border-border p-3">
                          <h4 className="font-medium capitalize text-foreground">{balance.leaveType.replace(/_/g, ' ')}</h4>
                          <p className="text-sm text-muted-foreground">
                            {balance.used} / {balance.total} days used · {balance.available} left
                          </p>
                          <div className="mt-2 h-2 w-full rounded-full bg-muted">
                            <div
                              className="h-2 rounded-full bg-primary"
                              style={{ width: `${balance.total > 0 ? Math.min(100, (balance.used / balance.total) * 100) : 0}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="py-4 text-center text-muted-foreground">No absence balances recorded</p>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Recent Absence Requests</CardTitle>
                </CardHeader>
                <CardContent>
                  {recentLeaves.length > 0 ? (
                    <ul className="space-y-3">
                      {recentLeaves.map((leave) => (
                        <li key={leave._id} className="flex items-center justify-between rounded-lg border border-border p-3">
                          <div>
                            <p className="font-medium capitalize text-foreground">{leave.leaveType.replace(/_/g, ' ')} Leave</p>
                            <p className="text-sm text-muted-foreground">
                              {formatDate(leave.startDate)} – {formatDate(leave.endDate)}
                            </p>
                            {typeof leave.totalDays === 'number' && (
                              <p className="text-sm text-muted-foreground">{leave.totalDays} days</p>
                            )}
                          </div>
                          <StatusBadge status={leave.status} />
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="py-4 text-center text-muted-foreground">No absence requests found</p>
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="documents">
            <MemberDocuments teamMemberId={teamMember._id} mode="staff" isOwnRecord={isOwnRecord} />
          </TabsContent>

          <TabsContent value="lifecycle">
            <MemberLifecyclePanel teamMemberId={teamMember._id} onChanged={fetchTeamMemberDetails} />
          </TabsContent>
        </Tabs>
      </div>

      <LinkLoginDialog
        open={linkOpen}
        onOpenChange={setLinkOpen}
        teamMemberId={teamMember._id}
        memberName={fullName}
        memberEmail={teamMember.email}
        onLinked={fetchTeamMemberDetails}
      />
    </PageShell>
  );
}
