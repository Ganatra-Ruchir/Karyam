// backend/src/routes/expense.routes.ts
import { Router } from 'express';
import {
  approveExpense, rejectExpense, listExpenses, getExpense, createExpense, updateExpense,
  submitExpense, cancelExpense, payExpense, expenseTargets,
} from '../controllers/expenseController';
import { checkExpenseApprovalRights } from '../middleware/finance/expenseApproval';
import { protect } from '../middleware/auth.middleware';
import { requirePermission, requireAnyPermission } from '../middleware/rbac.middleware';
import { validateObjectId } from '../middleware/validation.middleware';
import { uploadMultiple } from '../middleware/upload.middleware';

const router = Router();

router.use(protect);

// Raising company spend needs create_expense; everyone else claims their own
// spend as a reimbursement. The controller scopes reads to the caller's own
// expenses unless they approve, pay or oversee project finance.
const readers = requireAnyPermission(['view_expenses', 'create_expense', 'approve_expense', 'process_expense', 'view_project_finance']);
const raisers = requirePermission('create_expense');

router.get('/', readers, listExpenses);
router.get('/targets', raisers, expenseTargets);
router.post('/', raisers, uploadMultiple('receipts', 5), createExpense);
router.get('/:id', validateObjectId(), readers, getExpense);
router.put('/:id', validateObjectId(), raisers, uploadMultiple('receipts', 5), updateExpense);
router.post('/:id/submit', validateObjectId(), raisers, submitExpense);
// Withdrawing stays open to the owner even after losing create_expense.
router.post('/:id/cancel', validateObjectId(), readers, cancelExpense);

// `checkExpenseApprovalRights` loads the claim and rejects anything that is not
// still `submitted`; the handlers then decide with an atomic transition.
router.patch('/:id/approve', validateObjectId(), requirePermission('approve_expense'), checkExpenseApprovalRights, approveExpense);
router.patch('/:id/reject', validateObjectId(), requirePermission('approve_expense'), checkExpenseApprovalRights, rejectExpense);
router.patch('/:id/pay', validateObjectId(), requirePermission('process_expense'), payExpense);

export default router;
