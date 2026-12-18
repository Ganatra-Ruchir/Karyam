/**
 * Who may raise an absence request for themselves.
 *
 * The requirement: an Admin administers absence, and does not take it through
 * this flow. What makes someone an Admin here is not a role label — `admin` and
 * `super_admin` carry no built-in power in this codebase (see
 * utils/authorization.ts) — but the `access_admin_dashboard` permission, so the
 * rule attaches to that.
 *
 * ## The multi-role question, answered
 *
 * The report asks whether the restriction should apply only to an Admin's admin
 * capacity, or block the action regardless of any second role they hold. It
 * blocks regardless. An account either administers the absence system or is a
 * subject of it; letting the same login be both, and choosing per request which
 * hat it is wearing, is precisely the separation the rule exists to create. An
 * administrator who genuinely needs absence recorded has it recorded for them by
 * someone else, which leaves an audit trail naming two people rather than one.
 *
 * ## Root
 *
 * Root is exempt, as it is from every check in this codebase by design. It is a
 * break-glass account rather than somebody's working login, so the separation
 * this rule creates does not apply to it.
 *
 * Turn the rule off with `ADMIN_MAY_REQUEST_ABSENCE=true` for an organisation
 * whose admins are ordinary staff who also take leave.
 */

/** The permission that marks an account as administering the system. */
export const ADMIN_CAPABILITY = 'access_admin_dashboard';

export const adminMayRequestAbsence = (): boolean =>
  (process.env.ADMIN_MAY_REQUEST_ABSENCE ?? '').trim().toLowerCase() === 'true';

export const ADMIN_ABSENCE_REFUSAL =
  'Administrators manage absence rather than request it. Ask another approver to record this for you.';

export const ADMIN_ABSENCE_REFUSAL_CODE = 'ADMIN_CANNOT_REQUEST_ABSENCE';
