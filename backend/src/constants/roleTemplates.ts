/**
 * Standard role definitions.
 *
 * Roles in this system are documents, not code — a named bundle of permissions
 * that root or a `manage_roles` holder assembles. That is flexible and it is
 * also why every account looked alike: with no bundles defined, everybody was
 * granted much the same set, so Manager, Data Analyst and Finance had no
 * distinct view of the product.
 *
 * These templates are the starting bundles for the three the requirement names.
 * They are templates rather than fixed roles on purpose: applying one creates an
 * ordinary Role document that can then be edited in Access Control, so an
 * organisation is never stuck with our reading of what a Finance person does.
 *
 * Every permission below already exists in constants/permissions.ts. Nothing
 * here grants a new capability; it decides who gets which of the existing ones.
 */

export interface RoleTemplate {
  name: string;
  description: string;
  /** Why this bundle is drawn where it is — shown when applying the template. */
  rationale: string;
  permissions: string[];
}

/**
 * Read-only reach across the organisation, plus the export rights that make
 * analysis possible. Deliberately no approval and no write permissions: an
 * analyst reads the business, and `view_analytics_finance` is left out because
 * revenue and salary data is Finance's, granted case by case.
 */
const DATA_ANALYST: RoleTemplate = {
  name: 'Data Analyst',
  description: 'Reads and exports organisation data, and works in the analytics dashboards.',
  rationale:
    'Read and export across the organisation, with no approval or write rights. '
    + 'Financial analytics is excluded — that is Finance\'s data, granted separately.',
  permissions: [
    'view_analytics',
    'view_reports',
    'export_reports',
    'export_data',
    'import_data',
    'export_data_bulk',
    'view_team_members',
    'view_teams',
    'view_projects',
    'view_tasks',
    'view_attendance',
    'view_leaves',
    'view_performance',
    'view_activities',
  ],
};

/**
 * A manager runs a team: they see its people, approve its absence and
 * attendance, hand out its work, and stand at the first gate of the expense and
 * document-release chains. Reads are scoped server-side to the teams they
 * manage, so this does not open the whole organisation to them.
 */
const MANAGER: RoleTemplate = {
  name: 'Manager',
  description: 'Runs a team: its people, its work, and the approvals that belong to it.',
  rationale:
    'Team-facing approvals and task assignment. Team, review and improvement-plan reads '
    + 'are scoped to their own people by the controllers; organisation-wide team '
    + 'administration (view_teams, manage_teams) is HR\'s and is granted separately.',
  permissions: [
    'view_team_members',
    'view_projects',
    'view_tasks',
    'create_task',
    'update_task',
    'assign_tasks',
    'review_task_submissions',
    'view_attendance',
    'approve_attendance',
    'view_leaves',
    'approve_leave',
    'view_leave_balance',
    'view_performance',
    'schedule_meetings',
    'view_reports',
    'view_expenses',
    'create_expense',
    'view_reimbursements',
    'approve_reimbursement',
    'view_financial_document_releases',
    'approve_financial_release_manager',
  ],
};

/**
 * Finance closes the money chains: the finance stage of reimbursement and
 * document release, expense approval, and payment processing. It carries
 * financial analytics and salary *visibility* but not salary administration —
 * changing what someone is paid is a different decision from paying them.
 */
const FINANCE: RoleTemplate = {
  name: 'Finance',
  description: 'Approves and processes reimbursements, expenses and financial documents.',
  rationale:
    'The finance stage of the money chains, plus financial analytics. Salary is '
    + 'visible but not editable: paying someone and setting their pay are different decisions.',
  permissions: [
    'view_reimbursements',
    'approve_reimbursement_finance',
    'process_reimbursement',
    'view_expenses',
    'create_expense',
    'approve_expense',
    'process_expense',
    'view_financial_document_releases',
    'approve_financial_release_finance',
    'send_financial_documents',
    'view_salaries',
    'view_analytics',
    'view_analytics_finance',
    'view_reports',
    'view_documents',
    'view_team_members',
  ],
};

export const ROLE_TEMPLATES: RoleTemplate[] = [MANAGER, DATA_ANALYST, FINANCE];

export const findRoleTemplate = (name: string): RoleTemplate | undefined =>
  ROLE_TEMPLATES.find(t => t.name.toLowerCase() === name.trim().toLowerCase());
