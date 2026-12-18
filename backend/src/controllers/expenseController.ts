// backend/src/controllers/expenseController.ts
import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Expense, { EXPENSE_CATEGORIES, IExpense } from '../models/finance/Expense';
import Budget from '../models/finance/Budget';
import Project from '../models/Project';
import { holdsAllPermissions, isRoot, refuseSelfDecision } from '../utils/authorization';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import { pickFields } from '../utils/pickFields';
import { resolveOrLinkTeamMember } from '../utils/teamMemberResolver';
import { getPaginationOptions, createPaginatedResponse } from '../utils/pagination';
import { logger } from '../utils/logger';
import { toPaise, formatINRFromPaise } from '../services/finance/money';
import { announceStage } from '../services/finance/approvalNotifications';

/**
 * Company expenses: spend charged to a project or budget. Money a team member
 * paid out of pocket is a Reimbursement, not an expense.
 */

const MEMBER = 'firstName lastName teamMemberId department position';
const MIN_REASON = 10;
const EDITABLE = ['title', 'category', 'description', 'vendor', 'invoiceNumber', 'expenseDate', 'project', 'budget'] as const;

const userOf = (req: Request): any => (req as any).user;
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const isId = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);
const canSeeAll = (user: any) => isRoot(user)
  || (['approve_expense', 'process_expense', 'view_project_finance'] as const).some((p) => holdsAllPermissions(user, [p]));
const ownerOf = (expense: Pick<IExpense, 'submittedBy'>, user: any) => String(expense.submittedBy ?? '') === String(user._id);

const populate = (q: any) => q
  .populate('teamMemberId', MEMBER)
  .populate('project', 'name')
  .populate('budget', 'name fiscalYear totalAmount')
  .populate('submittedBy approvedBy paidBy', 'name email');

/** Line items from the body → paise lines, or an error message. */
function readLines(raw: unknown): { lines: IExpense['lineItems']; total: number } | { error: string } {
  const list = typeof raw === 'string' ? (() => { try { return JSON.parse(raw); } catch { return null; } })() : raw;
  if (!Array.isArray(list) || list.length === 0) return { error: 'Add at least one line item' };
  if (list.length > 50) return { error: 'At most 50 line items' };
  const lines: any[] = [];
  for (const item of list) {
    const description = text(item?.description).slice(0, 300);
    const quantity = Number(item?.quantity ?? 1);
    const unitPaise = toPaise(item?.unitAmount ?? item?.amount);
    if (!description) return { error: 'Each line item needs a description' };
    if (!Number.isFinite(quantity) || quantity <= 0) return { error: `Invalid quantity for "${description}"` };
    if (unitPaise === null) return { error: `Invalid amount for "${description}"` };
    lines.push({ description, quantity, unitPaise, amountPaise: Math.round(unitPaise * quantity) });
  }
  const total = lines.reduce((t, l) => t + l.amountPaise, 0);
  if (total <= 0) return { error: 'The expense total must be more than zero' };
  return { lines, total };
}

async function readFields(body: any): Promise<Record<string, unknown> | { error: string }> {
  const fields = pickFields(body, EDITABLE);
  const out: Record<string, unknown> = {};
  if ('title' in fields) out.title = text(fields.title).slice(0, 200);
  if ('category' in fields) {
    if (!EXPENSE_CATEGORIES.includes(fields.category)) return { error: `category must be one of ${EXPENSE_CATEGORIES.join(', ')}` };
    out.category = fields.category;
  }
  for (const key of ['description', 'vendor', 'invoiceNumber'] as const) if (key in fields) out[key] = text(fields[key]);
  if ('expenseDate' in fields) {
    const d = new Date(fields.expenseDate);
    if (Number.isNaN(d.getTime())) return { error: 'expenseDate must be a valid date' };
    out.expenseDate = d;
  }
  if ('project' in fields && fields.project) {
    if (!isId(fields.project) || !(await Project.exists({ _id: fields.project }))) return { error: 'Project not found' };
    out.project = fields.project;
  }
  if ('budget' in fields && fields.budget) {
    if (!isId(fields.budget)) return { error: 'Budget not found' };
    const budget = await Budget.findById(fields.budget).select('status').lean();
    if (!budget || !['approved', 'active'].includes(budget.status)) return { error: 'Only an approved budget can be charged' };
    out.budget = fields.budget;
  }
  return out;
}

/** Remaining room on a budget, in paise, excluding `excludeId`. */
async function budgetHeadroom(budgetId: unknown, excludeId?: unknown): Promise<number | null> {
  const budget = await Budget.findById(budgetId).select('totalAmount').lean();
  if (!budget) return null;
  const [agg] = await Expense.aggregate([
    { $match: { budget: new mongoose.Types.ObjectId(String(budgetId)), status: { $in: ['approved', 'paid'] }, ...(excludeId ? { _id: { $ne: new mongoose.Types.ObjectId(String(excludeId)) } } : {}) } },
    { $group: { _id: null, spent: { $sum: '$amountPaise' } } },
  ]);
  return Math.round((budget.totalAmount ?? 0) * 100) - (agg?.spent ?? 0);
}

const describe = (e: Pick<IExpense, 'title' | 'amountPaise'>) => `"${e.title || 'Expense'}" (${formatINRFromPaise(e.amountPaise ?? 0)})`;

export const listExpenses = async (req: Request, res: Response) => {
  try {
    const user = userOf(req);
    const pagination = getPaginationOptions(req);
    const filter: Record<string, unknown> = {};
    if (!canSeeAll(user)) filter.submittedBy = user._id;
    if (typeof req.query.status === 'string' && req.query.status) filter.status = { $in: req.query.status.split(',') };
    if (isId(req.query.project)) filter.project = req.query.project;
    if (isId(req.query.budget)) filter.budget = req.query.budget;

    const [rows, total] = await Promise.all([
      populate(Expense.find(filter).select('-history').sort({ createdAt: -1 }).skip(pagination.skip).limit(pagination.limit)).lean(),
      Expense.countDocuments(filter),
    ]);
    res.json(createPaginatedResponse(rows, total, pagination));
  } catch (error: any) {
    logger.error('Error listing expenses', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error loading expenses' });
  }
};

export const getExpense = async (req: Request, res: Response) => {
  try {
    const user = userOf(req);
    const expense = await populate(Expense.findById(req.params.id)).populate('history.by', 'name').lean();
    if (!expense) return res.status(404).json({ success: false, message: 'Expense not found' });
    if (!canSeeAll(user) && !ownerOf(expense as any, user)) return res.status(403).json({ success: false, message: 'Access denied' });
    res.json({ success: true, data: expense });
  } catch (error: any) {
    logger.error('Error loading expense', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error loading expense' });
  }
};

export const createExpense = async (req: Request, res: Response) => {
  try {
    const user = userOf(req);
    let teamMemberId: string;
    try {
      teamMemberId = String(await resolveOrLinkTeamMember(user));
    } catch {
      return res.status(400).json({ success: false, message: 'Your account could not be linked to a team member profile' });
    }
    const fields = await readFields(req.body);
    if ('error' in fields) return res.status(400).json({ success: false, message: fields.error });
    if (!fields.title) return res.status(400).json({ success: false, message: 'A title is required' });
    if (!fields.category) return res.status(400).json({ success: false, message: 'A category is required' });
    if (!fields.project && !fields.budget) return res.status(400).json({ success: false, message: 'Charge the expense to a project or a budget' });
    const lines = readLines(req.body?.lineItems);
    if ('error' in lines) return res.status(400).json({ success: false, message: lines.error });

    const files = ((req as any).files as Express.Multer.File[] | undefined) ?? [];
    const now = new Date();
    const expense = await Expense.create({
      ...fields,
      teamMemberId,
      submittedBy: user._id,
      lineItems: lines.lines,
      amountPaise: lines.total,
      receipts: files.map((f) => `/uploads/receipts/${f.filename}`),
      status: 'draft',
      history: [{ action: 'created', by: user._id, at: now }],
    });
    res.status(201).json({ success: true, data: expense });
  } catch (error: any) {
    logger.error('Error creating expense', { error: error?.message });
    res.status(400).json({ success: false, message: error?.name === 'ValidationError' ? error.message : 'Error creating expense' });
  }
};

export const updateExpense = async (req: Request, res: Response) => {
  try {
    const user = userOf(req);
    const existing = await Expense.findById(req.params.id).select('submittedBy status receipts').lean();
    if (!existing) return res.status(404).json({ success: false, message: 'Expense not found' });
    if (!ownerOf(existing, user)) return res.status(403).json({ success: false, message: 'Only the person who raised an expense can edit it' });

    const fields = await readFields(req.body);
    if ('error' in fields) return res.status(400).json({ success: false, message: fields.error });
    const set: Record<string, unknown> = { ...fields };
    if (req.body?.lineItems !== undefined) {
      const lines = readLines(req.body.lineItems);
      if ('error' in lines) return res.status(400).json({ success: false, message: lines.error });
      set.lineItems = lines.lines;
      set.amountPaise = lines.total;
    }
    const files = ((req as any).files as Express.Multer.File[] | undefined) ?? [];
    const update: Record<string, unknown> = { $set: set, $push: { history: { action: 'updated', by: user._id, at: new Date() } } };
    if (files.length) (update.$push as any).receipts = { $each: files.map((f) => `/uploads/receipts/${f.filename}`) };

    const expense = await transition(Expense, req.params.id, 'draft', update);
    if (!expense) return res.status(409).json({ success: false, message: 'Only a draft expense can be edited' });
    res.json({ success: true, data: expense });
  } catch (error: any) {
    logger.error('Error updating expense', { error: error?.message });
    res.status(400).json({ success: false, message: 'Error updating expense' });
  }
};

export const submitExpense = async (req: Request, res: Response) => {
  try {
    const user = userOf(req);
    const existing = await Expense.findById(req.params.id).select('submittedBy status lineItems amountPaise').lean();
    if (!existing) return res.status(404).json({ success: false, message: 'Expense not found' });
    if (!ownerOf(existing, user)) return res.status(403).json({ success: false, message: 'Only the person who raised an expense can submit it' });
    if (!existing.lineItems?.length || !existing.amountPaise) return res.status(400).json({ success: false, message: 'Add line items before submitting' });

    const expense = await transition(Expense, req.params.id, 'draft', {
      $set: { status: 'submitted' },
      $push: { history: { action: 'submitted', by: user._id, at: new Date() } },
    });
    if (!expense) return res.status(409).json(TRANSITION_CONFLICT);
    announceStage({
      event: 'expense:statusChanged',
      payload: { _id: String(expense._id), status: expense.status },
      nextApprovers: { permissions: ['approve_expense'] },
      approverTitle: 'Expense awaiting approval',
      approverMessage: `An expense ${describe(expense)} is waiting for approval.`,
    });
    res.json({ success: true, data: expense });
  } catch (error: any) {
    logger.error('Error submitting expense', { error: error?.message });
    res.status(400).json({ success: false, message: 'Error submitting expense' });
  }
};

export const cancelExpense = async (req: Request, res: Response) => {
  try {
    const user = userOf(req);
    const existing = await Expense.findById(req.params.id).select('submittedBy').lean();
    if (!existing) return res.status(404).json({ success: false, message: 'Expense not found' });
    if (!ownerOf(existing, user)) return res.status(403).json({ success: false, message: 'Only the person who raised an expense can withdraw it' });
    const expense = await transition(Expense, req.params.id, ['draft', 'submitted'], {
      $set: { status: 'cancelled' },
      $push: { history: { action: 'cancelled', by: user._id, at: new Date() } },
    });
    if (!expense) return res.status(409).json(TRANSITION_CONFLICT);
    res.json({ success: true, data: expense });
  } catch (error: any) {
    logger.error('Error cancelling expense', { error: error?.message });
    res.status(400).json({ success: false, message: 'Error cancelling expense' });
  }
};

/** The middleware hands the claim over on `req.body` with teamMemberId populated. */
const claimFrom = (req: Request): any => (req.body as any)?.expense;

async function decide(req: Request, res: Response, status: 'approved' | 'rejected') {
  const user = userOf(req);
  const existing = claimFrom(req);
  if (!isRoot(user) && String(existing?.submittedBy ?? '') === String(user._id)) {
    return res.status(403).json({ success: false, message: 'You cannot decide an expense you raised' });
  }
  const refusal = await refuseSelfDecision(user, { teamMemberId: existing?.teamMemberId?._id ?? existing?.teamMemberId });
  if (refusal) return res.status(403).json({ success: false, message: 'You cannot decide an expense you raised' });

  const reason = text(req.body?.reason);
  if (status === 'rejected' && reason.length < MIN_REASON) {
    return res.status(400).json({ success: false, message: `A rejection reason of at least ${MIN_REASON} characters is required` });
  }
  if (status === 'approved' && existing?.budget) {
    const headroom = await budgetHeadroom(existing.budget, existing._id);
    if (headroom !== null && (existing.amountPaise ?? 0) > headroom) {
      return res.status(409).json({ success: false, message: `This exceeds the budget's remaining ${formatINRFromPaise(Math.max(0, headroom))}` });
    }
  }

  const now = new Date();
  const expense = await transition(Expense, req.params.id, 'submitted', status === 'approved'
    ? { $set: { status, approvedBy: user._id, approvedAt: now }, $unset: { rejectionReason: 1 }, $push: { history: { action: status, by: user._id, at: now } } }
    : { $set: { status, approvedBy: user._id, approvedAt: now, rejectionReason: reason }, $push: { history: { action: status, by: user._id, at: now, reason } } });
  if (!expense) return res.status(409).json(TRANSITION_CONFLICT);

  await populate(expense);
  announceStage({
    event: 'expense:statusChanged',
    payload: { _id: String(expense._id), status },
    ...(status === 'approved' ? {
      nextApprovers: { permissions: ['process_expense'] },
      approverTitle: 'Expense ready for payment',
      approverMessage: `The expense ${describe(expense)} was approved and can be paid.`,
    } : {}),
    requesterUserIds: [existing?.submittedBy],
    requesterTitle: status === 'approved' ? 'Expense approved' : 'Expense rejected',
    requesterMessage: status === 'approved'
      ? `Your expense ${describe(expense)} was approved.`
      : `Your expense ${describe(expense)} was rejected: ${reason}`,
  });
  return res.json({ success: true, data: expense });
}

export const approveExpense = async (req: Request, res: Response) => {
  try {
    return await decide(req, res, 'approved');
  } catch (error: any) {
    logger.error('Error approving expense', { error: error?.message });
    return res.status(500).json({ success: false, message: 'Error approving expense' });
  }
};

export const rejectExpense = async (req: Request, res: Response) => {
  try {
    return await decide(req, res, 'rejected');
  } catch (error: any) {
    logger.error('Error rejecting expense', { error: error?.message });
    return res.status(500).json({ success: false, message: 'Error rejecting expense' });
  }
};

export const payExpense = async (req: Request, res: Response) => {
  try {
    const user = userOf(req);
    const existing = await Expense.findById(req.params.id).select('approvedBy submittedBy').lean();
    if (!existing) return res.status(404).json({ success: false, message: 'Expense not found' });
    if (!isRoot(user) && [existing.approvedBy, existing.submittedBy].some((id) => String(id ?? '') === String(user._id))) {
      return res.status(403).json({ success: false, message: 'Payment must be recorded by someone other than the submitter and the approver' });
    }
    const paymentReference = text(req.body?.paymentReference).slice(0, 200);
    if (!paymentReference) return res.status(400).json({ success: false, message: 'A payment reference is required' });
    const now = new Date();
    const expense = await transition(Expense, req.params.id, 'approved', {
      $set: { status: 'paid', paidBy: user._id, paidAt: now, paymentReference },
      $push: { history: { action: 'paid', by: user._id, at: now } },
    });
    if (!expense) return res.status(409).json(TRANSITION_CONFLICT);
    announceStage({
      event: 'expense:statusChanged',
      payload: { _id: String(expense._id), status: expense.status },
      watchers: ['approve_expense', 'process_expense'],
      requesterUserIds: [existing.submittedBy],
      requesterTitle: 'Expense paid',
      requesterMessage: `The expense ${describe(expense)} has been paid.`,
    });
    res.json({ success: true, data: expense });
  } catch (error: any) {
    logger.error('Error paying expense', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error recording payment' });
  }
};

/** Budgets and projects an expense can be charged to. */
export const expenseTargets = async (_req: Request, res: Response) => {
  try {
    const [budgets, projects] = await Promise.all([
      Budget.find({ status: { $in: ['approved', 'active'] } }).select('name fiscalYear totalAmount project type').sort({ createdAt: -1 }).limit(200).lean(),
      Project.find({}).select('name').sort({ createdAt: -1 }).limit(500).lean(),
    ]);
    res.json({ success: true, data: { budgets, projects } });
  } catch (error: any) {
    logger.error('Error loading expense targets', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error loading budgets and projects' });
  }
};
