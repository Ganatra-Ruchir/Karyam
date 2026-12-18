"use client";

import React, { useState, useEffect, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Download, FileText, Loader2 } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import selfServiceAPI, { type PayslipSummary } from '@/lib/api/selfServiceAPI';
import { downloadAuthed } from '@/lib/downloadAuth';
import { formatINR } from '@/lib/format';
import { getErrorMessage } from '@/lib/errorHandler';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const inr = (paise: number | undefined) => formatINR(paise ?? 0, { fromPaise: true, decimals: 2 });

const MyPayslips: React.FC = () => {
  const [payslips, setPayslips] = useState<PayslipSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState<string | null>(null);

  const fetchPayslips = useCallback(async () => {
    try {
      setLoading(true);
      setPayslips(await selfServiceAPI.getPayslips());
    } catch (error) {
      toast({ title: 'Could not load payslips', description: getErrorMessage(error, 'Reload the page to try again'), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchPayslips(); }, [fetchPayslips]);

  const download = async (slip: PayslipSummary) => {
    setDownloading(slip._id);
    try {
      await downloadAuthed(
        `${process.env.NEXT_PUBLIC_API_URL}/api/self-service/payslips/${slip._id}`,
        `payslip-${slip.year}-${String(slip.month).padStart(2, '0')}.pdf`,
      );
    } catch (error) {
      toast({ title: 'Download failed', description: getErrorMessage(error, 'Could not download the payslip'), variant: 'destructive' });
    } finally {
      setDownloading(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FileText className="h-5 w-5" />
          My Payslips
        </CardTitle>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : payslips.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground">
            <FileText className="h-10 w-10 mx-auto mb-2 opacity-50" />
            <p>No payslips yet</p>
            <p className="text-xs mt-1">Payslips appear here once payroll is approved and released.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {payslips.map((slip) => (
              <div key={slip._id} className="flex items-center justify-between gap-4 p-4 border border-border rounded-lg hover:bg-muted/50 transition-colors">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-medium">{MONTHS[slip.month - 1]} {slip.year}</p>
                    {slip.runType === 'adjustment' && <Badge variant="outline">Adjustment</Badge>}
                    {slip.releaseStatus === 'sent' && <Badge variant="secondary">Sent</Badge>}
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">
                    Gross {inr(slip.grossPaise)} · Deductions {inr(slip.totalDeductionsPaise)}
                    {slip.attendance?.calendarDays ? ` · ${slip.attendance.payableDays} of ${slip.attendance.calendarDays} days` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <div className="text-right">
                    <p className="text-xs text-muted-foreground">Net pay</p>
                    <p className="font-semibold">{inr(slip.netPaise)}</p>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => download(slip)} disabled={downloading === slip._id}>
                    {downloading === slip._id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                    <span className="sr-only">Download payslip PDF</span>
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default MyPayslips;
