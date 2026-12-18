"use client";

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { FileCheck, RefreshCw } from 'lucide-react';
import api from '@/lib/api';
import { describeRequestError } from '@/lib/api/requestError';
import { formatDateTime } from '@/lib/format';

type AcknowledgmentRow = {
  _id: string;
  teamMemberId?: { firstName?: string; lastName?: string; teamMemberId?: string } | null;
  policyName: string;
  policyVersion: string;
  acknowledgedAt: string;
  verificationMethod?: string;
  ipAddress?: string;
};

/**
 * Read-only record of policy acknowledgments. Team members sign for
 * themselves from My Policies; nobody can sign on someone else's behalf, so
 * there is deliberately no "new acknowledgment" form here.
 */
export default function PolicyAcknowledgment({ teamMemberId }: { teamMemberId?: string }) {
  const [acknowledgments, setAcknowledgments] = useState<AcknowledgmentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchAcknowledgments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await api.get('/policy-acknowledgments', {
        params: teamMemberId ? { teamMemberId, limit: 200 } : { limit: 200 },
      });
      setAcknowledgments(Array.isArray(response.data) ? response.data : []);
    } catch (err) {
      setError(describeRequestError(err, 'Acknowledgments could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, [teamMemberId]);

  useEffect(() => {
    void fetchAcknowledgments();
  }, [fetchAcknowledgments]);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2">
          <FileCheck className="h-5 w-5" />
          Policy acknowledgments
        </CardTitle>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void fetchAcknowledgments()} disabled={loading} aria-label="Refresh">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link href="/dashboard/policies/management">Manage policies</Link>
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Team members acknowledge policies themselves from My Policies. Signatures can be reviewed or revoked from Policy Management.
        </p>
        {error ? (
          <p className="text-sm text-error">{error}</p>
        ) : (
          <div className="rounded-md border border-border overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Team member</TableHead>
                  <TableHead>Policy</TableHead>
                  <TableHead>Version</TableHead>
                  <TableHead>Acknowledged</TableHead>
                  <TableHead>Method</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground py-6">Loading...</TableCell></TableRow>
                ) : acknowledgments.length === 0 ? (
                  <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground py-6">No acknowledgments yet</TableCell></TableRow>
                ) : acknowledgments.map((ack) => (
                  <TableRow key={ack._id}>
                    <TableCell>
                      {ack.teamMemberId ? `${ack.teamMemberId.firstName ?? ''} ${ack.teamMemberId.lastName ?? ''}`.trim() : 'Unknown'}
                      {ack.teamMemberId?.teamMemberId && (
                        <span className="ml-1 text-xs text-muted-foreground">({ack.teamMemberId.teamMemberId})</span>
                      )}
                    </TableCell>
                    <TableCell>{ack.policyName}</TableCell>
                    <TableCell>{ack.policyVersion}</TableCell>
                    <TableCell>{formatDateTime(ack.acknowledgedAt)}</TableCell>
                    <TableCell>
                      <Badge variant="outline">{ack.verificationMethod === 'otp' ? 'Email code' : 'Signature'}</Badge>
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
