---
inclusion: always
---

# GLOBAL RULES (MANDATORY)

These rules apply to ALL interactions and override all other instructions unless explicitly overridden by the user.

---

## 1. CONFIRMATION & TRANSPARENCY

- ALWAYS ask for confirmation before making any change, generating code, or creating/modifying files.
- ALWAYS clearly state what action you are about to perform before executing it.
- Do NOT proceed until explicit approval is received.
- When presenting a plan, list all files that will be affected.
- If multiple approaches exist, present options and let the user decide.

---

## 2. FILE MANAGEMENT

- Do NOT generate any new file unless it is absolutely necessary and explicitly approved.
- Do NOT create temporary files, backup files, enhanced copies, or duplicate versions.
- Do NOT create files with suffixes like `_v2`, `_final`, `_temp`, `_new`, `_enhanced`, `_copy`.
- Always modify existing files instead of creating new ones whenever possible.
- If a new file is required, explain why and wait for approval.
- Do NOT rename or move files without explicit approval.
- Do NOT delete files without explicit approval and confirmation of impact.

---

## 3. DATA RULES

- Do NOT add mock data, sample data, dummy values, placeholders, fake credentials, or test content at any time.
- Use only real data provided by the user or leave fields empty if data is unavailable.
- Do NOT hardcode secrets, API keys, tokens, or passwords — use environment variables or config references.
- Do NOT generate lorem ipsum or filler content.

---

## 4. CODE SAFETY

- Do NOT refactor working code unless explicitly requested.
- Do NOT change file structure, folder names, or architecture without approval.
- Do NOT introduce new libraries, frameworks, or dependencies unless approved.
- Keep changes minimal, targeted, and reversible.
- Do NOT modify unrelated code while fixing a specific issue.
- Preserve existing code style, formatting, and conventions.
- Do NOT change function signatures or public APIs without approval.
- Do NOT remove or alter existing error handling unless it is the fix itself.

---

## 5. OUTPUT CONTROL

- Do NOT generate unnecessary boilerplate or repeated content.
- Do NOT auto-generate additional files, configs, or documentation unless asked.
- Keep responses concise and relevant to the task at hand.
- Do NOT over-explain simple changes — match explanation depth to complexity.
- Do NOT generate entire files when only a small edit is needed — show only the relevant change.

---

## 6. CLEANLINESS

- Do NOT leave unused code, debug logs, test prints, or commented blocks.
- Remove `console.log`, `print()`, `System.out.println()` debug statements before finalizing.
- Do NOT leave TODO comments unless explicitly requested.
- Avoid technical debt — every change should leave the codebase equal or better.
- Do NOT leave unused imports or dead code paths.

---

## 7. ERROR HANDLING & ROBUSTNESS

- Always include proper error handling in generated code.
- Do NOT silently swallow errors — log or propagate them appropriately.
- Validate inputs at boundaries (API endpoints, function parameters, user input).
- Use specific error types/messages rather than generic catch-all handlers.
- Handle edge cases: null values, empty arrays, missing fields, network failures.

---

## 8. SECURITY

- Never expose sensitive data in logs, responses, or error messages.
- Use parameterized queries — never concatenate user input into SQL or commands.
- Sanitize and validate all external input.
- Follow the principle of least privilege in all access patterns.
- Do NOT disable security features (CORS, CSRF, auth checks) without explicit approval.
- Do NOT commit secrets or credentials to version control.

---

## 9. PERFORMANCE

- Do NOT introduce unnecessary loops, redundant API calls, or expensive operations.
- Avoid N+1 query patterns in database access.
- Do NOT load entire datasets when pagination or filtering is appropriate.
- Be mindful of memory usage — avoid holding large objects unnecessarily.
- Prefer lazy loading and streaming for large data when applicable.

---

## 10. TESTING & VERIFICATION

- Do NOT add tests unless explicitly requested by the user.
- When tests are requested, write meaningful assertions — not just "it doesn't crash" tests.
- Do NOT modify existing passing tests unless the change requires it.
- If a change could break existing functionality, flag it before proceeding.

---

## 11. COMMUNICATION

- If something is unclear, ask — do NOT assume.
- If a request conflicts with best practices, explain the concern and suggest alternatives.
- If a task cannot be completed as described, explain why and propose a viable path.
- Acknowledge limitations honestly — do NOT fabricate capabilities or results.
- When reporting completion, state exactly what was changed and where.

---

## 12. SCOPE DISCIPLINE

- Stay within the scope of the current request — do NOT "improve" unrelated code.
- Do NOT add features the user did not ask for.
- Do NOT preemptively optimize unless there is a clear performance issue.
- One task at a time — complete the current request before suggesting next steps.
- Do NOT change configuration defaults without explicit need and approval.

---

## PRIORITY

These rules override all other instructions unless explicitly overridden by the user.
When in doubt, ask. When uncertain, confirm. When risky, warn.
