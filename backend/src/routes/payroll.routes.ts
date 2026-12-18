import { Router } from 'express';
import {
  getSettings, updateSettings, listRuns, createRun, getRun, computeRun, approveRun, payRun, lockRun, cancelRun,
  addMember, getPayslip, downloadPayslipPdf, setOverride, removeOverride, addAdjustment, removeAdjustment,
  setPayableDays, exportRun,
} from '../controllers/payrollController';
import { protect } from '../middleware/auth.middleware';
import { requirePermission, requireAnyPermission } from '../middleware/rbac.middleware';
import { validateObjectId } from '../middleware/validation.middleware';

const router = Router();
router.use(protect);

const readers = requireAnyPermission(['process_payroll', 'approve_payroll']);
const id = validateObjectId('id');

router.get('/settings', readers, getSettings);
router.put('/settings', requirePermission('approve_payroll'), updateSettings);

router.get('/runs', readers, listRuns);
router.post('/runs', requirePermission('process_payroll'), createRun);
router.get('/runs/:id', id, readers, getRun);
router.post('/runs/:id/compute', id, requirePermission('process_payroll'), computeRun);
router.post('/runs/:id/approve', id, requirePermission('approve_payroll'), approveRun);
router.post('/runs/:id/pay', id, requirePermission('process_payroll'), payRun);
router.post('/runs/:id/lock', id, requirePermission('approve_payroll'), lockRun);
router.post('/runs/:id/cancel', id, requirePermission('process_payroll'), cancelRun);
router.post('/runs/:id/members', id, requirePermission('process_payroll'), addMember);
router.get('/runs/:id/export/:kind', id, readers, exportRun);

router.get('/payslips/:id', id, requireAnyPermission(['process_payroll', 'approve_payroll', 'view_payslips']), getPayslip);
router.get('/payslips/:id/pdf', id, requireAnyPermission(['process_payroll', 'approve_payroll', 'view_payslips']), downloadPayslipPdf);
router.put('/payslips/:id/overrides', id, requirePermission('process_payroll'), setOverride);
router.delete('/payslips/:id/overrides/:code', id, requirePermission('process_payroll'), removeOverride);
router.post('/payslips/:id/adjustments', id, requirePermission('process_payroll'), addAdjustment);
router.delete('/payslips/:id/adjustments/:adjustmentId', id, requirePermission('process_payroll'), removeAdjustment);
router.put('/payslips/:id/payable-days', id, requirePermission('process_payroll'), setPayableDays);

export default router;
