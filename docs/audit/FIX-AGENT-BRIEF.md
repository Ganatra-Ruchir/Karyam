# Shared brief for the gap-audit fix agents

You are one of 7 agents fixing the gap audit in `docs/audit/GAP-AUDIT-2026-12-02.md` (read it first — every finding has an ID, severity, file:line and suggested fix, plus the cross-cutting root causes). "Karyam" is an HR/ERP SaaS: Express + TypeScript + Mongoose backend in `backend/src`, Next.js App Router + TS + Tailwind frontend in `frontend/src`. You work in your own git worktree branched from `fix/gap-audit-2026-12`; six other agents edit other modules in parallel and the lead merges all branches afterwards.

## Setup
The worktree has no node_modules. Create junctions to the main checkout's (PowerShell):

```
New-Item -ItemType Junction -Path backend\node_modules -Target "D:\Externals\Company\My Start-Ups\Kaizenith Technologies Pvt Ltd\Work\Elixir\ElixirERP\backend\node_modules"
New-Item -ItemType Junction -Path frontend\node_modules -Target "D:\Externals\Company\My Start-Ups\Kaizenith Technologies Pvt Ltd\Work\Elixir\ElixirERP\frontend\node_modules"
```

Never commit them (check `git status`). Only the PLATFORM agent changes package.json files; anyone else needing a dependency checks what is already installed, or lists it as a cross-module request.

## File ownership (hard rule)
Edit only files in YOUR scope (given in your prompt) plus new files you create for your domain. If a fix needs a change in another agent's file, don't make it — list it under "Cross-module requests" in your report. Allowed for everyone, conflicts there are expected and resolved by the lead:
- appending `router.use(...)` mount lines for your NEW routers at the end of `backend/src/routes/index.ts` (just above the health-route line);
- appending entries for your NEW pages to `frontend/src/config/menuConfig.tsx` and `frontend/src/config/routePermissions.ts`;
- adding an import + call line in `backend/src/jobs/index.ts`;
- one-line permission-string replacements following the mapping below.

## Shared helpers already on the branch — use them, don't re-invent
- `backend/src/utils/realtime.ts` — `notify(event, payload, { users, permissions })`. Socket payloads are ids + small status fields only (the type enforces primitives); clients refetch over REST. In YOUR files replace every `io.emit` / `emitToSocket` / socketHelper / socketEvents broadcast of record data with `notify` to the involved users and/or holders of the relevant view permission, keeping event names. Update the FE listeners for those events in YOUR pages to refetch instead of reading the payload.
- `backend/src/utils/transition.ts` — `transition(Model, id, from, update, { where, session })` atomic status change; `null` → 409 with `TRANSITION_CONFLICT`. Use for every approve / reject / cancel / complete / pay / release step.
- `backend/src/utils/authorization.ts` — `refuseSelfDecision(req.user, { userId, teamMemberId })` on every decision endpoint; `isRoot`, `holdsAllPermissions`, `effectivePermissions`, `canAssignRole`, `isReservedRoleName`.
- `backend/src/utils/pickFields.ts` — allowlist every create/update body; never spread `req.body` into a model or update.
- `backend/src/utils/textSafety.ts` — `searchRegex(input)` for any user search going into `$regex`; `toCsv` / `csvCell` for every CSV export (formula-injection safe).
- `backend/src/utils/accessRevocation.ts` — `revokeUserAccess(userId, { reason })` whenever access must end now.
- `backend/src/services/attendanceSummaryService.ts` — `getMonthlyAttendanceSummary(teamMemberId, year, month)`: TIME implements it, PAY consumes it. Keep the exported signature and interface stable.
- `backend/src/jobs/index.ts` — new scheduled jobs live in `backend/src/jobs/<domain>Jobs.ts` exporting `start<Domain>Jobs()`, registered there.

## Conventions (non-negotiable)
- Authorization = permission strings from `backend/src/constants/permissions.ts` (type `PermissionName`), never role-name allowlists. Only `root` is special (`isRoot()`).
- The catalog is regex-parsed by `backend/scripts/seedAllPermissions.js`: single-quoted `{ name: 'x', description: 'y', category: 'z' }`, no apostrophes in descriptions. Only PLATFORM edits `permissions.ts`; others use the closest existing permission and request new ones in the report.
- Stray permission strings → catalog names (exactly these): manage_settings→update_settings (reads: view_settings); manage_policies→update_policy; export_policy_reports→view_policy_acknowledgments; manage_contacts→update_contact; update_task_status→update_any_task; view_task_attachments→view_all_tasks; view_leave_balances→view_leave_balance; view_all_leaves→view_all_team_member_leaves; approve_leaves / manage_leaves / manage_approvals→approve_leave; approve_leave_encashment→process_leave_encashment; policy access logs→view_audit_trail.
- UI text says "Team" / "Team Member", never "Employee" (backend identifiers such as employeeId, /api/employees, view_employees stay). Product = "Karyam"; "Kaizenith" is the company.
- Payslip / financial-document release and reimbursement approval chains are SEQUENTIAL: each stage gates the next, a rejection stops the chain, a reason is mandatory on submit and on every rejection.
- Time: organisation time zone via `resolveOrgTimeZone()` (models/AdminSettings) and the zoned helpers in `backend/src/constants/workingHours.ts`; never server-local Date math for "today" or day boundaries. Money: INR, en-IN formatting on the frontend; integer paise in new models, 2-decimal rounding in existing ones.
- Frontend: semantic Tailwind tokens (bg-background, text-foreground, bg-card, text-muted-foreground, border-border), not raw palette colours; shadcn components in `frontend/src/components/ui` (AlertDialog / Dialog for confirmations and reason capture — no window.confirm / prompt / alert); disable submit buttons while in flight; surface errors (toast from `@/components/ui/use-toast` or inline) — no empty catches; use the shared api client in `frontend/src/lib/api`, not raw fetch.
- Comments: only a short "why" where non-obvious; no "fixed X" or finding-ID narration in code. Match surrounding style.
- Never run destructive scripts, connect to a database, push, or edit .env files.

## Features
The user chose "fix everything, including missing features" and "finish half-built modules". Build the features listed for your domain end to end (model → service → routes with permissions → FE page/components wired into navigation) at production quality. Where a business rule is genuinely ambiguous, choose the conventional Indian-HR default, make it configurable if cheap, and list it under "Decisions for the user".

## Definition of done
1. `npx tsc --noEmit` passes in both `backend/` and `frontend/`.
2. `npx eslint <files you touched>` (in `frontend/`) adds no new errors in those files.
3. Commit on your worktree branch in logical commits: imperative summary line, body listing finding IDs, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Do not push.
4. Final message (≤ 60 lines): worktree path, branch, commit hashes; finding IDs fixed; IDs deferred or partial with reason; new routes (method, path, permission); new jobs; cross-module requests; decisions for the user; anything unverified.
