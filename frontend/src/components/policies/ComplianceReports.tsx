"use client";

import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { FileText, Download, BarChart3 } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import api from '@/lib/api';
import { describeRequestError } from '@/lib/api/requestError';
import { downloadBlob } from '@/lib/csvExport';
import { todayInputValue } from '@/lib/format';
import { usePermissions } from '@/contexts/PermissionContext';

/** A failed blob request carries its JSON error as a Blob; read the message out of it. */
async function blobErrorMessage(error: unknown, fallback: string): Promise<string> {
  const data = (error as { response?: { data?: unknown } })?.response?.data;
  if (data instanceof Blob) {
    try {
      const parsed = JSON.parse(await data.text());
      if (parsed?.message) return parsed.message;
    } catch {
      // not JSON: fall through to the generic message
    }
  }
  return describeRequestError(error, fallback);
}

export default function ComplianceReports() {
  const [reportType, setReportType] = useState('compliance');
  const [format, setFormat] = useState('json');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [loading, setLoading] = useState(false);
  const [stats, setStats] = useState<any>(null);
  const { toast } = useToast();
  const { hasPermission } = usePermissions();
  const canSeeAccessLogs = hasPermission('view_audit_trail');

  useEffect(() => {
    fetchStats();
  }, []);

  const fetchStats = async () => {
    try {
      const response = await api.get('/policy-analytics/overall');
      setStats(response.data);
    } catch (error) {
      toast({ title: describeRequestError(error, 'Report statistics could not be loaded.'), variant: 'destructive' });
    }
  };

  const generateReport = async () => {
    if (!startDate || !endDate) {
      toast({ title: 'Please select date range', variant: 'destructive' });
      return;
    }
    if (endDate < startDate) {
      toast({ title: 'The end date must be on or after the start date', variant: 'destructive' });
      return;
    }

    setLoading(true);
    try {
      const params = new URLSearchParams({
        startDate,
        endDate,
        format
      });

      let endpoint = '';
      switch (reportType) {
        case 'compliance':
          endpoint = '/compliance-reports/compliance';
          break;
        case 'audit':
          endpoint = '/compliance-reports/audit';
          break;
        case 'acknowledgments':
          endpoint = '/compliance-reports/acknowledgments';
          break;
      }

      if (format === 'json') {
        const response = await api.get(`${endpoint}?${params}`);
        
        // Download as JSON file
        downloadBlob(new Blob([JSON.stringify(response.data, null, 2)], { type: 'application/json' }), `${reportType}_report_${todayInputValue()}.json`);
      } else {
        // For PDF and CSV, download directly
        const response = await api.get(`${endpoint}?${params}`, {
          responseType: 'blob'
        });

        downloadBlob(response.data as Blob, `${reportType}_report_${todayInputValue()}.${format}`);
      }

      toast({ title: 'Report generated successfully' });
    } catch (error) {
      toast({ title: await blobErrorMessage(error, 'The report could not be generated.'), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-6 space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BarChart3 className="h-5 w-5" />
            Compliance & Audit Reports
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="report-type">Report Type</Label>
              <Select value={reportType} onValueChange={setReportType}>
                <SelectTrigger id="report-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="compliance">Compliance Report</SelectItem>
                  {canSeeAccessLogs && <SelectItem value="audit">Audit Trail Report</SelectItem>}
                  <SelectItem value="acknowledgments">Acknowledgment Report</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground mt-1">
                {reportType === 'compliance' && 'Policy compliance rates and statistics'}
                {reportType === 'audit' && 'Complete audit trail of all policy access'}
                {reportType === 'acknowledgments' && 'All policy acknowledgments with signatures'}
              </p>
            </div>

            <div>
              <Label htmlFor="report-format">Export Format</Label>
              <Select value={format} onValueChange={setFormat}>
                <SelectTrigger id="report-format">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="json">JSON - Data format</SelectItem>
                  <SelectItem value="csv">CSV - Excel compatible</SelectItem>
                  <SelectItem value="pdf">PDF - Printable report</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="report-start">Start Date</Label>
              <Input
                id="report-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>

            <div>
              <Label htmlFor="report-end">End Date</Label>
              <Input
                id="report-end"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>
          </div>

          <Button
            onClick={generateReport}
            disabled={loading}
            className="w-full"
          >
            <Download className="h-4 w-4 mr-2" />
            {loading ? 'Generating...' : 'Generate & Download Report'}
          </Button>

          <div className="bg-info-subtle border border-info rounded-lg p-4 space-y-2">
            <h4 className="font-semibold text-sm flex items-center gap-2">
              <FileText className="h-4 w-4" />
              Report Information
            </h4>
            <ul className="text-xs space-y-1 text-muted-foreground">
              <li>• <strong>Compliance Report:</strong> Shows acknowledgment rates, pending policies, and overdue items</li>
              <li>• <strong>Audit Trail:</strong> Complete log of who viewed, downloaded, or acknowledged policies</li>
              <li>• <strong>Acknowledgment Report:</strong> Detailed list of all acknowledgments with signatures and metadata</li>
              <li>• All reports include timestamps, user information, and can be filtered by date range</li>
              <li>• PDF reports are formatted for printing and archival purposes</li>
              <li>• CSV reports can be opened in Excel for further analysis</li>
            </ul>
          </div>
        </CardContent>
      </Card>

      {/* Quick Stats */}
      <Card>
        <CardHeader>
          <CardTitle>Report Statistics</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="text-center">
              <div className="text-2xl font-bold">{stats?.summary?.totalPolicies ?? '—'}</div>
              <p className="text-sm text-muted-foreground">Total Policies</p>
            </div>
            <div className="text-center">
              <div className="text-2xl font-bold text-success">{stats?.summary?.totalAcknowledged ?? '—'}</div>
              <p className="text-sm text-muted-foreground">Acknowledgments</p>
            </div>
            <div className="text-center">
              <div className="text-2xl font-bold text-warning">{stats?.summary?.totalPending ?? '—'}</div>
              <p className="text-sm text-muted-foreground">Pending</p>
            </div>
            <div className="text-center">
              <div className="text-2xl font-bold">{stats?.totalTeamMembers ?? '—'}</div>
              <p className="text-sm text-muted-foreground">Team Members</p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
