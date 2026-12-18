import mongoose, { Document, Schema } from 'mongoose';
import { logger } from '../utils/logger';

/**
 * Champion of the Month.
 *
 *   pending → approved → announced
 *   pending → rejected            (reason required)
 *
 * One live nomination per month: a REJECTED nomination does not count, so the
 * month can be nominated again after a rejection.
 */
export const CHAMPION_STATUSES = ['pending', 'approved', 'rejected', 'announced'] as const;
export type ChampionStatus = (typeof CHAMPION_STATUSES)[number];
export const LIVE_CHAMPION_STATUSES: ChampionStatus[] = ['pending', 'approved', 'announced'];

export interface IChampionOfMonth extends Document {
  teamMember: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  month: number;
  year: number;
  scores: {
    consistencyScore: number;
    qualityScore: number;
    punctualityScore: number;
    regularityScore: number;
    taskLoadScore: number;
    baseScore: number;
    improvementRate: number;
    compositeScore: number;
  };
  status: ChampionStatus;
  /** True when a reviewer chose the nominee rather than taking the top eligible score. */
  manualNomination?: boolean;
  nominationNote?: string;
  nominatedBy: mongoose.Types.ObjectId;
  nominatedAt: Date;
  reviewedBy?: mongoose.Types.ObjectId;
  reviewedAt?: Date;
  rejectionReason?: string;
  announcedAt?: Date;
  announcedBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const championSchema = new Schema<IChampionOfMonth>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  month: { type: Number, required: true, min: 1, max: 12 },
  year: { type: Number, required: true, min: 2000, max: 2200 },
  scores: {
    consistencyScore: { type: Number, default: 0 },
    qualityScore: { type: Number, default: 0 },
    punctualityScore: { type: Number, default: 0 },
    regularityScore: { type: Number, default: 0 },
    taskLoadScore: { type: Number, default: 0 },
    baseScore: { type: Number, default: 0 },
    improvementRate: { type: Number, default: 0 },
    compositeScore: { type: Number, default: 0 },
  },
  status: { type: String, enum: CHAMPION_STATUSES, default: 'pending', index: true },
  manualNomination: { type: Boolean, default: false },
  nominationNote: { type: String, trim: true, maxlength: 1000 },
  nominatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  nominatedAt: { type: Date, default: Date.now },
  reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: Date,
  rejectionReason: { type: String, trim: true, maxlength: 1000 },
  announcedAt: Date,
  announcedBy: { type: Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

export const LIVE_NOMINATION_INDEX = 'one_live_champion_per_month';

championSchema.index(
  { year: 1, month: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: LIVE_CHAMPION_STATUSES } },
    name: LIVE_NOMINATION_INDEX,
  },
);
championSchema.index({ year: -1, month: -1 });

const ChampionOfMonth = mongoose.model<IChampionOfMonth>('ChampionOfMonth', championSchema);

/**
 * The collection used to carry a plain unique index on {month, year}, which made
 * a rejected nomination block its month for good. Drop it if it is still there
 * and make sure the partial index exists. Runs once per process, on first use.
 */
let indexesChecked: Promise<void> | null = null;
export function ensureChampionIndexes(): Promise<void> {
  if (!indexesChecked) {
    indexesChecked = (async () => {
      try {
        const indexes = await ChampionOfMonth.collection.indexes();
        for (const index of indexes) {
          const keys = Object.keys(index.key ?? {});
          const isLegacy = index.unique
            && !index.partialFilterExpression
            && keys.length === 2
            && keys.includes('month')
            && keys.includes('year');
          if (isLegacy && index.name) {
            await ChampionOfMonth.collection.dropIndex(index.name);
            logger.info(`ChampionOfMonth: dropped legacy unique index ${index.name}`);
          }
        }
        await ChampionOfMonth.createIndexes();
      } catch (error) {
        indexesChecked = null;
        logger.warn(`ChampionOfMonth index check failed: ${(error as Error)?.message}`);
      }
    })();
  }
  return indexesChecked;
}

export default ChampionOfMonth;
