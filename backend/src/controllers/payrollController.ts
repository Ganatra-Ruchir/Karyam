import { Request, Response } from 'express';
import mongoose from 'mongoose';
import PayrollRun, { IPayrollRun, PayrollRunStatus } from '../models/payroll/PayrollRun';
import Payslip from '../models/payroll/Payslip';
import PayrollSettings from '../models/payroll/PayrollSettings';
import StatutoryCompliance from '../models/StatutoryCompliance';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import { isRoot, refuseSelfDecision } from '../utils/authorization';
import { notify } from '../utils/realtime';
import { toCsv } from '../utils/textSafety';
import { getPaginationOptions, createPaginatedResponse } from '../utils/pagination';
import { logger } from '../utils/logger';
import {
  addMemberToAdjustmentRun, computeAdjustmentRun, computeRegularRun, recalculatePayslip, runTotals, settingsSnapshot,
} from '../services/payroll/payrollService';
import { getPayrollSettings, validateSettingsUpdate } from '../services/payroll/settingsService';
import { OVERRIDABLE_CODES } from '../services/payroll/calculator';
import { streamPayslipPdf } from '../services/payroll/payslipPdf';
import { announceStage } from '../services/finance/approvalNotifications';
import { decryptField, statutoryCryptoReady } from '../services/finance/fieldCrypto';
import { monthName } from '../services/finance/money';

const COMPUTE_STALE_MS = 10 * 60 * 1000;
const PAYROLL_WATCHERS = ['process_payroll', 'approve_payroll'] as const;

const userOf = (req: Request): any => (req as any).user;
const reasonOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const label = (run: Pick<IPayrollRun, 'month' | 'year' | 'type'>) =>
  `${monthName(run.month)} ${run.year}${run.type === 'adjustment' ? ' (adjustment)' : ''}`;

const historyEntry = (from: PayrollRunStatus | undefined, to: PayrollRunStatus, by: unknown, reason?: string) => ({
  from, to, by, at: new Date(), ...(reason ? { reason } : {}),
});

const broadcast = (run: IPayrollRun) =>
  notify('payroll:runUpdated', { _id: String(run._id), status: run.status, revision: run.revision ?? 0 }, {
    permissions: [...PAYROLL_WATCHERS],
  });

const fail = (res: Response, error: any, message: string) => {
  logger.error(message, { error: error?.message });
  return res.status(500).json({ success: false, message });
};

// ─── Settings ───────────────────────────────────────────────────────────────

export const getSettings = async (_req: Request, res: Response) => {
  try {
    res.json({ success: true, data: await getPayrollSettings() });
  } catch (error: any) {
    fail(res, error, 'Error loading payroll settings');
  }
};

export const updateSettings = async (req: Request, res: Response) => {
  try {
    const result = validateSettingsUpdate(req.body);
    if ('error' in result) return res.status(400).json({ success: false, message: result.error });
    await getPayrollSettings();
    await PayrollSettings.updateOne({ key: 'default' }, { $set: { ...result.set, updatedBy: userOf(req)._id } });
    res.json({ success: true, data: await getPayrollSettings() });
  } catch (error: any) {
    fail(res, error, 'Error saving payroll settings');
  }
};

// ─── Runs ───────────────────────────────────────────────────────────────────

export const listRuns = async (req: Request, res: Response) => {
  try {
    const pagination = getPaginationOptions(req);
    const filter: Record<string, unknown> = {};
    const year = Number(req.query.year);
    if (Number.isInteger(year) && year > 2000) filter.year = year;
    if (typeof req.query.status === 'string' && req.query.status) {
      filter.status = { $in: req.query.status.split(',').map((s) => s.trim()).filter(Boolean) };
    }
    const [runs, total] = await Promise.all([
      PayrollRun.find(filter)
        .select('-settingsSnapshot -history')
        .populate('createdBy computedBy approvedBy paidBy', 'name email')
        .sort({ year: -1, month: -1, createdAt: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .lean(),
      PayrollRun.countDocuments(filter),
    ]);
    res.json(createPaginatedResponse(runs, total, pagination));
  } catch (error: any) {
    fail(res, error, 'Error loading payroll runs');
  }
};

export const createRun = async (req: Request, res: Response) => {
  try {
    const user = userOf(req);
    const year = Number(req.body?.year);
    const month = Number(req.body?.month);
    const type = req.body?.type === 'adjustment' ? 'adjustment' : 'regular';
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
      return res.status(400).json({ success: false, message: 'A valid year and month (1–12) are required' });
    }

    const doc: Record<string, unknown> = {
      year, month, type, status: 'draft', createdBy: user._id,
      history: [historyEntry(undefined, 'draft', user._id)],
    };
    if (type === 'regular') {
      doc.regularKey = `${year}-${month}`;
    } else {
      const reason = reasonOf(req.body?.reason);
      if (reason.length < 10) return res.status(400).json({ success: false, message: 'An adjustment run needs a reason of at least 10 characters' });
      const parentId = req.body?.parentRun;
      if (!mongoose.Types.ObjectId.isValid(String(parentId))) {
        return res.status(400).json({ success: false, message: 'parentRun is required for an adjustment run' });
      }
      const parent = await PayrollRun.findById(parentId).select('year month status type').lean();
      if (!parent || parent.year !== year || parent.month !== month) {
        return res.status(400).json({ success: false, message: 'The parent run must be a run for the same month' });
      }
      if (!['approved', 'paid'].includes(parent.status)) {
        return res.status(409).json({
          success: false,
          message: parent.status === 'locked'
            ? 'That month is locked; record the correction as an adjustment line in a later month'
            : 'Only an approved or paid run can be adjusted',
        });
      }
      doc.parentRun = parent._id;
      doc.reason = reason;
    }

    const run = await PayrollRun.create(doc);
    broadcast(run);
    res.status(201).json({ success: true, data: run });
  } catch (error: any) {
    if (error?.code === 11000) {
      return res.status(409).json({ success: false, message: 'A payroll run for that month already exists' });
    }
    fail(res, error, 'Error creating payroll run');
  }
};

export const getRun = async (req: Request, res: Response) => {
  try {
    const run = await PayrollRun.findById(req.params.id)
      .populate('createdBy computedBy approvedBy paidBy lockedBy history.by', 'name email')
      .lean();
    if (!run) return res.status(404).json({ success: false, message: 'Payroll run not found' });
    const payslips = await Payslip.find({ run: run._id })
      .select('-overrides.by -adjustments.by')
      .sort({ 'member.name': 1 })
      .lean();
    res.json({ success: true, data: { run, payslips } });
  } catch (error: any) {
    fail(res, error, 'Error loading payroll run');
  }
};

export const computeRun = async (req: Request, res: Response) => {
  const user = userOf(req);
  let claimed: IPayrollRun | null = null;
  try {
    // Claim the run so two computes cannot interleave; a claim older than
    // COMPUTE_STALE_MS is treated as abandoned.
    claimed = await PayrollRun.findOneAndUpdate(
      {
        _id: req.params.id,
        status: { $in: ['draft', 'computed'] },
        $or: [{ computing: { $ne: true } }, { computingStartedAt: { $lt: new Date(Date.now() - COMPUTE_STALE_MS) } }],
      },
      { $set: { computing: true, computingStartedAt: new Date() }, $inc: { revision: 1 } },
      { new: true },
    );
    if (!claimed) {
      const exists = await PayrollRun.findById(req.params.id).select('status computing').lean();
      if (!exists) return res.status(404).json({ success: false, message: 'Payroll run not found' });
      return res.status(409).json({
        success: false,
        message: exists.computing ? 'This run is already being computed' : `A ${exists.status} run cannot be recomputed`,
      });
    }

    const { warnings } = claimed.type === 'adjustment' ? await computeAdjustmentRun(claimed) : await computeRegularRun(claimed);
    const { totals, memberCount } = await runTotals(claimed._id);
    const snapshot = claimed.type === 'regular' ? await settingsSnapshot() : undefined;

    const run = await PayrollRun.findOneAndUpdate(
      { _id: claimed._id, computing: true },
      {
        $set: {
          status: 'computed', computing: false, totals, memberCount, warnings,
          computedBy: user._id, computedAt: new Date(),
          ...(snapshot ? { settingsSnapshot: snapshot } : {}),
        },
        $unset: { computingStartedAt: 1 },
        $push: { history: historyEntry(claimed.status, 'computed', user._id) },
      },
      { new: true },
    );
    if (!run) return res.status(409).json(TRANSITION_CONFLICT);

    broadcast(run);
    announceStage({
      event: 'payroll:runUpdated',
      payload: { _id: String(run._id), status: run.status, revision: run.revision },
      nextApprovers: { permissions: ['approve_payroll'] },
      approverTitle: 'Payroll awaiting approval',
      approverMessage: `Payroll for ${label(run)} has been computed for ${memberCount} team member(s) and is ready for review.`,
    });
    res.json({ success: true, data: run });
  } catch (error: any) {
    if (claimed) {
      await PayrollRun.updateOne({ _id: claimed._id }, { $set: { computing: false }, $unset: { computingStartedAt: 1 } }).catch(() => undefined);
    }
    fail(res, error, 'Error computing payroll');
  }
};

export const approveRun = async (req: Request, res: Response) => {
  try {
    const user = userOf(req);
    const revision = Number(req.body?.revision);
    if (!Number.isInteger(revision)) {
      return res.status(400).json({ success: false, message: 'The revision you reviewed is required' });
    }
    const current = await PayrollRun.findById(req.params.id).select('computedBy editors status memberCount').lean();
    if (!current) return res.status(404).json({ success: false, message: 'Payroll run not found' });
    if (!isRoot(user)) {
      const me = String(user._id);
      if (String(current.computedBy ?? '') === me || (current.editors ?? []).some((e) => String(e) === me)) {
        return res.status(403).json({ success: false, message: 'Payroll must be approved by someone who did not compute or edit it' });
      }
    }
    const { totals, memberCount } = await runTotals(req.params.id);
    if (!memberCount) return res.status(409).json({ success: false, message: 'A run with no payslips cannot be approved' });

    const now = new Date();
    const run = await transition(PayrollRun, req.params.id, 'computed', {
      $set: { status: 'approved', approvedBy: user._id, approvedAt: now, totals, memberCount },
      $push: { history: historyEntry('computed', 'approved', user._id) },
    }, { where: { revision, computing: { $ne: true } } as any });
    if (!run) {
      return res.status(409).json({
        success: false,
        message: 'The run changed after you opened it, or it is no longer awaiting approval — refresh and review it again',
        code: TRANSITION_CONFLICT.code,
      });
    }

    broadcast(run);
    announceStage({
      event: 'payroll:runUpdated',
      payload: { _id: String(run._id), status: run.status, revision: run.revision },
      nextApprovers: { permissions: ['process_payroll'] },
      approverTitle: 'Payroll approved for payment',
      approverMessage: `Payroll for ${label(run)} was approved and can be paid.`,
    });
    res.json({ success: true, data: run });
  } catch (error: any) {
    fail(res, error, 'Error approving payroll');
  }
};

export const payRun = async (req: Request, res: Response) => {
  try {
    const user = userOf(req);
    const paymentReference = reasonOf(req.body?.paymentReference).slice(0, 200);
    if (!paymentReference) return res.status(400).json({ success: false, message: 'A payment reference (bank batch / UTR) is required' });
    const current = await PayrollRun.findById(req.params.id).select('approvedBy').lean();
    if (!current) return res.status(404).json({ success: false, message: 'Payroll run not found' });
    if (!isRoot(user) && String(current.approvedBy ?? '') === String(user._id)) {
      return res.status(403).json({ success: false, message: 'The approver of a run cannot also record its payment' });
    }
    const run = await transition(PayrollRun, req.params.id, 'approved', {
      $set: { status: 'paid', paidBy: user._id, paidAt: new Date(), paymentReference },
      $push: { history: historyEntry('approved', 'paid', user._id) },
    });
    if (!run) return res.status(409).json(TRANSITION_CONFLICT);
    broadcast(run);
    res.json({ success: true, data: run });
  } catch (error: any) {
    fail(res, error, 'Error recording payroll payment');
  }
};

export const lockRun = async (req: Request, res: Response) => {
  try {
    const user = userOf(req);
    const run = await transition(PayrollRun, req.params.id, 'paid', {
      $set: { status: 'locked', lockedBy: user._id, lockedAt: new Date() },
      $push: { history: historyEntry('paid', 'locked', user._id) },
    });
    if (!run) return res.status(409).json(TRANSITION_CONFLICT);
    broadcast(run);
    res.json({ success: true, data: run });
  } catch (error: any) {
    fail(res, error, 'Error locking payroll');
  }
};

export const cancelRun = async (req: Request, res: Response) => {
  try {
    const user = userOf(req);
    const reason = reasonOf(req.body?.reason);
    if (reason.length < 10) return res.status(400).json({ success: false, message: 'A reason of at least 10 characters is required' });
    const before = await PayrollRun.findById(req.params.id).select('status').lean();
    if (!before) return res.status(404).json({ success: false, message: 'Payroll run not found' });
    const run = await transition(PayrollRun, req.params.id, ['draft', 'computed'], {
      $set: { status: 'cancelled', computing: false },
      $unset: { regularKey: 1 },
      $push: { history: historyEntry(before.status, 'cancelled', user._id, reason) },
    }, { where: { computing: { $ne: true } } as any });
    if (!run) return res.status(409).json(TRANSITION_CONFLICT);
    await Payslip.deleteMany({ run: run._id });
    broadcast(run);
    res.json({ success: true, data: run });
  } catch (error: any) {
    fail(res, error, 'Error cancelling payroll run');
  }
};

export const addMember = async (req: Request, res: Response) => {
  try {
    const teamMemberId = String(req.body?.teamMemberId ?? '');
    if (!mongoose.Types.ObjectId.isValid(teamMemberId)) return res.status(400).json({ success: false, message: 'teamMemberId is required' });
    const run = await PayrollRun.findOneAndUpdate(
      { _id: req.params.id, type: 'adjustment', status: { $in: ['draft', 'computed'] } },
      { $inc: { revision: 1 } },
      { new: true },
    );
    if (!run) return res.status(409).json({ success: false, message: 'Members can only be added to an open adjustment run' });
    const payslip = await addMemberToAdjustmentRun(run, teamMemberId);
    if (!payslip) return res.status(404).json({ success: false, message: 'Team member not found' });
    broadcast(run);
    res.status(201).json({ success: true, data: payslip });
  } catch (error: any) {
    fail(res, error, 'Error adding team member to run');
  }
};

// ─── Payslips ───────────────────────────────────────────────────────────────

export const getPayslip = async (req: Request, res: Response) => {
  try {
    const payslip = await Payslip.findById(req.params.id)
      .populate('overrides.by adjustments.by payableDaysOverride.by', 'name email')
      .lean();
    if (!payslip) return res.status(404).json({ success: false, message: 'Payslip not found' });
    res.json({ success: true, data: payslip });
  } catch (error: any) {
    fail(res, error, 'Error loading payslip');
  }
};

export const downloadPayslipPdf = async (req: Request, res: Response) => {
  try {
    const payslip = await Payslip.findById(req.params.id);
    if (!payslip) return res.status(404).json({ success: false, message: 'Payslip not found' });
    await streamPayslipPdf(res, payslip);
  } catch (error: any) {
    logger.error('Error generating payslip PDF', { error: error?.message });
    if (!res.headersSent) res.status(500).json({ success: false, message: 'Error generating payslip' });
  }
};

/**
 * Open a payslip for a manual change: the run must still be `computed`, the
 * caller may not change their own pay, and the run's revision moves so an
 * approval of the earlier figures is refused.
 */
async function openForEdit(req: Request, res: Response) {
  const user = userOf(req);
  const payslip = await Payslip.findById(req.params.id);
  if (!payslip) {
    res.status(404).json({ success: false, message: 'Payslip not found' });
    return null;
  }
  const refusal = await refuseSelfDecision(user, { teamMemberId: payslip.teamMember });
  if (refusal) {
    res.status(403).json({ success: false, message: 'You cannot change your own payslip' });
    return null;
  }
  const run = await PayrollRun.findOneAndUpdate(
    { _id: payslip.run, status: 'computed', computing: { $ne: true } },
    { $inc: { revision: 1 }, $addToSet: { editors: user._id } },
    { new: true },
  );
  if (!run) {
    res.status(409).json({ success: false, message: 'Payslips can only be changed while the run is computed and not being recomputed' });
    return null;
  }
  return { user, payslip, run };
}

async function finishEdit(res: Response, ctx: { payslip: any; run: IPayrollRun }) {
  const payslip = await recalculatePayslip(ctx.payslip, ctx.run);
  const { totals, memberCount } = await runTotals(ctx.run._id);
  const run = await PayrollRun.findByIdAndUpdate(ctx.run._id, { $set: { totals, memberCount } }, { new: true })
    .select('-settingsSnapshot -history');
  if (run) broadcast(run);
  res.json({ success: true, data: { payslip, run } });
}

export const setOverride = async (req: Request, res: Response) => {
  try {
    const { code, amountPaise } = req.body ?? {};
    const reason = reasonOf(req.body?.reason);
    const spec = typeof code === 'string' ? OVERRIDABLE_CODES[code] : undefined;
    if (!spec) return res.status(400).json({ success: false, message: `code must be one of ${Object.keys(OVERRIDABLE_CODES).join(', ')}` });
    if (!isInt(amountPaise) || amountPaise < 0) return res.status(400).json({ success: false, message: 'amountPaise must be a non-negative whole number of paise' });
    if (reason.length < 10) return res.status(400).json({ success: false, message: 'A reason of at least 10 characters is required' });

    const ctx = await openForEdit(req, res);
    if (!ctx) return;
    const lines = [...ctx.payslip.earnings, ...ctx.payslip.deductions, ...ctx.payslip.employerContributions];
    const previous = lines.find((l: any) => l.code === code)?.amountPaise;
    ctx.payslip.overrides = [
      ...ctx.payslip.overrides.filter((o: any) => o.code !== code),
      { code, kind: spec.kind, label: spec.label, amountPaise, previousPaise: previous, reason, by: ctx.user._id, at: new Date() },
    ];
    await finishEdit(res, ctx);
  } catch (error: any) {
    fail(res, error, 'Error overriding payslip line');
  }
};

export const removeOverride = async (req: Request, res: Response) => {
  try {
    const ctx = await openForEdit(req, res);
    if (!ctx) return;
    ctx.payslip.overrides = ctx.payslip.overrides.filter((o: any) => o.code !== req.params.code);
    await finishEdit(res, ctx);
  } catch (error: any) {
    fail(res, error, 'Error removing override');
  }
};

export const addAdjustment = async (req: Request, res: Response) => {
  try {
    const { kind, amountPaise } = req.body ?? {};
    const labelText = reasonOf(req.body?.label).slice(0, 120);
    const reason = reasonOf(req.body?.reason);
    if (kind !== 'earning' && kind !== 'deduction') return res.status(400).json({ success: false, message: "kind must be 'earning' or 'deduction'" });
    if (!labelText) return res.status(400).json({ success: false, message: 'A label is required' });
    if (!isInt(amountPaise) || amountPaise <= 0) return res.status(400).json({ success: false, message: 'amountPaise must be a positive whole number of paise' });
    if (reason.length < 10) return res.status(400).json({ success: false, message: 'A reason of at least 10 characters is required' });

    const ctx = await openForEdit(req, res);
    if (!ctx) return;
    ctx.payslip.adjustments.push({ kind, label: labelText, amountPaise, reason, by: ctx.user._id, at: new Date() });
    await finishEdit(res, ctx);
  } catch (error: any) {
    fail(res, error, 'Error adding adjustment');
  }
};

export const removeAdjustment = async (req: Request, res: Response) => {
  try {
    const ctx = await openForEdit(req, res);
    if (!ctx) return;
    ctx.payslip.adjustments = ctx.payslip.adjustments.filter((a: any) => String(a._id) !== req.params.adjustmentId);
    await finishEdit(res, ctx);
  } catch (error: any) {
    fail(res, error, 'Error removing adjustment');
  }
};

export const setPayableDays = async (req: Request, res: Response) => {
  try {
    const value = req.body?.value;
    const reason = reasonOf(req.body?.reason);
    if (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || Math.round(value * 2) !== value * 2)) {
      return res.status(400).json({ success: false, message: 'value must be a number of days in steps of 0.5, or null to clear' });
    }
    if (value !== null && reason.length < 10) return res.status(400).json({ success: false, message: 'A reason of at least 10 characters is required' });

    const ctx = await openForEdit(req, res);
    if (!ctx) return;
    if (value !== null && value > (ctx.payslip.attendance?.calendarDays ?? 31)) {
      return res.status(400).json({ success: false, message: 'Payable days cannot exceed the days in the month' });
    }
    ctx.payslip.payableDaysOverride = value === null ? undefined : { value, reason, by: ctx.user._id, at: new Date() };
    await finishEdit(res, ctx);
  } catch (error: any) {
    fail(res, error, 'Error changing payable days');
  }
};

// ─── Exports ────────────────────────────────────────────────────────────────

const rupees = (paise: number | undefined) => ((paise ?? 0) / 100).toFixed(2);
const line = (slip: any, code: string) =>
  [...(slip.earnings ?? []), ...(slip.deductions ?? []), ...(slip.employerContributions ?? [])].find((l: any) => l.code === code)?.amountPaise ?? 0;

export const exportRun = async (req: Request, res: Response) => {
  try {
    const kind = req.params.kind;
    if (!['register', 'bank', 'statutory'].includes(kind)) return res.status(400).json({ success: false, message: 'Unknown export' });
    const run = await PayrollRun.findById(req.params.id).select('year month type status').lean();
    if (!run) return res.status(404).json({ success: false, message: 'Payroll run not found' });
    if (kind === 'bank' && !statutoryCryptoReady()) {
      return res.status(503).json({ success: false, message: 'Bank details are unavailable until STATUTORY_ENCRYPTION_KEY is configured' });
    }
    if (kind === 'bank' && !['approved', 'paid', 'locked'].includes(run.status)) {
      return res.status(409).json({ success: false, message: 'The bank file is available once the run is approved' });
    }
    const slips = await Payslip.find({ run: run._id }).sort({ 'member.name': 1 }).lean();
    let csv: string;

    if (kind === 'register') {
      const codes = ['BASIC', 'HRA', 'TRANSPORT', 'MEDICAL', 'OTHER_ALLOWANCE', 'OVERTIME', 'LOP', 'PF_EE', 'ESI_EE', 'PT', 'TDS', 'INSURANCE', 'OTHER_DEDUCTION', 'PF_ER', 'ESI_ER'];
      csv = toCsv(slips, [
        ['Team member ID', (s: any) => s.member?.teamMemberId],
        ['Name', (s: any) => s.member?.name],
        ['Field', (s: any) => s.member?.department],
        ['Payable days', (s: any) => s.payableDaysOverride?.value ?? s.attendance?.payableDays],
        ['Calendar days', (s: any) => s.attendance?.calendarDays],
        ...codes.map((code) => [code, (s: any) => rupees(line(s, code))] as [string, (s: any) => unknown]),
        ['Adjustments (earnings)', (s: any) => rupees((s.adjustments ?? []).filter((a: any) => a.kind === 'earning').reduce((t: number, a: any) => t + a.amountPaise, 0))],
        ['Adjustments (deductions)', (s: any) => rupees((s.adjustments ?? []).filter((a: any) => a.kind === 'deduction').reduce((t: number, a: any) => t + a.amountPaise, 0))],
        ['Gross', (s: any) => rupees(s.grossPaise)],
        ['Deductions', (s: any) => rupees(s.totalDeductionsPaise)],
        ['Net pay', (s: any) => rupees(s.netPaise)],
        ['Warnings', (s: any) => (s.warnings ?? []).join('; ')],
      ]);
    } else if (kind === 'bank') {
      const compliance = await StatutoryCompliance.find({ teamMemberId: { $in: slips.map((s) => s.teamMember) } })
        .select('teamMemberId bankName bankAccountNumber bankIfsc').lean();
      const byMember = new Map(compliance.map((c: any) => [String(c.teamMemberId), c]));
      csv = toCsv(slips.filter((s) => (s.netPaise ?? 0) > 0), [
        ['Team member ID', (s: any) => s.member?.teamMemberId],
        ['Beneficiary name', (s: any) => s.member?.name],
        ['Bank', (s: any) => byMember.get(String(s.teamMember))?.bankName],
        ['Account number', (s: any) => decryptField(byMember.get(String(s.teamMember))?.bankAccountNumber)],
        ['IFSC', (s: any) => byMember.get(String(s.teamMember))?.bankIfsc],
        ['Amount', (s: any) => rupees(s.netPaise)],
        ['Narration', () => `Salary ${monthName(run.month)} ${run.year}`],
      ]);
    } else {
      csv = toCsv(slips, [
        ['Team member ID', (s: any) => s.member?.teamMemberId],
        ['Name', (s: any) => s.member?.name],
        ['UAN', (s: any) => s.member?.uanMasked],
        ['PAN', (s: any) => s.member?.panMasked],
        ['Earned gross', (s: any) => rupees(s.taxableGrossPaise)],
        ['PF employee', (s: any) => rupees(line(s, 'PF_EE'))],
        ['PF employer', (s: any) => rupees(line(s, 'PF_ER'))],
        ['ESI employee', (s: any) => rupees(line(s, 'ESI_EE'))],
        ['ESI employer', (s: any) => rupees(line(s, 'ESI_ER'))],
        ['PT state', (s: any) => s.ptState],
        ['PT', (s: any) => rupees(line(s, 'PT'))],
        ['Tax regime', (s: any) => s.taxRegime],
        ['TDS', (s: any) => rupees(line(s, 'TDS'))],
      ]);
    }

    const name = `payroll-${run.year}-${String(run.month).padStart(2, '0')}${run.type === 'adjustment' ? '-adj' : ''}-${kind}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(`﻿${csv}`);
  } catch (error: any) {
    fail(res, error, 'Error exporting payroll');
  }
};

