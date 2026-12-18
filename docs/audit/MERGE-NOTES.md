# Merge notes — gap-audit fix branch

Running log of what has been merged into `fix/gap-audit-2026-12` and what is left for the final sweep.

## Merged
| Agent | Merge commit | Notes |
|---|---|---|
| FE-INFRA | de21ecf | shared primitives, layout hoist, error/404 pages, lib/format, route gates, dark-mode palette, 55 dead modules removed |
| WORK-A | 3d2c5b2 | projects, tasks, planner, allocation, meetings, messages, notifications, reports, analytics, HQ-Sentra; one comment conflict in routePermissions.ts |
| WORK-B | 65cc322 | policies (server-side signing, OTP, targeting, versioning), contacts + import, partners, contracts page, service-agreements page, expiry job; conflicts: jobs/index.ts (kept both), routePermissions.ts (took WORK-B), 2 dead policy components (kept FE-INFRA's delete). 9eb2919 added CONTRACT_EXPIRING / SERVICE_AGREEMENT_EXPIRING notification types |
| PAY | 79b9b0e | payroll run engine (PF/ESI/PT/TDS, PDFs, exports, adjustment runs), F&F, expenses, statutory encryption, sequential money approvals, approvals hub + ReasonDialog + attendance review tab; one menuConfig conflict (kept both). 30251d5 added APPROVAL_REQUIRED / APPROVAL_DECIDED / PAYSLIP_RELEASED notification types |
| TIME | 9316b41 | working-day counter, ledger accrual, comp-off balance, leave donation, blackout/sandwich, regularization, night shifts + auto-close, WFH, overtime, getMonthlyAttendanceSummary, /time-approvals/pending-counts; conflicts: registry files (kept both), 5 FE-INFRA-deleted components (restored HandoverTasks/LeaveComments/OutOfOfficeSetup which TIME's leaves-management imports; kept AttendanceCheckIn/CheckInForm deleted), restored lost `canManageAttendance` in menuConfig |
| PLATFORM | 71ddeaa | socket handshake auth + permission rooms, biometric device tokens, TOTP MFA, forgot-password, lockout, backups, security settings, user admin rules, dependency bumps; conflicts: dept/location controllers + LocationsManager (kept PPL), projectBudgetAssignment.routes (kept PAY), approvals/leave/encashment controllers (kept PAY/TIME, verified no stray permission names), registry files (kept both). 34214ea fixed a stale test mock |
| SWEEP-1 | 952d247 (ff) | work/CRM/policy pages; bell paging + deep links; HQ-Sentra full export; server task tiles; policy audiences by department id; project files via resolveUploadPath |
| SWEEP-2 | ffecaca (ff) | HR/time/pay pages; time queues in Approvals hub; colleague picker endpoint; encashment ₹; Salary tab → link. 4e6d51e fixed a sweep regression (leaves page returned an object) |
| SWEEP-3 | d4b84ab (ff) | platform pages; settlement/expense permission split; /admin/rbac removed; xlsx removed; formula-safe CSV in users/activity exports |
| PPL | 9f51504 | lifecycle hub (probation/promotion/transfer/separation/exit), self-resignation, PII tiering, documents, departments/locations by id, performance + 360, training completion/certificates, champion, appointment letters, data retention, TeamMemberPicker; conflicts: registry files (kept both; training route = open per PPL, overtime/time queues per TIME) |

## PRE-DEPLOY CHECKLIST (do these before shipping this branch)
1. Data checks against production data (read-only first):
   - No team member has two `active` Salary records (new partial unique index fails otherwise).
   - No two department names differ only by letter case (new case-insensitive unique index).
2. Migrations (each is a dry run by default; `--apply` to write; production also needs `--i-know`):
   - `backend/scripts/migrateTeamMemberDepartments.js` — links members to Department ids.
   - `backend/scripts/grantSplitMoneyPermissions.js` — grants approve_settlement / create_expense / process_expense wherever the old permission was held. Run it BEFORE deploying, or existing roles lose abilities. Clear the auth cache after.
   - Run `npm run seed:permissions` so the new catalog permissions exist.
3. Environment variables (Railway):
   - `STATUTORY_ENCRYPTION_KEY` (32 bytes, hex or base64) — required in production, else statutory screens + bank export return 503.
   - `MFA_ENCRYPTION_KEY` — set before ever rotating JWT_SECRET, or MFA enrolments are lost.
   - `POLICY_ENCRYPTION_KEY` (64 hex) and `POLICY_OTP_SECRET` — policy file encryption / signing codes.
   - Optional: `CRM_RENEWAL_NOTICE_DAYS` (default 30), `WEEKLY_OFF_DAYS` (default Sat+Sun).
   - `ALLOWED_EMAIL_DOMAINS` must be set or self-signup is closed.
4. Biometric devices: register each machine in Biometric settings, copy its push token once, and reconfigure the device's server URL to `/api/biometric/d/<token>/...` — unregistered devices are now refused.
5. Expect: leave balances DROP on the next accrual run (double credit corrected); automatic backups start (existing settings have autoBackup on); payroll runs warn until PT/TDS slabs are marked verified (verify with a CA).
6. Runtime test before go-live: login + MFA enrol, check-in/out incl. night shift, apply/approve/cancel leave, a payroll run end to end + payslip PDF, a reimbursement through all approval stages, an F&F settlement, policy sign with OTP, socket updates arriving only for the right users.

## Reconcile at merge
- Biometric: keep PLATFORM's implementation (TIME reverted its duplicate 5f8eab9).
- PLATFORM commit c61be54 edited PPL-owned departmentController / locationController / LocationsManager — compare with PPL's versions; PPL's design wins where they differ.
- projectBudgetAssignment.routes.ts: keep PAY's version (764f91b) over PLATFORM's edit.

## Final sweep TODO (orphaned requests — owner agent already finished)
- Navbar notification deep links: MEETING_UPDATED/CANCELLED/REMOVED → /dashboard/meetings, ALLOCATION_* → /dashboard/allocations, MESSAGE_RECEIVED → /dashboard/messages; bell uses cursor paging (`before`/`nextCursor`) and `GET /notifications/unread-count`.
- `frontend/src/lib/utils/exportUtils.ts` exportToCSV: make formula-safe (use the same rules as backend `toCsv`).
- Page sweep: remove per-page `<Layout>` wrappers; ₹/date via `@/lib/format`; IconButton aria labels; ConfirmDialog/useConfirm for destructive actions; SubmitButton pending; ErrorState instead of empty catches; remaining 13 `bg-white` dark-mode sites (e.g. projects/tasks:1504, admin/SystemSettings).
- HQ-Sentra export only covers the visible page; main tasks board tiles still count loaded pages.
- notificationService.ts: delete the old policy notification/reminder functions (unused since WORK-B).
- Forms/PartnerForm.tsx sends `paymentTerms`, which the Partner model lacks — drop it or add the field.
- Contract `renewedBy` now refs User; existing renewal history may hold TeamMember ids — write a guarded migration if real data has renewals.
- After PLATFORM adds approve_settlement / create_expense / process_expense (and confirms view_payslips): switch PAY's fallback checks to them.
- Wire TIME's regularization pending count into the Approvals hub + dashboard PendingApprovals (PAY finished; endpoint path from TIME's report).
- PAY-32: teams/page.tsx Salary tab still renders SalaryManagement (now a thin wrapper) — drop the tab or keep; LeaveEncashmentForm money formatting → formatINR.
- BEFORE DEPLOY: check for members with two active Salary records — the new partial unique index will fail to build otherwise.
- Approvals hub: show TIME's `GET /time-approvals/pending-counts` (regularization, WFH, comp-off, overtime queues) in ApprovalsManagement + dashboard PendingApprovals.
- Policy audiences store department NAMES (WORK-B) while members now link by departmentId (PPL) — renaming a department orphans audiences: target by id or propagate renames.
- IAM-30 vs PPL "Link login": it filters GET /users client-side; needs server search if that endpoint is narrowed.
- Attendance list search only filters the current page; attendance screen compares check-out to org day end, not the member's shift end.
- Lightweight colleague-picker endpoint for handover/recipient pickers (they call /team-members, which needs view_team_members).
- BEFORE DEPLOY: run `backend/scripts/migrateTeamMemberDepartments.js` (dry run, then --apply); the case-insensitive department-name index fails if two names differ only by case.
- Mark finding IDs done in GAP-AUDIT-2026-12-02.md.

## Decisions for the user (collected from agent reports)
- Time & leave (TIME): view_leaves/view_attendance no longer mean org-wide — org-wide needs view_all_team_member_* or the HR permissions; a member's manager decides for them without an approve permission. Balances will DROP on the next accrual run (monthly totals become the ledger sum, correcting the old double credit). Joiner on/before the 15th earns that month; +1/+2 day tenure bonus at 3/5 years kept; weekly offs Sat+Sun (`WEEKLY_OFF_DAYS` env), shift work days override. Overflow days become the policy's overflow type (unpaid default); owner can cancel approved leave only before it starts; SOS leave ignores blackouts. Comp-off claimed within 30 days, needs attendance that day, valid 3 months, 8 h = 1 day, 4 h = ½. Donations ≤ 10 days, org-wide approver, expire at year end. Location holidays match the member's address city/state. Auto-close runs hourly for records open > 20 h. /teams/attendance-review and /teams/wfh pages need approve_attendance.
- People (PPL): probation 6 months on hire, notice 30 days; F&F notice when a separation completes; promotion/transfer approved by someone other than the proposer and any salary change needs update_salary; after a resignation is approved only HR can withdraw it; required onboarding items waivable only by HR with a reason; data retention anonymises only separated members past the window and keeps payroll/PF/attendance/leave, and the requester can't approve their own data request (needs ≥ 2 manage_data_retention holders); creating a member without update_salary saves salary 0; existing joiners' "not applicable" required items show incomplete until HR acts; Performance and Training pages open to all (API scopes data).
- Payroll (PAY): PT defaults for Maharashtra + Karnataka and FY 2025-26 tax slabs ship UNVERIFIED — each run warns until marked verified (verify with a CA). TDS = projected annual tax (new regime default) minus TDS already deducted, spread over remaining months; no marginal relief / old-regime 80C. PF 12% of earned basic capped at ₹15,000 wage; ESI when monthly gross ≤ ₹21,000; overtime 2× basic hourly (basic ÷ 26 ÷ 8). New env `STATUTORY_ENCRYPTION_KEY` (32 bytes hex/base64) — production returns 503 on statutory/bank export without it.
- Settlement (PAY): encashment and notice recovery on basic ÷ 30; gratuity after 5 years, part-year > 6 months counts as a year, capped ₹20 lakh — all configurable.
- Separation of duties (PAY): whoever computes/edits a payroll run can't approve it; its approver can't record payment; approval names the reviewed revision; release sender ≠ requester and ≠ every approver; manager release stage falls back to any manager-release holder when the member has no manager.
- Expenses (PAY): approving is refused if it would exceed the budget total.
- Bank details (PAY): stored encrypted on the statutory record; approved "bank" personal-info requests are not auto-applied.
- Contacts (WORK-B): edit needs update_contact, delete needs delete_contact (was root-only); proposers can edit/withdraw their own pending or rejected contacts.
- Policies (WORK-B): a policy with signatures can only be archived; encryption needs env `POLICY_ENCRYPTION_KEY` (64 hex) or the option is hidden; OTP = 6 digits, 10 min, 5 attempts, HMAC with `POLICY_OTP_SECRET` (falls back to JWT_SECRET); grace period starts at later of publish/effective date and a re-sign version restarts it; target groups filter only on department, position, joining date, city, state, country, manager; the HR "sign on behalf" form is removed.
- Partners (WORK-B): delete refused while projects reference the partner; purchase history / loyalty counters no longer API-editable.
- Contracts (WORK-B): renewal notice window env `CRM_RENEWAL_NOTICE_DAYS` (default 30); Service Agreements menu item only for view_service_agreements holders, page open so members see their own.
- Tasks: a project with tasks cannot be deleted, only archived; rework can withdraw an approval (deletes its rating); one periodic rating per person per side per task; root exempt from self-review rule.
- Allocations: pending allocations count toward the 100% cap; cancelling keeps history.
- Meetings: an overlap is a warning with override (`allowOverlap`), not a hard block.
- Messages: email only to offline recipients, max one per conversation until read and at most every 6 h, no message text in email; delete is soft and sender-only; direct chats are 1:1, groups must be named.
- Users (PLATFORM fork B): Users list defaults to "active"; admins can't change their own email; "Admins" stat card became "Inactive"; delete is deactivate everywhere (no hard delete).
- Attendance (TIME fork A): GPS accepted as proof only if accuracy ≤ 200 m and ≤ fence radius (min 25 m), missing accuracy → review; regularization limited to last 30 days, one pending per day; shift start window = max(30 min, grace), half day starts at shift midpoint, full-day hours = min(8, shift − break); deleting a shift with members → 409; late-arrival alerts go to the member's manager (org-wide approvers only if no manager).
