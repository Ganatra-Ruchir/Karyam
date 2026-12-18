"use client";

import { useCallback, useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { MonitorSmartphone, Smartphone, Laptop, XCircle, Shield, AlertCircle } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/use-toast";
import { ErrorState } from "@/components/ui/error-state";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useAuth } from "@/contexts/AuthContext";
import api from "@/lib/api/client";
import { formatDateTime, formatRelative } from "@/lib/format";

interface Session {
  _id: string;
  deviceInfo?: string;
  ipAddress?: string;
  userAgent?: string;
  createdAt: string;
  lastActivity: string;
  expiresAt: string;
}

export function MyActiveSessions() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const { toast } = useToast();
  const confirm = useConfirm();
  const { user } = useAuth();
  const userId = user?._id;

  const fetchSessions = useCallback(async () => {
    if (!userId) return;
    try {
      setIsLoading(true);
      setLoadError(null);
      const { data } = await api.get(`/auth/users/${userId}/sessions`);
      setSessions(data?.sessions || []);
    } catch (error) {
      setLoadError(error);
    } finally {
      setIsLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    fetchSessions();
  }, [fetchSessions]);

  // The dialog stays open while the request runs and shows a failure inline.
  const handleRevokeSession = async (sessionId: string) => {
    const revoked = await confirm({
      title: "Sign out this device?",
      description: "This will sign you out from this device. You'll need to sign in again to access your account.",
      confirmLabel: "Sign out",
      destructive: true,
      onConfirm: () => api.delete(`/auth/sessions/${sessionId}`),
    });
    if (!revoked) return;
    setSessions(prev => prev.filter(s => s._id !== sessionId));
    toast({
      title: "Success",
      description: "Session revoked successfully",
    });
  };

  const getDeviceIcon = (userAgent?: string) => {
    if (!userAgent) return <MonitorSmartphone className="h-5 w-5" />;
    
    const ua = userAgent.toLowerCase();
    if (ua.includes('mobile') || ua.includes('android') || ua.includes('iphone')) {
      return <Smartphone className="h-5 w-5" />;
    }
    return <Laptop className="h-5 w-5" />;
  };

  const getDeviceName = (userAgent?: string) => {
    if (!userAgent) return "Unknown Device";
    
    const ua = userAgent.toLowerCase();
    
    if (ua.includes('windows')) return 'Windows PC';
    if (ua.includes('mac')) return 'Mac';
    if (ua.includes('linux')) return 'Linux';
    if (ua.includes('iphone')) return 'iPhone';
    if (ua.includes('ipad')) return 'iPad';
    if (ua.includes('android')) return 'Android Device';
    
    return "Unknown Device";
  };

  const getBrowserName = (userAgent?: string) => {
    if (!userAgent) return "Unknown Browser";
    
    const ua = userAgent.toLowerCase();
    
    if (ua.includes('edg')) return 'Edge';
    if (ua.includes('chrome')) return 'Chrome';
    if (ua.includes('firefox')) return 'Firefox';
    if (ua.includes('safari')) return 'Safari';
    if (ua.includes('opera')) return 'Opera';
    
    return "Unknown Browser";
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center">
          <Shield className="mr-2 h-5 w-5" />
          Active Sessions
        </CardTitle>
        <CardDescription>
          Manage your active login sessions. You can have a maximum of 2 active sessions.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {sessions.length >= 2 && (
          <Alert className="mb-4 border-warning bg-warning-subtle">
            <AlertCircle className="h-4 w-4 text-warning" />
            <AlertDescription className="ml-2 text-warning">
              You have reached the maximum number of active sessions (2). Logging in from a new device will automatically log out your oldest session.
            </AlertDescription>
          </Alert>
        )}

        {isLoading ? (
          <Spinner center size="lg" label="Loading sessions" className="py-8" />
        ) : loadError ? (
          <ErrorState compact error={loadError} fallback="Failed to load active sessions" onRetry={fetchSessions} />
        ) : sessions.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground">
            No active sessions found
          </div>
        ) : (
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Device & Browser</TableHead>
                  <TableHead>IP Address</TableHead>
                  <TableHead>Signed In</TableHead>
                  <TableHead>Last Activity</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sessions.map((session) => (
                  <TableRow key={session._id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        {getDeviceIcon(session.userAgent)}
                        <div>
                          <div className="font-medium">{getDeviceName(session.userAgent)}</div>
                          <div className="text-sm text-muted-foreground">
                            {getBrowserName(session.userAgent)}
                          </div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{session.ipAddress || "Unknown"}</Badge>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {formatDateTime(session.createdAt)}
                    </TableCell>
                    <TableCell>
                      <Badge variant="secondary">{formatRelative(session.lastActivity)}</Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="sm" onClick={() => handleRevokeSession(session._id)}>
                        <XCircle className="h-4 w-4 mr-1" />
                        Sign Out
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
