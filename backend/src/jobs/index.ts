/**
 * Scheduled jobs added by the gap-audit work, one file per domain
 * (jobs/<domain>Jobs.ts exporting start<Domain>Jobs). Each domain adds its
 * import and call below; started once from server.ts after the DB connects.
 * The older jobs in utils/cronJobs.ts are unchanged.
 */
import { startPeopleJobs } from './peopleJobs';
import { startBackupJobs } from './backupJobs';
import { startWorkJobs } from './workJobs';
import { startPolicyCrmJobs } from './policyCrmJobs';
import { startTimeJobs } from './timeJobs';

export function startDomainJobs(): void {
  startPeopleJobs();
  startBackupJobs();
  startWorkJobs();
  startPolicyCrmJobs();
  startTimeJobs();
}
