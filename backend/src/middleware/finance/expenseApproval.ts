import { Request, Response, NextFunction } from 'express';
import Expense from '../../models/finance/Expense';
import { logger } from '../../utils/logger';

export const checkExpenseApprovalRights = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { id } = req.params;
    const expense = await Expense.findById(id).populate('teamMemberId');
    
    if (!expense) {
      return res.status(404).json({ success: false, message: 'Expense not found' });
    }

    // Only a submitted claim can be actioned. This is also what makes approve and
    // reject idempotent under retry: the second call lands here, not on the
    // handler, so it cannot rewrite the approver or the timestamp.
    if (expense.status !== 'submitted') {
      return res.status(409).json({
        success: false,
        message: expense.status === 'draft'
          ? 'This claim has not been submitted yet'
          : `This claim has already been ${expense.status} and cannot be actioned again`,
      });
    }

    // Add expense to request for controller use
    req.body.expense = expense;
    next();
  } catch (error) {
    logger.error('Expense approval validation failed', { error: (error as Error)?.message });
    res.status(500).json({ success: false, message: 'Expense approval validation failed' });
  }
};