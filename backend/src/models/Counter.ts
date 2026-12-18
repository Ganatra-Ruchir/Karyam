import mongoose, { Schema } from 'mongoose';

/**
 * Atomic counters for generating sequential business IDs (e.g. TM-0001).
 * Use Counter.nextValue('teamMemberId') instead of `findOne().sort()` + `+1`
 * to avoid race conditions under concurrent writes.
 */
const counterSchema = new Schema(
  {
    _id: { type: String, required: true }, // counter name, e.g. "teamMemberId"
    seq: { type: Number, required: true, default: 0 },
  },
  { collection: 'counters', versionKey: false },
);

const CounterModel = mongoose.model('Counter', counterSchema);

export async function nextSequence(name: string): Promise<number> {
  const doc = await CounterModel.findByIdAndUpdate(
    name,
    { $inc: { seq: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  ).lean();
  return (doc as any).seq as number;
}

export default CounterModel;
