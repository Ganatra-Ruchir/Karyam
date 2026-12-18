"use client";

import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Shield, Lock, Eye, FileText, Clock, CheckCircle, AlertCircle } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import api from '@/lib/api';
import { describeRequestError } from '@/lib/api/requestError';
import { formatDateTime } from '@/lib/format';

export default function PolicySecuritySettings() {
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [stats, setStats] = useState<any>(null);
  const [policies, setPolicies] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const { toast } = useToast();

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    setLoading(true);
    try {
      const [logsRes, analyticsRes, policiesRes] = await Promise.all([
        api.get('/policy-acknowledgments', { params: { limit: 50 } }),
        api.get('/policy-analytics/overall'),
        api.get('/policies', { params: { status: 'published' } })
      ]);
      setAuditLogs(logsRes.data);
      setStats(analyticsRes.data);
      setPolicies(policiesRes.data);
    } catch (error) {
      toast({ title: describeRequestError(error, 'Security data could not be loaded.'), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  const getVerificationBadge = (method: string, otpVerified: boolean) => {
    if (method === 'otp' && otpVerified) {
      return <Badge variant="default" className="text-xs"><CheckCircle className="h-3 w-3 mr-1" />OTP Verified</Badge>;
    }
    return <Badge variant="secondary" className="text-xs"><Lock className="h-3 w-3 mr-1" />Signature</Badge>;
  };

  return (
    <div className="space-y-6">
      {/* Security Overview */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-success-subtle rounded-lg">
                <Shield className="h-5 w-5 text-success" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats?.summary?.totalAcknowledged ?? '—'}</p>
                <p className="text-sm text-muted-foreground">Total Acknowledgments</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-info-subtle rounded-lg">
                <Lock className="h-5 w-5 text-info" />
              </div>
              <div>
                <p className="text-2xl font-bold">
                  {auditLogs.filter((l) => l.verificationMethod === 'otp').length}
                </p>
                <p className="text-sm text-muted-foreground">OTP Verified</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-primary/10 rounded-lg">
                <FileText className="h-5 w-5 text-primary" />
              </div>
              <div>
                <p className="text-2xl font-bold">
                  {auditLogs.filter((l) => l.verificationMethod === 'signature').length}
                </p>
                <p className="text-sm text-muted-foreground">Signature Only</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-error-subtle rounded-lg">
                <AlertCircle className="h-5 w-5 text-error" />
              </div>
              <div>
                <p className="text-2xl font-bold text-error">{stats?.summary?.totalOverdue ?? '—'}</p>
                <p className="text-sm text-muted-foreground">Overdue</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Security Features Status */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Shield className="h-5 w-5" />
            Security Features
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[...Array(8)].map((_, i) => (
                <div key={i} className="h-16 bg-muted animate-pulse rounded-lg" />
              ))}
            </div>
          ) : (() => {
            const hasOtpAck = auditLogs.some((l) => l.verificationMethod === 'otp' && l.otpVerified);
            const hasSignatureAck = auditLogs.some((l) => l.signature?.trim());
            const hasIpLogging = auditLogs.some((l) => l.ipAddress);
            const hasDeviceInfo = auditLogs.some((l) => l.deviceInfo);
            const hasInvalidated = auditLogs.some((l) => !l.isValid);
            const hasAnyPolicy = policies.length > 0;
            const hasGracePolicies = policies.some((p) => p.acknowledgmentType === 'mandatory_grace');
            const hasBlockingPolicies = policies.some((p) => p.acknowledgmentType === 'mandatory_immediate');

            const features = [
              {
                label: 'OTP Email Verification',
                desc: hasOtpAck
                  ? `${auditLogs.filter((l) => l.verificationMethod === 'otp').length} acknowledgment(s) verified via OTP`
                  : 'No OTP acknowledgments recorded yet',
                active: hasOtpAck,
                icon: <Lock className="h-4 w-4" />
              },
              {
                label: 'Signature Capture',
                desc: hasSignatureAck
                  ? `${auditLogs.filter((l) => l.signature?.trim()).length} signed acknowledgment(s) on record`
                  : 'No signed acknowledgments recorded yet',
                active: hasSignatureAck,
                icon: <FileText className="h-4 w-4" />
              },
              {
                label: 'IP Address Logging',
                desc: hasIpLogging
                  ? 'IP address recorded on acknowledgments'
                  : 'No IP data captured yet — recorded on next acknowledgment',
                active: hasIpLogging,
                icon: <Eye className="h-4 w-4" />
              },
              {
                label: 'Device Fingerprinting',
                desc: hasDeviceInfo
                  ? 'Device info captured on acknowledgments'
                  : 'No device data captured yet — recorded on next acknowledgment',
                active: hasDeviceInfo,
                icon: <Shield className="h-4 w-4" />
              },
              {
                label: 'Acknowledgment Invalidation',
                desc: hasInvalidated
                  ? `${auditLogs.filter((l) => !l.isValid).length} acknowledgment(s) invalidated by version updates`
                  : 'No invalidations yet — triggers when a new version requires re-acknowledgment',
                active: hasInvalidated,
                icon: <CheckCircle className="h-4 w-4" />
              },
              {
                label: 'Scroll-to-Bottom Gate',
                desc: hasAnyPolicy
                  ? 'Enforced on all policy acknowledgment pages'
                  : 'Will activate when policies are published',
                active: hasAnyPolicy,
                icon: <Eye className="h-4 w-4" />
              },
              {
                label: 'Grace Period Enforcement',
                desc: hasGracePolicies
                  ? `${policies.filter((p) => p.acknowledgmentType === 'mandatory_grace').length} published policy(s) with grace period deadlines`
                  : 'No mandatory-grace policies published yet',
                active: hasGracePolicies,
                icon: <Clock className="h-4 w-4" />
              },
              {
                label: 'Access Blocking',
                desc: hasBlockingPolicies
                  ? `${policies.filter((p) => p.acknowledgmentType === 'mandatory_immediate').length} published policy(s) blocking access until acknowledged`
                  : 'No mandatory-immediate policies published yet',
                active: hasBlockingPolicies,
                icon: <AlertCircle className="h-4 w-4" />
              },
            ];

            return (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {features.map((feature) => (
                  <div key={feature.label} className="flex items-start gap-3 p-3 border rounded-lg">
                    <div className={`p-2 rounded-lg shrink-0 ${feature.active ? 'bg-success-subtle' : 'bg-muted'}`}>
                      <span className={feature.active ? 'text-success' : 'text-muted-foreground'}>{feature.icon}</span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-medium text-sm">{feature.label}</p>
                        <Badge variant={feature.active ? 'default' : 'secondary'} className="text-xs">
                          {feature.active ? 'Active' : 'Inactive'}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">{feature.desc}</p>
                    </div>
                  </div>
                ))}
              </div>
            );
          })()}
        </CardContent>
      </Card>

      {/* Acknowledgment Audit Trail */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="flex items-center gap-2">
            <Eye className="h-5 w-5" />
            Acknowledgment Audit Trail
          </CardTitle>
          <Button variant="outline" size="sm" onClick={fetchData}>Refresh</Button>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-sm text-muted-foreground py-4">Loading audit trail...</p>
          ) : auditLogs.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4 text-center">No acknowledgments recorded yet.</p>
          ) : (
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Policy</TableHead>
                    <TableHead>Version</TableHead>
                    <TableHead>Signature</TableHead>
                    <TableHead>Verification</TableHead>
                    <TableHead>Valid</TableHead>
                    <TableHead>Acknowledged At</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {auditLogs.map((log: any) => (
                    <TableRow key={log._id}>
                      <TableCell className="font-medium max-w-[200px] truncate">{log.policyName}</TableCell>
                      <TableCell>{log.policyVersion}</TableCell>
                      <TableCell className="max-w-[150px] truncate text-sm text-muted-foreground">{log.signature}</TableCell>
                      <TableCell>{getVerificationBadge(log.verificationMethod, log.otpVerified)}</TableCell>
                      <TableCell>
                        {log.isValid ? (
                          <Badge variant="default" className="text-xs">Valid</Badge>
                        ) : (
                          <Badge variant="destructive" className="text-xs">Invalidated</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {formatDateTime(log.acknowledgedAt)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
