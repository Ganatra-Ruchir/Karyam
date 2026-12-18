/**
 * Scheduled and startup work for policies, contracts and service agreements.
 */
import cron from 'node-cron';
import PolicyAcknowledgment, { LEGACY_ACK_INDEX_NAME } from '../models/PolicyAcknowledgment';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import { DEFAULT_ORG_TIME_ZONE } from '../constants/workingHours';
import { runCrmExpirySweep } from '../services/crmExpiryService';
import { logger } from '../utils/logger';

/**
 * The acknowledgment index used to be unique over every row, so a member whose
 * signature was revoked could never sign the same version again. The schema
 * now declares a unique index over VALID rows only; the old one has the same
 * key pattern, which blocks the new one from being built until it is dropped.
 */
export const migratePolicyAcknowledgmentIndex = async (): Promise<void> => {
  try {
    const collection = PolicyAcknowledgment.collection;
    const indexes = await collection.indexes();
    if (indexes.some((index) => index.name === LEGACY_ACK_INDEX_NAME)) {
      await collection.dropIndex(LEGACY_ACK_INDEX_NAME);
      logger.info('[PolicyJobs] Dropped the legacy policy acknowledgment unique index');
    }
    await PolicyAcknowledgment.createIndexes();
  } catch (error) {
    logger.error('[PolicyJobs] Policy acknowledgment index migration failed', { error: (error as Error)?.message });
  }
};

const sweepSafely = async (): Promise<void> => {
  try {
    await runCrmExpirySweep();
  } catch (error) {
    logger.error('[CrmJobs] Contract/agreement expiry sweep failed', { error: (error as Error)?.message });
  }
};

/**
 * Daily at 06:30 organisation time: expire ended contracts and service
 * agreements and flag renewals coming due. Also runs once shortly after
 * startup so a deploy or restart over the scheduled time does not skip a day;
 * the sweep is idempotent.
 */
const scheduleCrmExpiry = async (): Promise<void> => {
  let timezone = DEFAULT_ORG_TIME_ZONE;
  try {
    timezone = await resolveOrgTimeZone();
  } catch (error) {
    logger.warn('[CrmJobs] Using the default time zone for the expiry sweep', { error: (error as Error)?.message });
  }
  cron.schedule('30 6 * * *', () => { void sweepSafely(); }, { timezone });
  setTimeout(() => { void sweepSafely(); }, 60_000).unref();
};

export function startPolicyCrmJobs(): void {
  void migratePolicyAcknowledgmentIndex();
  void scheduleCrmExpiry();
}
