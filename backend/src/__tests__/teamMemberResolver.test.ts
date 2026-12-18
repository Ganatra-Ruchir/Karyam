/**
 * Establishing WHO is asking, before querying on it.
 *
 * This is the fix for the check-in fault that was reported three times as "only
 * one account can check in". Mongoose strips an undefined value out of a filter,
 * so `findOne({ userId: undefined })` is `findOne({})` — it matches the whole
 * collection and returns whichever record comes back first. Every caller in that
 * state resolves to the SAME team member; attendance is keyed on the team
 * member, so the first of them to check in takes the day and everybody else is
 * told it is already recorded.
 *
 * Nothing errors when that happens. The wrong record is simply returned, which
 * is why it survived three rounds of looking at the check-in code itself.
 */
import mongoose from 'mongoose';
import { normalizeActingUserId } from '../utils/teamMemberResolver';

describe('normalizeActingUserId', () => {
  const id = new mongoose.Types.ObjectId();

  it('accepts an ObjectId — how it arrives on a cache miss', () => {
    expect(String(normalizeActingUserId(id))).toBe(String(id));
  });

  it('accepts its string form — how it arrives from the Redis round-trip', () => {
    expect(String(normalizeActingUserId(String(id)))).toBe(String(id));
  });

  it('trims a padded string rather than refusing it', () => {
    expect(String(normalizeActingUserId(`  ${String(id)}  `))).toBe(String(id));
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['an empty string', ''],
    ['whitespace', '   '],
    ['a non-id string', 'not-an-object-id'],
    ['a number', 42],
    ['an operator object smuggled in from a query string', { $ne: null }],
    ['an array', ['507f1f77bcf86cd799439011']],
  ])('refuses %s', (_label, value) => {
    expect(normalizeActingUserId(value)).toBeNull();
  });
});

describe('why the guard exists', () => {
  // The behaviour being defended against, demonstrated against real Mongoose
  // rather than asserted. If this ever stops being true the guard is still
  // correct, but the reasoning above would need revisiting.
  const schema = new mongoose.Schema({ userId: mongoose.Schema.Types.ObjectId });
  const Model = mongoose.models.ResolverProbe ?? mongoose.model('ResolverProbe', schema);

  it('turns an undefined id into a filter that matches everybody', () => {
    expect(Model.findOne({ userId: undefined }).getFilter()).toEqual({});
  });

  it('keeps a null id, which matches every UNLINKED record — the same collision', () => {
    expect(Model.findOne({ userId: null }).getFilter()).toEqual({ userId: null });
  });

  it('keeps a real id, which is the only case that identifies one person', () => {
    const id = new mongoose.Types.ObjectId();
    expect(Model.findOne({ userId: id }).getFilter()).toEqual({ userId: id });
  });
});
