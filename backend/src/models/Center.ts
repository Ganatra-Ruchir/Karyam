import mongoose, { Document, Schema } from 'mongoose';

/**
 * A place where a project operates, and what it runs there.
 *
 * The organisation's real shape is Project → Centre → sub-units: a project like
 * a livelihoods programme runs in several localities, and each locality holds
 * some number of facilities of various kinds. Organization Setup had no concept
 * of this at all, which is why it did not describe the organisation.
 *
 * ## Why a centre is a place, not a facility type
 *
 * Read the other way round — a "salon" centre containing localities — the same
 * locality would appear once per facility type and its address would be stored
 * several times. Modelling the centre as the locality means an address is
 * written once and the facilities at it are a list, which is also how people
 * describe it: "Naroda has a community centre, a salon and two studios".
 *
 * ## Why sub-unit type is free text
 *
 * Community centres, salons and studios are one project's vocabulary. Another
 * project will have others, and an enum would mean a code change and a redeploy
 * every time the organisation opens a kind of place it has not run before.
 *
 * ## Counts
 *
 * A sub-unit row carries a count rather than being repeated, because that is how
 * the organisation states it ("2 studios at Naroda"). When individual facilities
 * need to be told apart — their own address, their own staff — they become their
 * own centres.
 */

export interface ISubUnit {
  /** What kind of place: "Community Centre", "Salon", "Studio". */
  type: string;
  /** How many of that kind at this centre. */
  count: number;
  notes?: string;
}

export interface ICenter extends Document {
  project: mongoose.Types.ObjectId;
  /** The locality: "Narol", "Naroda", "Memnagar", "Vastral". */
  name: string;
  code?: string;
  address?: string;
  city?: string;
  state?: string;
  country?: string;
  subUnits: ISubUnit[];
  isActive: boolean;
  createdBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const subUnitSchema = new Schema<ISubUnit>({
  type: { type: String, required: true, trim: true, maxlength: 100 },
  // At least one: a row recording none of something is the absence of the row.
  count: { type: Number, required: true, min: 1, default: 1 },
  notes: { type: String, trim: true, maxlength: 500 },
}, { _id: false });

const centerSchema = new Schema<ICenter>({
  project: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 150 },
  code: { type: String, trim: true, maxlength: 40 },
  address: { type: String, trim: true, maxlength: 500 },
  city: { type: String, trim: true, maxlength: 120 },
  state: { type: String, trim: true, maxlength: 120 },
  country: { type: String, trim: true, maxlength: 120 },
  subUnits: { type: [subUnitSchema], default: [] },
  isActive: { type: Boolean, default: true, index: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

/**
 * One centre of a given name per project. Two "Naroda" rows under one project
 * would split its facilities in half and make every count wrong; the same
 * locality under a *different* project is a separate centre, which is why the
 * key is the pair.
 */
centerSchema.index({ project: 1, name: 1 }, { unique: true });

export default mongoose.model<ICenter>('Center', centerSchema);
