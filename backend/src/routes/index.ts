//project\backend\src\routes\index.ts
import authRoutes from "./auth.routes"
import userRoutes from "./user.routes"
import partnerRoutes from "./partner.routes"
import teamMemberRoutes from "./teamMember.routes"
import teamRoutes from "./team.routes"
import projectRoutes from "./project.routes"
import taskRoutes from "./task.routes"
import attendanceRoutes from "./attendance.routes"
import reportRoutes from './report.routes';
import express from 'express';
import mongoose from 'mongoose';
import contactRoutes from './contact.routes';
import analyticsRoutes from './analytics.routes'; // Add this line
import settingsRoutes from './settings.routes';
import adminRoutes from './admin.routes';
import leaveRoutes from './leave.routes';
import leavePolicyRoutes from './leavePolicy.routes';
import holidayRoutes from './holiday.routes';
import compOffRoutes from './compOff.routes';
import leaveEncashmentRoutes from './leaveEncashment.routes';
import leaveQuotaRoutes from './leaveQuota.routes';
import leaveTransferRoutes from './leaveTransfer.routes';
import blackoutDateRoutes from './blackoutDate.routes';
import leaveForecastingRoutes from './leaveForecasting.routes';
import sandwichRuleRoutes from './sandwichRule.routes';
import compOffEnhancedRoutes from './compOffEnhanced.routes';
import probationRoutes from './probation.routes';
import contractRoutes from './contract.routes';
import promotionRoutes from './promotion.routes';
import transferRoutes from './transfer.routes';
import separationRoutes from './separation.routes';
import exitInterviewRoutes from './exitInterview.routes';
import fullFinalSettlementRoutes from './fullFinalSettlement.routes';
import teamMemberReportRoutes from './teamMemberReport.routes';
import signupApprovalRoutes from './signupApproval.routes';
import activityRoutes from './activity.routes';
import rbacRoutes from './rbac.routes';
import projectBudgetAssignmentRoutes from './projectBudgetAssignment.routes';
import notificationRoutes from './notification.routes';
import notificationPreferenceRoutes from './notificationPreference.routes';
import teamMemberDocumentRoutes from './teamMemberDocument.routes';
import policyAcknowledgmentRoutes from './policyAcknowledgment.routes';
import policyAccessLogRoutes from './policyAccessLog.routes';
import policyRoutes from './policy.routes';
import policyCategoryRoutes from './policyCategory.routes';
import policyTemplateRoutes from './policyTemplate.routes';
import policyAnalyticsRoutes from './policyAnalytics.routes';
import policyVersionRoutes from './policyVersion.routes';
import targetAudienceRoutes from './targetAudience.routes';
import complianceReportRoutes from './complianceReport.routes';
import statutoryComplianceRoutes from './statutoryCompliance.routes';
import hrComplianceRoutes from './hrCompliance.routes';
import trainingRoutes from './training.routes';
import salaryRoutes from './salary.routes';
import allocationRoutes from './allocation.routes';
import performanceRoutes from './performance.routes';
import selfServiceRoutes from './selfService.routes';
import financialDocumentReleaseRoutes from './financialDocumentRelease.routes';
import plannerRoutes from './planner.routes';
import meetingRoutes from './meeting.routes';
import calendarSyncRoutes from './calendarSync.routes';
import shiftRoutes from './shift.routes';
import overtimeRoutes from './overtime.routes';
import userActivityRoutes from './userActivity.routes';
import messageRoutes from './message.routes';
import biometricRoutes from './biometric.routes';
import approvalsRoutes from './approvals.routes';
import hqSentraRoutes from './hqSentra.routes';
import avatarRoutes from './avatar.routes';
import championRoutes from './champion.routes';
import appointmentLetterRoutes from './appointmentLetter.routes';
import serviceAgreementRoutes from './serviceAgreement.routes';
import departmentRoutes from './department.routes';
import locationRoutes from './location.routes';
import orgRoutes from './org.routes';
import geofenceRoutes from './geofence.routes';
import expenseRoutes from './expense.routes';
import onboardingRoutes from './onboarding.routes';
import payrollRoutes from './payroll.routes';
import wfhRoutes from './wfh.routes';
import timeApprovalsRoutes from './timeApprovals.routes';
import lifecycleRoutes from './lifecycle.routes';
import healthRoutes from './health.routes';
import backupRoutes from './backup.routes';

const router = express.Router();

// A malformed id (".../users/zzz") otherwise reaches Mongoose, throws a CastError
// inside a controller, and comes back as a 500. These parameters always hold an
// ObjectId, so every router mounted below gets the same 400 before any controller
// runs. (Parameters that can hold other things — dates, indexes, slugs, team-member
// codes — are deliberately not in this list.)
const OBJECT_ID_PARAMS = ['id', 'userId', 'sessionId', 'projectId', 'roleId', 'policyId', 'versionId', 'conversationId', 'messageId', 'salaryId'];
const rejectMalformedId = (req: any, res: any, next: any, value: string, name: string) => {
  if (!mongoose.Types.ObjectId.isValid(value)) {
    return res.status(400).json({ success: false, message: `Invalid ${name}` });
  }
  next();
};
const rawUse = router.use.bind(router) as (...args: any[]) => any;
(router as any).use = (...args: any[]) => {
  for (const arg of args) {
    if (typeof arg === 'function' && typeof arg.param === 'function' && Array.isArray(arg.stack)) {
      OBJECT_ID_PARAMS.forEach((name) => arg.param(name, rejectMalformedId));
    }
  }
  return rawUse(...args);
};

router.use("/auth", authRoutes)
router.use('/avatars', avatarRoutes); // Public GET
// Health probes (/health/ready, /health/live) are public; every router guards its own routes.
router.use('/', healthRoutes);
router.use("/users", userRoutes)
router.use("/partners", partnerRoutes)
router.use("/team-members", teamMemberRoutes)
// Teams: a named group of members under a manager, and that manager's
// performance view over them.
router.use("/teams", teamRoutes)
router.use('/', projectBudgetAssignmentRoutes); // Before /projects so its /projects/:id/... paths match first; each route carries its own protect
router.use("/projects", projectRoutes)
router.use("/tasks", taskRoutes)
router.use("/attendance", attendanceRoutes)
router.use("/reports", reportRoutes)
router.use('/contacts', contactRoutes); // Register contact routes
router.use('/analytics', analyticsRoutes); // Add this line
router.use('/settings', settingsRoutes); // Add settings routes
router.use('/admin', adminRoutes); // Add admin routes
router.use('/leaves', leaveRoutes); // Add leave routes
router.use('/leave-policies', leavePolicyRoutes);
router.use('/holidays', holidayRoutes);
router.use('/comp-offs', compOffRoutes);
router.use('/leave-encashments', leaveEncashmentRoutes);
router.use('/leave-quotas', leaveQuotaRoutes);
router.use('/leave-transfers', leaveTransferRoutes);
router.use('/blackout-dates', blackoutDateRoutes);
router.use('/leave-forecasting', leaveForecastingRoutes);
router.use('/sandwich-rules', sandwichRuleRoutes);
router.use('/comp-offs-enhanced', compOffEnhancedRoutes);
router.use('/probations', probationRoutes);
router.use('/contracts', contractRoutes);
router.use('/promotions', promotionRoutes);
router.use('/transfers', transferRoutes);
router.use('/separations', separationRoutes);
router.use('/exit-interviews', exitInterviewRoutes);
router.use('/settlements', fullFinalSettlementRoutes);
router.use('/team-member-reports', teamMemberReportRoutes); // Add team member report routes
router.use('/signup-requests', signupApprovalRoutes); // Self-service signup approval queue
router.use('/activity', activityRoutes); // Add activity routes
router.use('/rbac', rbacRoutes); // Add RBAC routes
router.use('/notifications', notificationRoutes); // Add notification routes
router.use('/notification-preferences', notificationPreferenceRoutes); // Per-user notification toggles
router.use('/team-member-documents', teamMemberDocumentRoutes); // Add team member document routes
router.use('/policies', policyRoutes); // Add policy routes
router.use('/policy-categories', policyCategoryRoutes); // Add policy category routes
router.use('/policy-templates', policyTemplateRoutes); // Add policy template routes
router.use('/policy-analytics', policyAnalyticsRoutes); // Add policy analytics routes
router.use('/policy-versions', policyVersionRoutes); // Add policy version routes
router.use('/target-audiences', targetAudienceRoutes); // Add target audience routes
router.use('/compliance-reports', complianceReportRoutes); // Add compliance report routes
router.use('/policy-acknowledgments', policyAcknowledgmentRoutes);

router.use('/policy-access-logs', policyAccessLogRoutes);
router.use('/statutory-compliance', statutoryComplianceRoutes); // Add statutory compliance routes
router.use('/hr-compliance', hrComplianceRoutes); // Add HR compliance routes
router.use('/training', trainingRoutes); // Add training routes
router.use('/salaries', salaryRoutes); // Add salary routes
router.use('/allocations', allocationRoutes); // Add allocation routes
router.use('/performance', performanceRoutes); // Add performance management routes
router.use('/self-service', selfServiceRoutes); // Add self-service routes
router.use('/financial-document-releases', financialDocumentReleaseRoutes);
router.use('/planner', plannerRoutes);
router.use('/meetings', meetingRoutes);
router.use('/calendar-sync', calendarSyncRoutes);
router.use('/shifts', shiftRoutes); // Add shift management routes
router.use('/overtimes', overtimeRoutes); // Add overtime tracking routes
router.use('/user-activities', userActivityRoutes); // Add user activity routes
router.use('/messages', messageRoutes); // Add messaging routes
router.use('/biometric', biometricRoutes); // Add biometric integration routes
router.use('/approvals', approvalsRoutes); // Add unified approvals routes
router.use('/hq-sentra', hqSentraRoutes); // Add HQ-Sentra centralized monitoring routes
router.use('/champion', championRoutes); // Champion of the Month
router.use('/appointment-letters', appointmentLetterRoutes); // Appointment Letter Generator
router.use('/service-agreements', serviceAgreementRoutes);
router.use('/departments', departmentRoutes); // Organization setup: departments
router.use('/locations', locationRoutes); // Organization setup: office locations
router.use('/org', orgRoutes); // Organization setup: headcount, analytics and reporting chart
router.use('/geofences', geofenceRoutes); // Geo-fencing for attendance / GPS validation
router.use('/expenses', expenseRoutes); // Expense claim approvals
router.use('/onboarding', onboardingRoutes); // Joiner onboarding checklist
router.use('/payroll', payrollRoutes); // Monthly payroll runs, payslips and payroll settings
router.use('/wfh', wfhRoutes); // Work-from-home requests and policies
router.use('/time-approvals', timeApprovalsRoutes); // Pending Time & Attendance decisions, per queue
router.use('/lifecycle', lifecycleRoutes); // One member's probation, promotions, transfers and separation
router.use('/admin/backups', backupRoutes);

export default router;
