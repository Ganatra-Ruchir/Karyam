# Sweep brief — final cross-page pass

Read `docs/audit/FIX-AGENT-BRIEF.md` (setup, conventions, definition of done) and `docs/audit/MERGE-NOTES.md` (what is merged, the sweep TODO, decisions). The domain agents have finished and are merged into `fix/gap-audit-2026-12`; your job is the consistency pass across pages using the shared primitives, plus the leftover items assigned to you.

**First step in your worktree:** `git merge --ff-only fix/gap-audit-2026-12` (your worktree may start from an older base). Then create the node_modules junctions per the fix brief.

**Never edit PLATFORM-owned files** (another agent is still working on them): `app/{login,change-password,onboarding,admin}`, `app/dashboard/{users,roles,settings,organization,admin,profile,user-activities,biometric}/**`, `contexts/AuthContext.tsx`, `contexts/PermissionContext.tsx`, `lib/socket.ts`, `lib/secureStorage.ts`, `lib/api.ts`, `lib/api/client*`, `components/{admin,settings,organization}/**`, `components/{ProtectedRoute,RouteAccessGuard,PermissionGuard,RoleGuard}.tsx`, any `package.json`, `next.config.ts`, and on the backend `server.ts`, `routes/index.ts`, `middleware/**`, `constants/permissions.ts`, auth/user/admin/rbac/signupApproval/activity/avatar/settings/biometric/calendarSync controllers and routes.

## Shared primitives (already on the branch — use these, don't rebuild)
- `@/components/ui/confirm-dialog`: `const confirm = useConfirm(); if (await confirm({ title, description, destructive: true, confirmLabel: 'Delete', onConfirm: () => api.del(id) })) refetch();` · `useReasonPrompt()({ title, minLength: 10, destructive: true })` → trimmed text or null · `<ConfirmDialog>` / `<ReasonDialog>` controlled forms.
- `ui/submit-button`: `<SubmitButton pending={saving} pendingText="Saving…">Save</SubmitButton>`.
- `ui/icon-button`: `<IconButton label="Delete contact" icon={<Trash2 />} onClick={…} />` (label required, doubles as tooltip).
- `ui/error-state`: `<ErrorState error={err} fallback="Could not load leaves" onRetry={refetch} />` (`compact` inside cards).
- `ui/empty-state`, `ui/spinner`, `ui/status-badge` (`<StatusBadge status={x.status} />`).
- `ui/form-helpers`: `useZodForm`, `applyServerErrors`, `FormTextField`, `FormTextareaField`, `FormSelectField`, `FormRootError`.
- `ui/combobox`: debounced server-search picker.
- `@/lib/format`: `formatINR(n, { fromPaise, compact })`, `formatNumberIN`, `formatPercent`, `formatDate(d, 'medium'|'long'|'weekday')`, `formatDateTime`, `formatTime`, `formatRelative`, `todayInputValue()`, `toDateInputValue(d)`, `toTimeInputValue(d)`, `zonedInputToDate(date, time)`, `daysInclusive`.
- `@/lib/errorHandler`: `getErrorMessage(err, fallback)`.
- `@/lib/api/pagination`: `normalizePage`, `fetchAllPages`, `usePaginatedList`.
- `@/hooks/useRealtimeRefetch`: `useRealtimeRefetch(['event'], reload, { filter })`.
- `components/hr/TeamMemberPicker.tsx`: searchable, paged team-member picker.

## The pass, for every page/component in your scope
1. Remove the page's own `<Layout>` wrapper (the dashboard layout renders it once; a nested one is a pass-through, so removal is pure cleanup — keep the children unchanged).
2. Money via `formatINR`, dates/times via `lib/format` (no bare `toLocaleString()` / `toLocaleDateString()` / `'en-US'` / `toISOString().split('T')[0]`).
3. Icon-only buttons → `IconButton` with a label (or add `aria-label`).
4. Destructive actions (delete, cancel, revoke, archive, bulk actions) behind `useConfirm` — no `window.confirm/prompt/alert`.
5. Submit/mutation buttons disabled while pending (`SubmitButton` or `disabled={pending}`).
6. Empty `catch {}` / swallowed errors → toast via `getErrorMessage` or `ErrorState` with retry.
7. Inputs: associate `<Label htmlFor>` with input `id` where missing.
8. Raw palette colours that break dark mode (`bg-white`, `text-gray-900`, `bg-gray-50` …) → semantic tokens.
9. Visible copy: "Team"/"Team Member" (never "Employee"), "Karyam".

Don't restructure working logic; keep diffs mechanical and safe. Run `npx tsc --noEmit` (frontend and backend) and `npx eslint` on touched files; commit in batches (per directory) with messages listing UX IDs (UX-08, 11, 12, 13, 14, 15, 17, 18, 24, 34). Final report: commits, what was swept, what was skipped and why.
