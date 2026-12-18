/**
 * Seeds the default Role bundles.
 *
 * This script does NOT seed permissions. src/constants/permissions.ts is the
 * single source of truth for those, and scripts/seedAllPermissions.js syncs it.
 * This file used to carry its own competing permission list — for products,
 * orders and inventory, modules that no longer exist — and granted roles names
 * like `manage_inventory` and `manage_leave` that were never in the catalog.
 * Because the permission seeder deletes non-catalog names and $pulls them from
 * every role, running the two in sequence quietly gutted Accountant and
 * Inventory Manager and stripped HR Manager's attendance and leave grants.
 *
 * Every permission below is validated against the catalog before anything is
 * written, so that class of drift fails loudly here instead of silently there.
 *
 * Roles are just named permission bundles — they carry no intrinsic power. See
 * src/utils/authorization.ts. Root is the only privileged account.
 *
 * Usage:
 *   node scripts/seedRolesPermissions.js            # create missing roles; report drift
 *   node scripts/seedRolesPermissions.js --force    # also overwrite existing roles' permissions
 */

const mongoose = require('mongoose');
const dotenv = require('dotenv');
const path = require('path');
const fs = require('fs');

dotenv.config({ path: path.join(__dirname, '../.env') });

const FORCE = process.argv.includes('--force');

/** Permission names declared in the catalog. */
function loadCatalogNames() {
  const file = path.join(__dirname, '../src/constants/permissions.ts');
  const source = fs.readFileSync(file, 'utf8');
  const names = [...source.matchAll(/^\s*\{\s*name:\s*'([a-z_]+)'/gm)].map(m => m[1]);
  if (names.length < 200) {
    throw new Error(
      `Parsed only ${names.length} permissions from constants/permissions.ts — ` +
      'the file format probably changed; fix the parser before seeding.'
    );
  }
  return new Set(names);
}

/** Permission name -> category, for grouping the ungranted report below. */
function loadCatalogCategories() {
  const file = path.join(__dirname, '../src/constants/permissions.ts');
  const source = fs.readFileSync(file, 'utf8');
  const entries = source.matchAll(
    /\{\s*name:\s*'([a-z_]+)',\s*description:\s*'[^']*',\s*category:\s*'([^']+)'/g
  );
  return new Map([...entries].map(m => [m[1], m[2]]));
}

const defaultRoles = [
  {
    name: 'HR Manager',
    description: 'Manage team members, attendance, leave, policies and service agreements',
    permissions: [
      'access_admin_dashboard',
      'view_team_members', 'create_team_member', 'update_team_member', 'delete_team_member',
      'approve_personal_info_update',
      'view_users', 'create_user', 'update_user',
      'approve_signups',
      'view_attendance', 'create_attendance', 'update_attendance', 'approve_attendance',
      'view_leaves', 'approve_leave',
      'view_leave_policies', 'create_leave_policy', 'update_leave_policy',
      'view_leave_balance', 'adjust_leave_balance',
      'view_holidays', 'create_holiday', 'update_holiday', 'delete_holiday',
      'view_policies', 'create_policy', 'update_policy', 'publish_policy',
      'view_policy_acknowledgments',
      'view_service_agreements', 'manage_service_agreements',
      'view_certificates', 'approve_certificate', 'generate_certificate',
      'view_departments', 'manage_departments',
      'view_locations', 'manage_locations',
      'view_geofences', 'manage_geofences',
      'view_team_member_reports', 'generate_team_member_reports',
      'view_reports',
      'view_planner', 'manage_planner', 'view_planner_progress',
      'view_all_meetings', 'schedule_meetings', 'manage_all_meetings',
      'view_policy_categories', 'create_policy_category', 'update_policy_category',
      'view_training', 'create_training', 'update_training', 'delete_training',
      'enroll_training', 'approve_training',
      'view_onboarding', 'manage_onboarding',
    ],
  },
  {
    name: 'Finance',
    description: 'Payroll, reimbursements and financial documents',
    permissions: [
      'view_salaries', 'create_salary', 'update_salary',
      'process_payroll', 'approve_payroll',
      'view_payslips', 'generate_payslips',
      'view_reimbursements', 'approve_reimbursement', 'process_reimbursement',
      'view_expenses', 'create_expense', 'approve_expense', 'process_expense',
      'view_project_finance',
      'view_service_agreements',
      'view_compliance', 'view_statutory', 'generate_statutory_reports',
      'view_team_members',
      'view_reports', 'generate_reports', 'export_data',
    ],
  },
  {
    name: 'Project Manager',
    description: 'Manage projects and tasks',
    permissions: [
      'view_projects', 'create_project', 'update_project', 'delete_project', 'archive_project',
      'view_project_finance',
      'view_tasks', 'view_team_tasks', 'create_task', 'update_task', 'delete_task',
      'assign_tasks',
      'view_team_members',
      'view_reports',
      'view_planner', 'manage_planner', 'view_planner_progress',
      'schedule_meetings',
      'view_training', 'enroll_training',
    ],
  },
  {
    name: 'Team Member',
    description: 'Baseline self-service access for every team member',
    permissions: [
      'access_self_service',
      'update_personal_info',
      'view_own_payslips',
      'request_certificates',
      'submit_reimbursements',
      'view_own_assets',
      'view_tasks', 'create_task', 'update_task',
      'view_leaves', 'create_leave', 'update_leave', 'delete_leave',
      'view_attendance',
      'view_holidays',
      'view_policies',
      'view_planner',
      'schedule_meetings',
      'view_training',
      // The Competition Leaderboard is on the common dashboard, and GET
      // /champion/scores gates on this. Without it every team member 403s on a
      // card meant for them.
      'view_champion',
    ],
  },
];

function validateAgainstCatalog(catalogNames) {
  const problems = [];
  for (const role of defaultRoles) {
    const unknown = role.permissions.filter(p => !catalogNames.has(p));
    if (unknown.length > 0) problems.push(`  ${role.name}: ${unknown.join(', ')}`);
    const duplicates = role.permissions.filter((p, i) => role.permissions.indexOf(p) !== i);
    if (duplicates.length > 0) problems.push(`  ${role.name} (duplicates): ${[...new Set(duplicates)].join(', ')}`);
  }
  if (problems.length > 0) {
    throw new Error(
      'These roles reference permissions that are not in src/constants/permissions.ts.\n' +
      'Seeding them would create grants that the permission seeder later strips, leaving\n' +
      'the role silently degraded. Add the permission to the catalog or fix the name:\n' +
      problems.join('\n')
    );
  }
}

/**
 * The reverse check: a permission in the catalog that no role grants is reachable
 * only by root, so the feature behind it looks broken for everyone else with no
 * error that points here. That is exactly how the whole Calendar & Planner and
 * Meetings surface ended up root-only.
 *
 * Informational, not fatal — plenty of permissions are deliberately root-only.
 * The point is that the gap is visible on every seed instead of silent.
 */
function reportUngranted(catalogNames, catalogCategories) {
  const granted = new Set(defaultRoles.flatMap(r => r.permissions));
  const ungranted = [...catalogNames].filter(p => !granted.has(p));
  if (ungranted.length === 0) return;

  const byCategory = new Map();
  for (const name of ungranted) {
    const category = catalogCategories.get(name) || 'Uncategorised';
    if (!byCategory.has(category)) byCategory.set(category, []);
    byCategory.get(category).push(name);
  }

  console.log(`\nℹ️  ${ungranted.length} catalog permission(s) are granted by no default role`);
  console.log('   (root-only until someone grants them via a role or custom permissions):');
  for (const [category, names] of [...byCategory].sort()) {
    console.log(`     ${category}: ${names.join(', ')}`);
  }
}

async function seedRoles() {
  try {
    if (!process.env.MONGO_URI) {
      console.error('❌ MONGO_URI env var is required.');
      process.exit(1);
    }

    const catalogNames = loadCatalogNames();
    validateAgainstCatalog(catalogNames);
    console.log(`✅ All role permissions validated against the ${catalogNames.size}-permission catalog`);
    reportUngranted(catalogNames, loadCatalogCategories());

    await mongoose.connect(process.env.MONGO_URI);
    console.log('✅ Connected to MongoDB');

    const roleSchema = new mongoose.Schema({
      name: { type: String, required: true, unique: true, trim: true },
      description: { type: String, trim: true },
      permissions: [String],
      isActive: { type: Boolean, default: true },
    }, { timestamps: true });

    const Role = mongoose.models.Role || mongoose.model('Role', roleSchema);

    let created = 0;
    let updated = 0;
    let drifted = 0;

    for (const role of defaultRoles) {
      const existing = await Role.findOne({ name: role.name });

      if (!existing) {
        await Role.create({ ...role, isActive: true });
        created++;
        console.log(`✨ Created role: ${role.name} (${role.permissions.length} permissions)`);
        continue;
      }

      const current = new Set(existing.permissions || []);
      const missing = role.permissions.filter(p => !current.has(p));
      const extra = [...current].filter(p => !role.permissions.includes(p));

      if (missing.length === 0 && extra.length === 0) {
        console.log(`ℹ️  Role up to date: ${role.name}`);
        continue;
      }

      if (FORCE) {
        await Role.findByIdAndUpdate(existing._id, {
          description: role.description,
          permissions: role.permissions,
          isActive: true,
        });
        updated++;
        console.log(`🔄 Updated role: ${role.name} (+${missing.length} / -${extra.length})`);
      } else {
        drifted++;
        console.log(`⚠️  Role differs from seed: ${role.name}`);
        if (missing.length) console.log(`     missing: ${missing.join(', ')}`);
        if (extra.length) console.log(`     extra:   ${extra.join(', ')}`);
      }
    }

    console.log('\n📈 Summary:');
    console.log(`   ✨ Created: ${created}`);
    console.log(`   🔄 Updated: ${updated}`);
    if (drifted > 0) {
      console.log(`   ⚠️  Differing (left untouched): ${drifted}`);
      console.log('      Re-run with --force to overwrite these with the seed definition.');
      console.log('      Left alone by default so deliberate customisations are not clobbered.');
    }

    await mongoose.disconnect();
    console.log('\n✅ Disconnected from MongoDB');
  } catch (error) {
    console.error(`❌ Seeding failed: ${error.message}`);
    process.exit(1);
  }
}

seedRoles();
