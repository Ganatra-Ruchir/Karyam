// Shared safety gate for destructive scripts (data wipes, demo seeding, credential resets).
//
// The Docker image ships this directory so migrations can be run from the Railway
// console. That also puts the wipe/seed scripts one typo away from the live
// database, so in production they refuse to run unless explicitly overridden.
if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DESTRUCTIVE_SCRIPTS !== 'yes') {
  console.error(
    '❌ Refusing to run a destructive script with NODE_ENV=production.\n' +
      '   If you really mean it, set ALLOW_DESTRUCTIVE_SCRIPTS=yes for this one invocation.'
  );
  process.exit(1);
}
