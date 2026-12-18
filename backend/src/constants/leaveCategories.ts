/**
 * Leave categories and approval roles available to a policy.
 *
 * One policy carries many categories — the `leaveTypes` array on LeavePolicy —
 * so this is the menu a single policy form offers, not a set of separate
 * policies. Every entry here is a starting point the policy author can change;
 * nothing below is enforced as a ceiling.
 */

export interface LeaveCategoryDefault {
  /** Stored on the policy as `leaveTypes[].type`. Lower-case, no separators. */
  key: string;
  label: string;
  /** Days granted per year. Ignored entirely when `unlimited` is true. */
  defaultDays: number;
  /**
   * No annual ceiling. SOS leave is the case this exists for: an emergency you
   * cannot take because you have used your allowance is not a policy, it is a
   * trap. Balance checks skip a category marked unlimited.
   */
  unlimited?: boolean;
  requiresApproval?: boolean;
  documentRequired?: boolean;
  priorityLevel?: 'normal' | 'urgent' | 'critical' | 'sos';
}

export const LEAVE_CATEGORY_DEFAULTS: LeaveCategoryDefault[] = [
  { key: 'casual', label: 'Casual Leave', defaultDays: 12 },
  { key: 'sick', label: 'Sick Leave', defaultDays: 5, documentRequired: true },
  { key: 'earned', label: 'Earned Leave', defaultDays: 15 },
  { key: 'paid', label: 'Paid Leave', defaultDays: 12 },
  {
    key: 'unpaid',
    label: 'Unpaid Leave',
    // No allowance to run down: unpaid leave is not drawn from an entitlement,
    // it is time taken without pay. Approval still applies — the absence has to
    // be agreed even when nothing is deducted.
    defaultDays: 0,
    unlimited: true,
    requiresApproval: true,
  },
  {
    key: 'grace',
    label: 'Grace Leave',
    defaultDays: 3,
    // Short, discretionary cover for the unavoidable — a late train, a bank
    // appointment. Approval is still required so it stays visible.
    requiresApproval: true,
  },
  {
    key: 'critical',
    label: 'Critical Leave',
    defaultDays: 3,
    priorityLevel: 'critical',
    documentRequired: true,
  },
  {
    key: 'sos',
    label: 'SOS Leave',
    defaultDays: 0,
    unlimited: true,
    priorityLevel: 'sos',
  },
  {
    key: 'remote',
    label: 'Remote',
    // Working, not away — so there is no annual allowance to run down. The
    // request exists so the absence from the office is agreed and visible on the
    // team calendar, which is why it still needs approval.
    defaultDays: 0,
    unlimited: true,
    requiresApproval: true,
  },
];

/**
 * Who may sit on a policy's approval chain.
 *
 * Stored as `approvalLevels[].role`. These are chain positions rather than RBAC
 * roles: "who signs this off", not "what may this account do". Keeping them a
 * closed list means a typo in the policy form cannot create an approval step
 * nobody can ever satisfy.
 */
export const LEAVE_APPROVAL_ROLES = [
  { value: 'manager', label: 'Manager' },
  { value: 'mp', label: 'MP' },
  { value: 'hr', label: 'HR' },
  { value: 'finance', label: 'Finance' },
  { value: 'director', label: 'Director' },
] as const;

export type LeaveApprovalRole = (typeof LEAVE_APPROVAL_ROLES)[number]['value'];

export const isLeaveApprovalRole = (value: unknown): value is LeaveApprovalRole =>
  typeof value === 'string' && LEAVE_APPROVAL_ROLES.some(r => r.value === value);
