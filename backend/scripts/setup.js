/**
 * Master setup script — runs the outstanding one-off scripts, in the only order
 * that is safe, and stops at the first failure.
 *
 * Why the order is not negotiable:
 *
 *   seedAllPermissions prunes. Anything in `roles.permissions` or
 *   `users.customPermissions` that is not in src/constants/permissions.ts is
 *   deleted and $pull-ed out. The catalog now says `view_team_members`, while
 *   an unmigrated database still says `view_employees`. Seed before migrating
 *   and the seeder reads every team-member grant as stale and strips it — the
 *   migration then has nothing left to rename, and every non-root user loses
 *   access with no error to explain it.
 *
 *   So: rename the stored strings first, then sync the catalog, then apply the
 *   role grants on top.
 *
 * Usage:
 *   node scripts/setup.js            # dry run — reports what each step would do
 *   node scripts/setup.js --apply    # run them for real
 *
 * Stop the application before running with --apply. Safe to re-run: each step is
 * idempotent, so a partial run can simply be run again.
 */

const { spawnSync } = require('child_process');
const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '../.env') });

const APPLY = process.argv.includes('--apply');

const STEPS = [
  {
    name: 'Rename employee to team member in the database',
    script: 'migrateEmployeeToTeamMember.js',
    // This one has its own dry run, so it is informative either way.
    args: APPLY ? ['--apply'] : [],
    runsInDryRun: true,
    why: 'Moves the employees/employeedocuments collections, the employee(Id) fields '
       + 'and the 13 renamed permission strings onto their new names.',
  },
  {
    name: 'Rename Employment to Service and Resignation to Separation',
    script: 'migrateEmploymentToService.js',
    args: APPLY ? ['--apply'] : [],
    runsInDryRun: true,
    why: 'Moves the employmentagreements and resignations collections onto their '
       + 'new names and rewrites the four renamed permission strings. Runs '
       + 'alongside the team-member rename, before the catalog is synced.',
  },
  {
    name: 'Sync the permission catalog',
    script: 'seedAllPermissions.js',
    args: [],
    // No dry-run mode, and it deletes catalog-absent rows — never speculatively.
    runsInDryRun: false,
    why: 'Writes src/constants/permissions.ts into the permissions collection and '
       + 'prunes anything no longer in the catalog. Must run after the migration.',
  },
  {
    name: 'Backfill fields that became required',
    script: 'backfillRequiredFields.js',
    args: APPLY ? ['--apply'] : [],
    runsInDryRun: true,
    why: 'A required field is only checked when a record is written, so existing '
       + 'rows survive the schema change and then fail the next edit. Fills those '
       + 'gaps, and reports the ones no script can honestly fill.',
  },
  {
    name: 'Apply the default role grants',
    script: 'seedRolesPermissions.js',
    args: ['--force'],
    runsInDryRun: false,
    why: 'Grants the planner and meeting permissions (and the rest of the default '
       + 'bundles) to HR Manager, Project Manager and Team Member. --force is '
       + 'required because these roles already exist and differ from the seed.',
  },
];

const line = (char) => console.log((char || '-').repeat(72));

function runStep(step, index) {
  line();
  console.log(`STEP ${index + 1}/${STEPS.length}  ${step.name}`);
  console.log(`  ${step.why}`);
  line();

  if (!APPLY && !step.runsInDryRun) {
    console.log(`  SKIPPED in dry run - ${step.script} has no dry-run mode and it`);
    console.log('  deletes catalog-absent rows. Re-run with --apply to execute it.\n');
    return true;
  }

  const result = spawnSync(
    process.execPath,
    [path.join(__dirname, step.script)].concat(step.args),
    { stdio: 'inherit' },
  );

  if (result.error) {
    console.error(`\nCould not start ${step.script}: ${result.error.message}`);
    return false;
  }
  if (result.status !== 0) {
    console.error(`\n${step.script} exited with code ${result.status}.`);
    return false;
  }
  console.log('');
  return true;
}

function main() {
  if (!process.env.MONGO_URI) {
    console.error('MONGO_URI env var is required (set it in backend/.env).');
    process.exit(1);
  }

  console.log(APPLY
    ? '\nAPPLYING - the application should be stopped before this runs.\n'
    : '\nDRY RUN - nothing is written. Re-run with --apply to execute.\n');

  for (let index = 0; index < STEPS.length; index++) {
    if (!runStep(STEPS[index], index)) {
      console.error('\nStopped. Nothing after this step has run.');
      console.error('Fix the failure and re-run - completed steps are idempotent.');
      process.exit(1);
    }
  }

  line('=');
  if (APPLY) {
    console.log('All steps completed.\n');
    console.log('Next:');
    console.log('  1. Deploy backend and frontend together. The rename is not backward');
    console.log('     compatible - the old frontend calls /api/employees, which is gone.');
    console.log('  2. Restart the app so Mongoose rebuilds the indexes the migration dropped.');
    console.log('  3. Have users re-log in, or wait out the 10-minute auth cache, before');
    console.log('     judging whether the new permissions took effect.');
  } else {
    console.log('Dry run complete. Re-run with --apply to execute.\n');
    console.log('Reminder: stop the application first.');
  }
  line('=');
}

main();
