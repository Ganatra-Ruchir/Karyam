"use client";

import { formatINR } from '@/lib/format';
import type { SettlementAmounts, SettlementBreakdown as Breakdown } from '@/lib/api/settlementAPI';

const inr = (paise?: number) => formatINR(paise ?? 0, { fromPaise: true, decimals: 2 });

/** The components of a settlement with how each was arrived at. */
export default function SettlementBreakdown({ amounts, breakdown, warnings }: {
  amounts: SettlementAmounts;
  breakdown?: Breakdown;
  warnings?: string[];
}) {
  const b = breakdown ?? {};
  const rows: Array<{ label: string; detail?: string; paise: number; sign: 1 | -1 }> = [
    {
      label: 'Outstanding salary',
      detail: b.salaryPaidByPayroll
        ? 'Paid through payroll for the last month'
        : b.daysInLastMonth ? `${b.daysWorkedInLastMonth ?? 0} of ${b.daysInLastMonth} days at ${inr(b.monthlyGrossPaise)} a month` : undefined,
      paise: amounts.outstandingSalaryPaise, sign: 1,
    },
    {
      label: 'Leave encashment',
      detail: b.leave?.length
        ? b.leave.map((l) => `${l.leaveType}: ${l.days} day(s)`).join(', ') + (b.dayDivisor ? ` at basic ÷ ${b.dayDivisor}` : '')
        : 'No encashable leave left',
      paise: amounts.leaveEncashmentPaise, sign: 1,
    },
    {
      label: 'Gratuity',
      detail: b.gratuityYears
        ? `15/26 × basic × ${b.gratuityYears} year(s)`
        : `${b.serviceYears ?? 0} year(s) ${b.serviceMonths ?? 0} month(s) of service — not eligible`,
      paise: amounts.gratuityPaise, sign: 1,
    },
    { label: 'Bonus', paise: amounts.bonusPaise, sign: 1 },
    { label: 'Other payments', paise: amounts.otherPaymentsPaise, sign: 1 },
    {
      label: 'Notice period recovery',
      detail: b.noticeShortfallDays
        ? `${b.noticeShortfallDays} day(s) short of ${b.noticeRequiredDays}${b.noticeRecoveryWaived ? ' (waived)' : ''}`
        : 'Notice served in full',
      paise: amounts.noticeRecoveryPaise, sign: -1,
    },
    { label: 'Other deductions', paise: amounts.deductionsPaise, sign: -1 },
  ];

  return (
    <div className="space-y-3">
      <table className="w-full text-sm">
        <tbody>
          {rows.map((row) => (
            <tr key={row.label} className="border-b border-border last:border-0">
              <td className="py-2 pr-3 align-top">
                <p className="font-medium">{row.label}</p>
                {row.detail && <p className="text-xs text-muted-foreground">{row.detail}</p>}
              </td>
              <td className={`py-2 text-right align-top tabular-nums ${row.sign < 0 && row.paise > 0 ? 'text-destructive' : ''}`}>
                {row.sign < 0 && row.paise > 0 ? '− ' : ''}{inr(row.paise)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td className="pt-3 font-semibold">{amounts.totalPaise < 0 ? 'Net recoverable from the team member' : 'Net payable'}</td>
            <td className="pt-3 text-right font-semibold tabular-nums">{inr(Math.abs(amounts.totalPaise))}</td>
          </tr>
        </tfoot>
      </table>
      {!!warnings?.length && (
        <ul className="text-xs text-muted-foreground list-disc pl-5 space-y-1">
          {warnings.map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}
    </div>
  );
}
