import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Salary from '../models/Salary';
import TeamMember from '../models/TeamMember';
import { notify } from '../utils/realtime';
import { logger } from '../utils/logger';
import { createMoneyPdf, keyValueRows, pdfDate } from '../services/finance/pdf';

export const getCurrentSalary = async (req: Request, res: Response) => {
  try {
    const { teamMemberId } = req.params;
    const salary = await Salary.findOne({ teamMember: teamMemberId, status: 'active' })
      .populate('teamMember', 'firstName lastName teamMemberId')
      .populate('updatedBy', 'name');
    
    if (!salary) {
      return res.status(404).json({ message: 'No active salary found' });
    }
    
    res.json(salary);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching salary' });
  }
};

export const getSalaryHistory = async (req: Request, res: Response) => {
  try {
    const { teamMemberId } = req.params;
    const history = await Salary.find({ teamMember: teamMemberId })
      .populate('updatedBy', 'name')
      .sort({ effectiveFrom: -1 });
    
    res.json(history);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching salary history' });
  }
};

/**
 * Money figures arrive as JSON and used to be added with `+` as-is, so "50000" became
 * string concatenation and a gross of 500000. Every amount is parsed strictly here.
 */
const toAmount = (value: unknown): number | null => {
  if (value === undefined || value === null || value === '') return 0;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

const buildSalaryFigures = (body: any) => {
  const basic = toAmount(body.basicSalary);
  if (basic === null || body.basicSalary === undefined || body.basicSalary === '') {
    return { error: 'basicSalary is required and must be a non-negative number' } as const;
  }
  const allowanceKeys = ['hra', 'transport', 'medical', 'other'] as const;
  const deductionKeys = ['tax', 'providentFund', 'insurance', 'other'] as const;
  const allowances: Record<string, number> = {};
  const deductions: Record<string, number> = {};
  for (const key of allowanceKeys) {
    const v = toAmount(body.allowances?.[key]);
    if (v === null) return { error: `allowances.${key} must be a non-negative number` } as const;
    allowances[key] = v;
  }
  for (const key of deductionKeys) {
    const v = toAmount(body.deductions?.[key]);
    if (v === null) return { error: `deductions.${key} must be a non-negative number` } as const;
    deductions[key] = v;
  }
  const effectiveFrom = new Date(body.effectiveFrom);
  if (Number.isNaN(effectiveFrom.getTime())) return { error: 'effectiveFrom must be a valid date' } as const;

  const grossSalary = basic + Object.values(allowances).reduce((a, b) => a + b, 0);
  const netSalary = grossSalary - Object.values(deductions).reduce((a, b) => a + b, 0);
  return { basicSalary: basic, allowances, deductions, grossSalary, netSalary, effectiveFrom } as const;
};

const MIN_REASON_LENGTH = 10;

/**
 * Replace a team member's active salary structure.
 *
 * Closing the old record and opening the new one happen in one transaction, and
 * a partial unique index allows a single active record per member, so two
 * concurrent revisions cannot leave two active structures.
 */
const replaceActiveSalary = async (req: Request, res: Response, teamMemberId: string, event: 'salary:created' | 'salary:updated', okStatus: number, failureMessage: string) => {
  const session = await mongoose.startSession();
  try {
    if (!mongoose.Types.ObjectId.isValid(String(teamMemberId))) {
      return res.status(400).json({ message: 'Invalid team member id' });
    }
    const emp = await TeamMember.findById(teamMemberId).select('hireDate userId');
    if (!emp) return res.status(404).json({ message: 'Team Member not found' });

    const figures = buildSalaryFigures(req.body);
    if ('error' in figures) return res.status(400).json({ message: figures.error });
    if (figures.netSalary < 0) {
      return res.status(400).json({ message: 'Deductions cannot exceed gross salary' });
    }
    if (emp.hireDate && figures.effectiveFrom < new Date(new Date(emp.hireDate).toDateString())) {
      return res.status(400).json({ message: 'effectiveFrom cannot be before the joining date' });
    }
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < MIN_REASON_LENGTH) {
      return res.status(400).json({ message: `A reason of at least ${MIN_REASON_LENGTH} characters is required for a salary change` });
    }

    const salary = new Salary({
      teamMember: teamMemberId,
      basicSalary: figures.basicSalary,
      allowances: figures.allowances,
      deductions: figures.deductions,
      grossSalary: figures.grossSalary,
      netSalary: figures.netSalary,
      effectiveFrom: figures.effectiveFrom,
      updatedBy: (req as any).user._id,
      reason,
    });
    await salary.validate();

    await session.withTransaction(async () => {
      await Salary.updateMany(
        { teamMember: teamMemberId, status: 'active' },
        { status: 'inactive', effectiveTo: figures.effectiveFrom },
        { session }
      );
      await salary.save({ session });
      // TeamMember.salary is the monthly gross; salaryType says so.
      await TeamMember.updateOne({ _id: teamMemberId }, { salary: figures.grossSalary, salaryType: 'monthly' }, { session });
    });

    await salary.populate('teamMember', 'firstName lastName teamMemberId');
    await salary.populate('updatedBy', 'name');

    notify(event, { _id: String(salary._id), teamMember: String(teamMemberId) }, {
      users: [emp.userId],
      permissions: ['view_salaries'],
    });
    return res.status(okStatus).json(salary);
  } catch (error: any) {
    if (error?.code === 11000) {
      return res.status(409).json({ message: 'Another salary change for this team member was saved at the same time — refresh and try again' });
    }
    logger.error(failureMessage, { error: error?.message });
    return res.status(400).json({ message: failureMessage, error: error?.name === 'ValidationError' ? error.message : undefined });
  } finally {
    await session.endSession();
  }
};

export const createSalary = async (req: Request, res: Response) =>
  replaceActiveSalary(req, res, req.body?.teamMember, 'salary:created', 201, 'Error creating salary');

export const updateSalary = async (req: Request, res: Response) =>
  replaceActiveSalary(req, res, req.params.teamMemberId, 'salary:updated', 200, 'Error updating salary');
export const getAllSalaries = async (req: Request, res: Response) => {
  try {
    const { status = 'active' } = req.query;
    const filter = { status: status === 'inactive' ? 'inactive' : 'active' };

    // Opt-in pagination: `?page=` or `?limit=` → `{ data, pagination }` envelope.
    const paginated = req.query.page !== undefined || req.query.limit !== undefined;

    if (paginated) {
      const { getPaginationOptions, createPaginatedResponse } = await import('../utils/pagination');
      const opts = getPaginationOptions(req);
      const [data, total] = await Promise.all([
        Salary.find(filter)
          .populate('teamMember', 'firstName lastName teamMemberId department')
          .populate('updatedBy', 'name')
          .sort({ effectiveFrom: -1 })
          .skip(opts.skip)
          .limit(opts.limit),
        Salary.countDocuments(filter),
      ]);
      return res.json(createPaginatedResponse(data, total, opts));
    }

    const salaries = await Salary.find(filter)
      .populate('teamMember', 'firstName lastName teamMemberId department')
      .populate('updatedBy', 'name')
      .sort({ effectiveFrom: -1 });

    res.json(salaries);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching salaries' });
  }
};

export const getSalaryAuditTrail = async (req: Request, res: Response) => {
  try {
    const { teamMemberId } = req.params;
    const auditTrail = await Salary.find({ teamMember: teamMemberId })
      .populate('teamMember', 'firstName lastName teamMemberId')
      .populate('updatedBy', 'name email')
      .sort({ createdAt: -1 })
      .select('basicSalary grossSalary netSalary effectiveFrom effectiveTo status reason updatedBy createdAt');
    
    res.json(auditTrail);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching audit trail' });
  }
};

/** A salary structure (not a payslip) as a PDF. */
export const downloadSalarySlip = async (req: Request, res: Response) => {
  try {
    const { salaryId } = req.params;
    const salary = await Salary.findById(salaryId)
      .populate('teamMember', 'firstName lastName teamMemberId department position')
      .populate('updatedBy', 'name');

    if (!salary) {
      return res.status(404).json({ message: 'Salary record not found' });
    }

    const emp = salary.teamMember as any;
    const pdf = createMoneyPdf({ info: { Title: 'Salary structure' } });
    const { doc, money } = pdf;
    const paise = (rupees: number) => Math.round((rupees || 0) * 100);
    const effective = pdfDate(salary.effectiveFrom);
    const safeId = String(emp?.teamMemberId || 'member').replace(/[^A-Za-z0-9_-]/g, '');

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="salary-structure-${safeId}-${new Date(salary.effectiveFrom).toISOString().split('T')[0]}.pdf"`);
    res.setHeader('Cache-Control', 'no-store');
    doc.pipe(res);

    const left = doc.page.margins.left;
    const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;

    doc.font(pdf.bold).fontSize(16).text('Salary structure', { align: 'center' });
    doc.font(pdf.regular).fontSize(9).fillColor('#555555').text(`Generated on ${pdfDate(new Date())}`, { align: 'center' });
    doc.fillColor('#000000').moveDown(1.5);

    keyValueRows(pdf, [
      ['Name', `${emp?.firstName ?? ''} ${emp?.lastName ?? ''}`.trim()],
      ['Team member ID', emp?.teamMemberId ?? ''],
      ['Field', emp?.department ?? ''],
      ['Position', emp?.position ?? ''],
      ['Effective from', effective],
      ['Status', salary.status === 'active' ? 'Current' : 'Superseded'],
    ], left, width);
    doc.moveDown(1);

    const section = (title: string, rows: Array<[string, number]>) => {
      doc.font(pdf.bold).fontSize(11).text(title, left);
      doc.moveDown(0.3);
      keyValueRows(pdf, rows.map(([label, rupees]) => [label, money(paise(rupees))]), left, width);
      doc.moveDown(0.6);
    };
    section('Monthly earnings', [
      ['Basic', salary.basicSalary],
      ['House rent allowance', salary.allowances.hra],
      ['Transport allowance', salary.allowances.transport],
      ['Medical allowance', salary.allowances.medical],
      ['Other allowances', salary.allowances.other],
      ['Gross (monthly)', salary.grossSalary],
    ]);
    section('Planned monthly deductions', [
      ['Income tax (estimate)', salary.deductions.tax],
      ['Provident fund (estimate)', salary.deductions.providentFund],
      ['Insurance', salary.deductions.insurance],
      ['Other deductions', salary.deductions.other],
    ]);
    doc.font(pdf.bold).fontSize(12).text(`Estimated net (monthly): ${money(paise(salary.netSalary))}`, left);
    doc.moveDown(2);
    doc.font(pdf.regular).fontSize(8).fillColor('#777777').text(
      'This is a salary structure, not a payslip. Monthly pay, statutory deductions and tax are computed in payroll.',
      left, undefined, { align: 'center', width },
    );
    doc.end();
  } catch (error: any) {
    logger.error('Error generating salary structure PDF', { error: error?.message });
    if (!res.headersSent) res.status(500).json({ message: 'Error generating salary slip' });
  }
};
