import type { Response } from 'express';
import AdminSettings from '../../models/AdminSettings';
import type { IPayslip } from '../../models/payroll/Payslip';
import { createMoneyPdf, keyValueRows } from '../finance/pdf';
import { monthName } from '../finance/money';

const companyName = async (): Promise<string> => {
  const settings = await AdminSettings.findOne().select('general.companyName').lean<any>();
  const name = settings?.general?.companyName?.trim();
  return name && name !== 'Your Company' ? name : 'Karyam';
};

const fileNameFor = (slip: Pick<IPayslip, 'member' | 'year' | 'month'>): string =>
  `payslip-${(slip.member?.teamMemberId || 'member').replace(/[^A-Za-z0-9_-]/g, '')}-${slip.year}-${String(slip.month).padStart(2, '0')}.pdf`;

/** Render one payslip as a PDF straight into the response. */
export async function streamPayslipPdf(res: Response, slip: IPayslip): Promise<void> {
  const company = await companyName();
  const pdf = createMoneyPdf({ info: { Title: `Payslip ${monthName(slip.month)} ${slip.year}` } });
  const { doc, money } = pdf;

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${fileNameFor(slip)}"`);
  res.setHeader('Cache-Control', 'no-store');
  doc.pipe(res);

  const left = doc.page.margins.left;
  const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;

  doc.font(pdf.bold).fontSize(16).text(company, { align: 'center' });
  doc.font(pdf.regular).fontSize(11).text(
    `Payslip for ${monthName(slip.month)} ${slip.year}${slip.runType === 'adjustment' ? ' (adjustment)' : ''}`,
    { align: 'center' },
  );
  doc.moveDown(1);

  const top = doc.y;
  keyValueRows(pdf, [
    ['Name', slip.member?.name ?? ''],
    ['Team member ID', slip.member?.teamMemberId ?? ''],
    ['Field', slip.member?.department ?? ''],
    ['Position', slip.member?.position ?? ''],
  ], left, width / 2 - 8);
  const leftBottom = doc.y;
  doc.y = top;
  const a = slip.attendance;
  keyValueRows(pdf, [
    ['PAN', slip.member?.panMasked ?? ''],
    ['UAN', slip.member?.uanMasked ?? ''],
    ['Bank account', slip.member?.bankAccountMasked ?? ''],
    ['Payable days', a ? `${a.payableDays} of ${a.calendarDays}` : ''],
  ], left + width / 2 + 8, width / 2 - 8);
  doc.y = Math.max(leftBottom, doc.y) + 10;
  doc.x = left;

  const column = (title: string, lines: Array<{ label: string; amountPaise: number }>, x: number, w: number, startY: number) => {
    let y = startY;
    doc.font(pdf.bold).fontSize(10).fillColor('#000000').text(title, x, y, { width: w });
    y = doc.y + 4;
    doc.moveTo(x, y).lineTo(x + w, y).strokeColor('#cccccc').stroke();
    y += 4;
    for (const line of lines) {
      doc.font(pdf.regular).fontSize(9).text(line.label, x, y, { width: w * 0.62 });
      const rowEnd = doc.y;
      doc.text(money(line.amountPaise), x + w * 0.62, y, { width: w * 0.38, align: 'right' });
      y = Math.max(rowEnd, doc.y) + 2;
    }
    return y;
  };

  const tableTop = doc.y;
  const colWidth = width / 2 - 8;
  const earningsEnd = column('Earnings', slip.earnings, left, colWidth, tableTop);
  const deductionsEnd = column('Deductions', slip.deductions, left + width / 2 + 8, colWidth, tableTop);
  let y = Math.max(earningsEnd, deductionsEnd) + 6;
  doc.moveTo(left, y).lineTo(left + width, y).strokeColor('#999999').stroke();
  y += 6;
  doc.font(pdf.bold).fontSize(10);
  doc.text('Gross earnings', left, y, { width: colWidth * 0.62 });
  doc.text(money(slip.grossPaise), left + colWidth * 0.62, y, { width: colWidth * 0.38, align: 'right' });
  doc.text('Total deductions', left + width / 2 + 8, y, { width: colWidth * 0.62 });
  doc.text(money(slip.totalDeductionsPaise), left + width / 2 + 8 + colWidth * 0.62, y, { width: colWidth * 0.38, align: 'right' });
  y = doc.y + 14;

  doc.rect(left, y, width, 30).fillColor('#f2f2f2').fill();
  doc.fillColor('#000000').font(pdf.bold).fontSize(12).text(`Net pay  ${money(slip.netPaise)}`, left + 10, y + 9, { width: width - 20 });
  doc.y = y + 40;
  doc.x = left;

  if (slip.employerContributions?.length) {
    doc.font(pdf.regular).fontSize(8).fillColor('#555555').text(
      `Employer contributions (not part of net pay): ${slip.employerContributions.map((l) => `${l.label} ${money(l.amountPaise)}`).join('; ')}`,
      { width },
    );
    doc.moveDown(0.5);
  }
  const adjusted = (slip.adjustments?.length ?? 0) + (slip.overrides?.length ?? 0) > 0;
  if (adjusted) {
    doc.font(pdf.regular).fontSize(8).fillColor('#555555').text('Includes manual adjustments recorded with a reason in the payroll audit trail.', { width });
  }
  doc.moveDown(2);
  doc.font(pdf.regular).fontSize(8).fillColor('#777777').text('This is a computer-generated payslip and does not require a signature.', { align: 'center', width });
  doc.end();
}
