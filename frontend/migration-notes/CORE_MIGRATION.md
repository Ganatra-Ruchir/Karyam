# MongoDB-to-Neon migration status

This is a fresh isolated database. Original MongoDB data and service are not copied or modified.

Phase 1: Authentication and first-login password change.

Phase 2: Dashboard user counts, attendance clock, attendance reads/decisions, approval summary, Contacts/Partners CRUD, notifications and activity logging. Unimplemented API paths return 501 rather than fabricated results. Attendance location is captured but is not marked verified until geofences are migrated.

Original route modules requiring endpoint-by-endpoint review (counts are static regex estimates, not test coverage):

| Module | Declared routes |
|---|---:|
| activity.routes.ts | 4 |
| admin.routes.ts | 12 |
| allocation.routes.ts | 8 |
| analytics.routes.ts | 6 |
| appointmentLetter.routes.ts | 10 |
| approvals.routes.ts | 2 |
| attendance.routes.ts | 24 |
| auth.routes.ts | 32 |
| avatar.routes.ts | 5 |
| backup.routes.ts | 3 |
| biometric.routes.ts | 2 |
| biometricDevice.routes.ts | 0 |
| blackoutDate.routes.ts | 4 |
| calendarSync.routes.ts | 7 |
| champion.routes.ts | 7 |
| compOff.routes.ts | 6 |
| compOffEnhanced.routes.ts | 6 |
| complianceReport.routes.ts | 4 |
| contact.routes.ts | 8 |
| contract.routes.ts | 6 |
| department.routes.ts | 6 |
| exitInterview.routes.ts | 2 |
| expense.routes.ts | 10 |
| financialDocumentRelease.routes.ts | 5 |
| fullFinalSettlement.routes.ts | 4 |
| geofence.routes.ts | 6 |
| health.routes.ts | 3 |
| holiday.routes.ts | 4 |
| hqSentra.routes.ts | 8 |
| hrCompliance.routes.ts | 12 |
| index.ts | 0 |
| leave.routes.ts | 30 |
| leaveEncashment.routes.ts | 3 |
| leaveForecasting.routes.ts | 4 |
| leavePolicy.routes.ts | 7 |
| leaveQuota.routes.ts | 3 |
| leaveTransfer.routes.ts | 3 |
| lifecycle.routes.ts | 1 |
| location.routes.ts | 6 |
| meeting.routes.ts | 8 |
| message.routes.ts | 12 |
| notification.routes.ts | 5 |
| notificationPreference.routes.ts | 2 |
| onboarding.routes.ts | 8 |
| org.routes.ts | 8 |
| overtime.routes.ts | 5 |
| partner.routes.ts | 13 |
| payroll.routes.ts | 19 |
| performance.routes.ts | 26 |
| planner.routes.ts | 10 |
| policy.routes.ts | 16 |
| policyAccessLog.routes.ts | 1 |
| policyAcknowledgment.routes.ts | 8 |
| policyAnalytics.routes.ts | 3 |
| policyCategory.routes.ts | 4 |
| policyTemplate.routes.ts | 5 |
| policyVersion.routes.ts | 6 |
| probation.routes.ts | 6 |
| project.routes.ts | 20 |
| projectBudgetAssignment.routes.ts | 4 |
| promotion.routes.ts | 5 |
| rbac.routes.ts | 14 |
| report.routes.ts | 4 |
| salary.routes.ts | 7 |
| sandwichRule.routes.ts | 5 |
| selfService.routes.ts | 16 |
| separation.routes.ts | 10 |
| serviceAgreement.routes.ts | 9 |
| settings.routes.ts | 4 |
| shift.routes.ts | 6 |
| signupApproval.routes.ts | 4 |
| statutoryCompliance.routes.ts | 3 |
| targetAudience.routes.ts | 9 |
| task.routes.ts | 32 |
| team.routes.ts | 10 |
| teamMember.routes.ts | 17 |
| teamMemberDocument.routes.ts | 5 |
| teamMemberReport.routes.ts | 3 |
| timeApprovals.routes.ts | 1 |
| training.routes.ts | 26 |
| transfer.routes.ts | 7 |
| user.routes.ts | 5 |
| userActivity.routes.ts | 2 |
| wfh.routes.ts | 8 |

Do not enable real payroll or HR processing until remaining workflows, permissions, templates, uploads, exports and tests are complete.
