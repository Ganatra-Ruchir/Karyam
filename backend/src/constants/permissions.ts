// backend/src/constants/permissions.ts
// Hardcoded permissions - fallback if DB fails

export const ALL_PERMISSIONS = [
  // User Management
  { name: 'view_users', description: 'View users list', category: 'User Management' },
  { name: 'create_user', description: 'Create new users', category: 'User Management' },
  { name: 'update_user', description: 'Update user details', category: 'User Management' },
  { name: 'delete_user', description: 'Delete users', category: 'User Management' },
  { name: 'change_user_passwords', description: 'Reset passwords of other users', category: 'User Management' },
  { name: 'approve_signups', description: 'Review, approve and reject self-service signup requests', category: 'User Management' },
  
  // Team Member Management
  { name: 'view_team_members', description: 'View team members', category: 'Team Member Management' },
  { name: 'create_team_member', description: 'Create team members', category: 'Team Member Management' },
  { name: 'update_team_member', description: 'Update team members', category: 'Team Member Management' },
  { name: 'delete_team_member', description: 'Delete team members', category: 'Team Member Management' },
  { name: 'approve_personal_info_update', description: 'Approve team member personal information changes', category: 'Team Member Management' },
  
  // Teams — a named group of members reporting to one manager.
  { name: 'view_teams', description: 'View every team, not just your own', category: 'Team Management' },
  { name: 'manage_teams', description: 'Create teams and change their manager or membership', category: 'Team Management' },
  { name: 'view_team_performance', description: 'View performance of any team, not just one you manage', category: 'Team Management' },
  
  // Attendance Management
  { name: 'view_attendance', description: 'View attendance records', category: 'Attendance Management' },
  { name: 'create_attendance', description: 'Manual attendance entry', category: 'Attendance Management' },
  { name: 'update_attendance', description: 'Modify attendance records', category: 'Attendance Management' },
  { name: 'delete_attendance', description: 'Delete attendance records', category: 'Attendance Management' },
  { name: 'approve_attendance', description: 'Approve/reject attendance', category: 'Attendance Management' },
  { name: 'manage_biometric_devices', description: 'Manage biometric machines and trigger syncs', category: 'Attendance Management' },
  
  // Leave Management
  { name: 'view_leaves', description: 'View leave requests', category: 'Leave Management' },
  { name: 'create_leave', description: 'Submit leave requests', category: 'Leave Management' },
  { name: 'update_leave', description: 'Modify leave requests', category: 'Leave Management' },
  { name: 'delete_leave', description: 'Cancel leave requests', category: 'Leave Management' },
  { name: 'approve_leave', description: 'Approve/reject leave requests', category: 'Leave Management' },
  
  // Customer Management
  { name: 'view_customers', description: 'View customers', category: 'Customer Management' },
  { name: 'create_customer', description: 'Create customers', category: 'Customer Management' },
  { name: 'update_customer', description: 'Update customers', category: 'Customer Management' },
  { name: 'delete_customer', description: 'Delete customers', category: 'Customer Management' },
  { name: 'view_customer_finance', description: 'View customer financial data', category: 'Customer Management' },
  
  // Contact Management
  { name: 'view_contacts', description: 'View contacts', category: 'Contact Management' },
  { name: 'create_contact', description: 'Add new contacts', category: 'Contact Management' },
  { name: 'update_contact', description: 'Update contact details', category: 'Contact Management' },
  { name: 'delete_contact', description: 'Delete contacts', category: 'Contact Management' },
  
  // Project Management
  { name: 'view_projects', description: 'View all projects', category: 'Project Management' },
  { name: 'create_project', description: 'Create projects', category: 'Project Management' },
  { name: 'update_project', description: 'Update projects', category: 'Project Management' },
  { name: 'delete_project', description: 'Delete projects', category: 'Project Management' },
  { name: 'archive_project', description: 'Archive and unarchive projects', category: 'Project Management' },
  { name: 'view_project_finance', description: 'View project finance data (budget, expenses, revenue)', category: 'Project Management' },
  { name: 'assign_project_members', description: 'Assign team members', category: 'Project Management' },
  { name: 'remove_project_members', description: 'Remove team members', category: 'Project Management' },
  
  // Task Management
  { name: 'view_tasks', description: 'View own assigned tasks', category: 'Task Management' },
  { name: 'view_all_tasks', description: 'View all tasks in system', category: 'Task Management' },
  { name: 'view_team_tasks', description: 'View tasks assigned by you', category: 'Task Management' },
  { name: 'create_task', description: 'Create tasks for self', category: 'Task Management' },
  { name: 'assign_tasks', description: 'Assign tasks to others', category: 'Task Management' },
  { name: 'assign_tasks_any_project', description: 'Assign tasks to any project member', category: 'Task Management' },
  { name: 'update_task', description: 'Update own tasks', category: 'Task Management' },
  { name: 'update_any_task', description: 'Update any task', category: 'Task Management' },
  { name: 'delete_task', description: 'Delete own created tasks', category: 'Task Management' },
  { name: 'delete_any_task', description: 'Delete any task', category: 'Task Management' },
  { name: 'view_task_comments', description: 'View task comments', category: 'Task Management' },
  { name: 'create_task_comment', description: 'Add comments to tasks', category: 'Task Management' },
  { name: 'delete_task_comment', description: 'Delete task comments', category: 'Task Management' },
  { name: 'upload_task_attachments', description: 'Upload files to tasks', category: 'Task Management' },
  { name: 'delete_task_attachments', description: 'Delete task attachments', category: 'Task Management' },
  { name: 'comment_on_tasks', description: 'Add comments to tasks', category: 'Task Management' },
  { name: 'manage_task_checklist', description: 'Manage checklist items on tasks', category: 'Task Management' },
  { name: 'manage_task_timer', description: 'Start/stop time tracking on tasks', category: 'Task Management' },
  { name: 'override_task_submission_deadline', description: 'Create or edit tasks after the monthly submission cutoff', category: 'Task Management' },
  { name: 'review_task_submissions', description: 'Approve or send back submitted tasks for rework', category: 'Task Management' },

  // Calendar & Planner
  { name: 'view_planner', description: 'View planners and schedules', category: 'Calendar & Planner' },
  { name: 'manage_planner', description: 'Create and manage monthly plans and scheduled items', category: 'Calendar & Planner' },
  { name: 'view_planner_progress', description: 'View team member progress and completion rates on planned work', category: 'Calendar & Planner' },

  // Meetings
  { name: 'view_all_meetings', description: 'View all meetings in the organisation', category: 'Meetings' },
  { name: 'schedule_meetings', description: 'Schedule meetings', category: 'Meetings' },
  { name: 'manage_all_meetings', description: 'Edit or cancel any meeting', category: 'Meetings' },
  
  // Expense Management
  { name: 'view_expenses', description: 'View expense claims', category: 'Expense Management' },
  { name: 'approve_expense', description: 'Approve or reject expense claims', category: 'Expense Management' },
  { name: 'create_expense', description: 'Raise a company expense claim', category: 'Expense Management' },
  { name: 'process_expense', description: 'Record payment of an approved expense claim', category: 'Expense Management' },

  // Onboarding
  { name: 'view_onboarding', description: 'View joiner onboarding progress', category: 'Onboarding' },
  { name: 'manage_onboarding', description: 'Manage the onboarding checklist and joiner progress', category: 'Onboarding' },

  // Reports & Analytics
  { name: 'view_reports', description: 'View reports', category: 'Reports & Analytics' },
  { name: 'generate_reports', description: 'Generate reports', category: 'Reports & Analytics' },
  { name: 'export_data', description: 'Export data', category: 'Reports & Analytics' },
  { name: 'view_team_member_reports', description: 'View team member reports', category: 'Reports & Analytics' },
  { name: 'generate_team_member_reports', description: 'Generate team member reports', category: 'Reports & Analytics' },
  { name: 'export_team_member_reports', description: 'Export team member reports', category: 'Reports & Analytics' },
  // Activity Logs
  { name: 'view_activity_logs', description: 'View system activity logs', category: 'Activity Logs' },
  { name: 'export_activity_logs', description: 'Export activity logs', category: 'Activity Logs' },
  { name: 'view_activities', description: 'View activity feed', category: 'Activity Logs' },
  
  // User Activity Monitoring
  { name: 'view_user_activities', description: 'View all user activities', category: 'User Activity Monitoring' },
  { name: 'export_user_activities', description: 'Export user activity data', category: 'User Activity Monitoring' },
  
  // Settings Management
  { name: 'view_settings', description: 'View system settings', category: 'Settings Management' },
  { name: 'update_settings', description: 'Update system settings', category: 'Settings Management' },
  { name: 'view_admin_settings', description: 'View admin settings', category: 'Settings Management' },
  { name: 'update_admin_settings', description: 'Update admin settings', category: 'Settings Management' },
  
  // Timeline Management
  { name: 'view_timeline', description: 'View project timelines', category: 'Timeline Management' },
  { name: 'create_timeline', description: 'Create timeline entries', category: 'Timeline Management' },
  { name: 'update_timeline', description: 'Update timeline', category: 'Timeline Management' },
  { name: 'delete_timeline', description: 'Delete timeline entries', category: 'Timeline Management' },
  
  // Notifications
  { name: 'view_notifications', description: 'View notifications', category: 'Notifications' },
  { name: 'manage_notifications', description: 'Manage notification settings', category: 'Notifications' },
  { name: 'send_notifications', description: 'Send custom notifications', category: 'Notifications' },
  
  // Data Import/Export
  { name: 'import_data', description: 'Import data from files', category: 'Data Import/Export' },
  { name: 'export_data_bulk', description: 'Bulk export data', category: 'Data Import/Export' },
  { name: 'export_reports', description: 'Export reports', category: 'Data Import/Export' },
  { name: 'backup_data', description: 'Create data backups', category: 'Data Import/Export' },
  
  // Audit & Compliance
  { name: 'view_audit_trail', description: 'View audit trails', category: 'Audit & Compliance' },
  { name: 'generate_compliance_reports', description: 'Generate compliance reports', category: 'Audit & Compliance' },
  { name: 'manage_data_retention', description: 'Manage data retention policies', category: 'Audit & Compliance' },
  
  // System Administration
  // Decides which dashboard /dashboard sends you to: holders land on the Admin
  // dashboard, everyone else on their personal one. A permission rather than a
  // role label, so root can hand it to whoever should have it — see
  // utils/authorization.ts.
  { name: 'access_admin_dashboard', description: 'Access the admin dashboard', category: 'System Administration' },
  { name: 'manage_roles', description: 'Manage roles and permissions', category: 'System Administration' },
  { name: 'manage_permissions', description: 'Manage user permissions', category: 'System Administration' },
  { name: 'system_settings', description: 'Access system settings', category: 'System Administration' },
  { name: 'view_logs', description: 'View system logs', category: 'System Administration' },
  
  // Salary & Payroll Management
  { name: 'view_salaries', description: 'View salary information', category: 'Salary & Payroll' },
  { name: 'create_salary', description: 'Create salary records', category: 'Salary & Payroll' },
  { name: 'update_salary', description: 'Update salary records', category: 'Salary & Payroll' },
  { name: 'delete_salary', description: 'Delete salary records', category: 'Salary & Payroll' },
  { name: 'process_payroll', description: 'Process payroll', category: 'Salary & Payroll' },
  { name: 'approve_payroll', description: 'Approve payroll', category: 'Salary & Payroll' },
  { name: 'view_payslips', description: 'View team member payslips', category: 'Salary & Payroll' },
  { name: 'generate_payslips', description: 'Generate payslips', category: 'Salary & Payroll' },
  { name: 'request_financial_document_release', description: 'Request approval to send a payslip or financial document', category: 'Salary & Payroll' },
  { name: 'view_financial_document_releases', description: 'View financial document release requests', category: 'Salary & Payroll' },
  { name: 'approve_financial_release_manager', description: 'Approve financial document releases as manager', category: 'Salary & Payroll' },
  { name: 'approve_financial_release_admin', description: 'Approve financial document releases as admin', category: 'Salary & Payroll' },
  { name: 'approve_financial_release_finance', description: 'Approve financial document releases as finance or HR', category: 'Salary & Payroll' },
  { name: 'send_financial_documents', description: 'Send approved payslips and financial documents', category: 'Salary & Payroll' },
  
  // Performance Management
  { name: 'view_performance', description: 'View performance reviews', category: 'Performance Management' },
  { name: 'create_performance', description: 'Create performance reviews', category: 'Performance Management' },
  { name: 'update_performance', description: 'Update performance reviews', category: 'Performance Management' },
  { name: 'delete_performance', description: 'Delete performance reviews', category: 'Performance Management' },
  { name: 'approve_performance', description: 'Approve performance reviews', category: 'Performance Management' },
  { name: 'view_goals', description: 'View team member goals', category: 'Performance Management' },
  { name: 'create_goals', description: 'Create team member goals', category: 'Performance Management' },
  { name: 'update_goals', description: 'Update team member goals', category: 'Performance Management' },
  { name: 'delete_goals', description: 'Delete team member goals', category: 'Performance Management' },
  { name: 'view_champion', description: 'View Champion of the Month scores and winners', category: 'Performance Management' },
  { name: 'manage_champion', description: 'Nominate, approve, reject and announce Champion of the Month', category: 'Performance Management' },
  
  // Training & Development
  { name: 'view_training', description: 'View training programs', category: 'Training & Development' },
  { name: 'create_training', description: 'Create training programs', category: 'Training & Development' },
  { name: 'update_training', description: 'Update training programs', category: 'Training & Development' },
  { name: 'delete_training', description: 'Delete training programs', category: 'Training & Development' },
  { name: 'enroll_training', description: 'Enroll team members in training', category: 'Training & Development' },
  { name: 'approve_training', description: 'Approve training requests', category: 'Training & Development' },
  
  // Recruitment & Onboarding
  { name: 'view_recruitment', description: 'View recruitment records', category: 'Recruitment & Onboarding' },
  { name: 'create_job_posting', description: 'Create job postings', category: 'Recruitment & Onboarding' },
  { name: 'update_job_posting', description: 'Update job postings', category: 'Recruitment & Onboarding' },
  { name: 'delete_job_posting', description: 'Delete job postings', category: 'Recruitment & Onboarding' },
  { name: 'view_candidates', description: 'View candidate applications', category: 'Recruitment & Onboarding' },
  { name: 'manage_candidates', description: 'Manage candidate pipeline', category: 'Recruitment & Onboarding' },
  { name: 'schedule_interviews', description: 'Schedule interviews', category: 'Recruitment & Onboarding' },
  { name: 'approve_hiring', description: 'Approve hiring decisions', category: 'Recruitment & Onboarding' },
  
  // Team Member Lifecycle
  { name: 'view_probation', description: 'View probation records', category: 'Team Member Lifecycle' },
  { name: 'manage_probation', description: 'Manage probation periods', category: 'Team Member Lifecycle' },
  { name: 'view_promotions', description: 'View promotion records', category: 'Team Member Lifecycle' },
  { name: 'create_promotion', description: 'Create promotions', category: 'Team Member Lifecycle' },
  { name: 'approve_promotion', description: 'Approve promotions', category: 'Team Member Lifecycle' },
  { name: 'view_transfers', description: 'View transfer records', category: 'Team Member Lifecycle' },
  { name: 'create_transfer', description: 'Create transfers', category: 'Team Member Lifecycle' },
  { name: 'approve_transfer', description: 'Approve transfers', category: 'Team Member Lifecycle' },
  { name: 'view_separations', description: 'View separation records', category: 'Team Member Lifecycle' },
  { name: 'process_separation', description: 'Process separations', category: 'Team Member Lifecycle' },
  { name: 'view_exit_interviews', description: 'View exit interviews', category: 'Team Member Lifecycle' },
  { name: 'conduct_exit_interview', description: 'Conduct exit interviews', category: 'Team Member Lifecycle' },
  { name: 'view_settlements', description: 'View final settlements', category: 'Team Member Lifecycle' },
  { name: 'process_settlement', description: 'Process final settlements', category: 'Team Member Lifecycle' },
  { name: 'approve_settlement', description: 'Approve a full and final settlement', category: 'Team Member Lifecycle' },
  
  // Shift & Overtime Management
  { name: 'view_shifts', description: 'View shift schedules', category: 'Shift & Overtime' },
  { name: 'create_shift', description: 'Create shift schedules', category: 'Shift & Overtime' },
  { name: 'update_shift', description: 'Update shift schedules', category: 'Shift & Overtime' },
  { name: 'delete_shift', description: 'Delete shift schedules', category: 'Shift & Overtime' },
  { name: 'assign_shifts', description: 'Assign shifts to team members', category: 'Shift & Overtime' },
  { name: 'view_overtime', description: 'View overtime records', category: 'Shift & Overtime' },
  { name: 'create_overtime', description: 'Create overtime records', category: 'Shift & Overtime' },
  { name: 'approve_overtime', description: 'Approve overtime requests', category: 'Shift & Overtime' },
  
  // Holiday & Comp-Off Management
  { name: 'view_holidays', description: 'View holiday calendar', category: 'Holiday & Comp-Off' },
  { name: 'create_holiday', description: 'Create holidays', category: 'Holiday & Comp-Off' },
  { name: 'update_holiday', description: 'Update holidays', category: 'Holiday & Comp-Off' },
  { name: 'delete_holiday', description: 'Delete holidays', category: 'Holiday & Comp-Off' },
  { name: 'view_comp_off', description: 'View comp-off records', category: 'Holiday & Comp-Off' },
  { name: 'create_comp_off', description: 'Create comp-off', category: 'Holiday & Comp-Off' },
  { name: 'approve_comp_off', description: 'Approve comp-off requests', category: 'Holiday & Comp-Off' },
  
  // Leave Policy Management
  { name: 'view_leave_policies', description: 'View leave policies', category: 'Leave Policy' },
  { name: 'create_leave_policy', description: 'Create leave policies', category: 'Leave Policy' },
  { name: 'update_leave_policy', description: 'Update leave policies', category: 'Leave Policy' },
  { name: 'delete_leave_policy', description: 'Delete leave policies', category: 'Leave Policy' },
  { name: 'view_leave_balance', description: 'View leave balances', category: 'Leave Policy' },
  { name: 'adjust_leave_balance', description: 'Adjust leave balances', category: 'Leave Policy' },
  { name: 'view_leave_encashment', description: 'View leave encashment', category: 'Leave Policy' },
  { name: 'process_leave_encashment', description: 'Process leave encashment', category: 'Leave Policy' },
  
  // Document Management
  { name: 'view_documents', description: 'View team member documents', category: 'Document Management' },
  { name: 'upload_documents', description: 'Upload documents', category: 'Document Management' },
  { name: 'download_documents', description: 'Download documents', category: 'Document Management' },
  { name: 'delete_documents', description: 'Delete documents', category: 'Document Management' },
  { name: 'approve_documents', description: 'Approve documents', category: 'Document Management' },
  
  // Compliance & Statutory
  { name: 'view_compliance', description: 'View compliance records', category: 'Compliance & Statutory' },
  { name: 'manage_compliance', description: 'Manage compliance', category: 'Compliance & Statutory' },
  { name: 'view_statutory', description: 'View statutory records', category: 'Compliance & Statutory' },
  { name: 'manage_statutory', description: 'Manage statutory compliance', category: 'Compliance & Statutory' },
  { name: 'generate_statutory_reports', description: 'Generate statutory reports', category: 'Compliance & Statutory' },
  
  // Policy Management
  { name: 'view_policies', description: 'View company policies', category: 'Policy Management' },
  { name: 'create_policy', description: 'Create policies', category: 'Policy Management' },
  { name: 'update_policy', description: 'Update policies', category: 'Policy Management' },
  { name: 'delete_policy', description: 'Delete policies', category: 'Policy Management' },
  { name: 'publish_policy', description: 'Publish policies', category: 'Policy Management' },
  { name: 'view_policy_acknowledgments', description: 'View policy acknowledgments', category: 'Policy Management' },
  { name: 'view_policy_categories', description: 'View policy categories', category: 'Policy Management' },
  { name: 'create_policy_category', description: 'Create policy categories', category: 'Policy Management' },
  { name: 'update_policy_category', description: 'Update policy categories', category: 'Policy Management' },
  { name: 'delete_policy_category', description: 'Delete policy categories', category: 'Policy Management' },
  
  // Self-Service Portal
  { name: 'access_self_service', description: 'Access self-service portal', category: 'Self-Service Portal' },
  { name: 'update_personal_info', description: 'Update personal information', category: 'Self-Service Portal' },
  { name: 'view_own_payslips', description: 'View own payslips', category: 'Self-Service Portal' },
  { name: 'request_certificates', description: 'Request certificates', category: 'Self-Service Portal' },
  { name: 'submit_reimbursements', description: 'Submit reimbursement requests', category: 'Self-Service Portal' },
  { name: 'view_own_assets', description: 'View assigned assets', category: 'Self-Service Portal' },
  
  // Asset Management
  { name: 'view_assets', description: 'View company assets', category: 'Asset Management' },
  { name: 'create_asset', description: 'Create asset records', category: 'Asset Management' },
  { name: 'update_asset', description: 'Update asset records', category: 'Asset Management' },
  { name: 'delete_asset', description: 'Delete asset records', category: 'Asset Management' },
  { name: 'assign_asset', description: 'Assign assets to team members', category: 'Asset Management' },
  { name: 'return_asset', description: 'Process asset returns', category: 'Asset Management' },
  
  // Reimbursement Management
  { name: 'view_reimbursements', description: 'View reimbursement requests', category: 'Reimbursement Management' },
  { name: 'create_reimbursement', description: 'Create reimbursement requests', category: 'Reimbursement Management' },
  { name: 'update_reimbursement', description: 'Update reimbursement requests', category: 'Reimbursement Management' },
  { name: 'approve_reimbursement', description: 'Approve reimbursements at the management stage', category: 'Reimbursement Management' },
  { name: 'approve_reimbursement_admin', description: 'Approve reimbursements submitted by a manager', category: 'Reimbursement Management' },
  { name: 'approve_reimbursement_finance', description: 'Approve reimbursements at the finance stage', category: 'Reimbursement Management' },
  { name: 'process_reimbursement', description: 'Process reimbursement payments', category: 'Reimbursement Management' },
  
  // Certificate Management
  { name: 'view_certificates', description: 'View certificate requests', category: 'Certificate Management' },
  { name: 'request_certificate', description: 'Request certificates', category: 'Certificate Management' },
  { name: 'approve_certificate', description: 'Approve certificate requests', category: 'Certificate Management' },
  { name: 'generate_certificate', description: 'Generate certificates', category: 'Certificate Management' },
  
  // Messaging & Communication
  { name: 'view_messages', description: 'View messages', category: 'Messaging & Communication' },
  { name: 'send_messages', description: 'Send messages', category: 'Messaging & Communication' },
  { name: 'delete_messages', description: 'Delete messages', category: 'Messaging & Communication' },
  { name: 'broadcast_messages', description: 'Broadcast messages to all', category: 'Messaging & Communication' },
  
  // Dashboard & Analytics
  { name: 'view_dashboard', description: 'View main dashboard', category: 'Dashboard & Analytics' },
  { name: 'view_hr_dashboard', description: 'View HR dashboard', category: 'Dashboard & Analytics' },
  { name: 'view_sales_dashboard', description: 'View sales dashboard', category: 'Dashboard & Analytics' },
  { name: 'view_analytics', description: 'View analytics dashboards', category: 'Dashboard & Analytics' },
  { name: 'view_analytics_finance', description: 'View financial analytics and revenue data', category: 'Dashboard & Analytics' },
  
  // Appointment Letter Management
  { name: 'view_appointment_letters', description: 'View appointment letters', category: 'Appointment Letters' },
  { name: 'create_appointment_letter', description: 'Create and manage appointment letters', category: 'Appointment Letters' },

  // Service Agreements — deliberately separate from appointment letters. These
  // documents carry salary, so granting sight of one document type must not
  // silently grant the other. An team member always sees their own agreement
  // without holding either permission.
  // Description must stay single-quoted with no apostrophe: scripts/seedAllPermissions.js
  // parses this file with a regex that only matches single-quoted strings, and it
  // skips non-matching entries silently.
  { name: 'view_service_agreements', description: 'View service agreements for any team member', category: 'Service Agreements' },
  { name: 'manage_service_agreements', description: 'Create, update and delete service agreements', category: 'Service Agreements' },

  // HQ-Sentra (Centralized Monitoring)
  { name: 'access_hq_sentra', description: 'Access HQ-Sentra centralized monitoring', category: 'HQ-Sentra' },
  { name: 'view_all_team_member_tasks', description: 'View all team member tasks', category: 'HQ-Sentra' },
  { name: 'view_all_team_member_activities', description: 'View all team member activities', category: 'HQ-Sentra' },
  { name: 'view_all_team_member_attendance', description: 'View all team member attendance', category: 'HQ-Sentra' },
  { name: 'view_all_team_member_leaves', description: 'View all team member leaves', category: 'HQ-Sentra' },
  { name: 'view_all_team_member_projects', description: 'View all team member projects', category: 'HQ-Sentra' },
  { name: 'view_team_member_performance_metrics', description: 'View team member performance metrics', category: 'HQ-Sentra' },
  { name: 'export_hq_sentra_data', description: 'Export HQ-Sentra monitoring data', category: 'HQ-Sentra' },

  // Organization Setup (departments and office locations)
  { name: 'view_departments', description: 'View departments', category: 'Organization Management' },
  { name: 'manage_departments', description: 'Create, update and delete departments', category: 'Organization Management' },
  { name: 'view_locations', description: 'View office locations', category: 'Organization Management' },
  { name: 'manage_locations', description: 'Create, update and delete office locations', category: 'Organization Management' },
  { name: 'view_centers', description: 'View the centres and sub-units under each project', category: 'Organization Management' },
  { name: 'manage_centers', description: 'Create, update and delete centres and their sub-units', category: 'Organization Management' },

  // Geofence Management (GPS attendance fences)
  { name: 'view_geofences', description: 'View geofences', category: 'Geofence Management' },
  { name: 'manage_geofences', description: 'Create, update and delete geofences', category: 'Geofence Management' },

  // Resource Allocation
  { name: 'view_allocations', description: 'View resource allocations', category: 'Resource Allocation' },
  { name: 'create_allocation', description: 'Create resource allocations', category: 'Resource Allocation' },
  { name: 'update_allocation', description: 'Update resource allocations', category: 'Resource Allocation' },
  { name: 'delete_allocation', description: 'Delete resource allocations', category: 'Resource Allocation' },
] as const;

export type PermissionName = typeof ALL_PERMISSIONS[number]['name'];

const CATALOG_NAMES: ReadonlySet<string> = new Set(ALL_PERMISSIONS.map((p) => p.name));

/** True for a name registered in the catalog above. */
export const isCatalogPermission = (name: unknown): name is PermissionName =>
  typeof name === 'string' && CATALOG_NAMES.has(name);
