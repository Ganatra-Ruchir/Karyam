/**
 * Regression cover for the attendance review path.
 *
 * `resolveAttendanceReview` populated 'employee', which is not a path on the
 * Attendance schema — the field is `teamMember`. Mongoose 7 throws
 * StrictPopulateError on an unknown path, and it threw *after* the transaction
 * had committed: the decision was written, the reviewer got a 500, and neither
 * the socket event nor the notification that follow it ever fired. Resolving a
 * review failed on every call, silently as far as the data was concerned.
 *
 * A schema-path assertion would not have caught it — only actually populating
 * does, because strictPopulate is what throws.
 */
import mongoose from 'mongoose';
import Attendance from '../models/Attendance';
// Imported for their side effect: populate resolves the referenced model by
// name, so an unregistered ref fails with MissingSchemaError — a different
// fault from the StrictPopulateError this file is about.
import '../models/TeamMember';
import '../models/User';
import '../models/Shift';

const newAttendance = () =>
  new Attendance({
    teamMember: new mongoose.Types.ObjectId(),
    date: new Date('2026-09-01T00:00:00Z'),
    checkIn: new Date('2026-09-01T04:45:00Z'),
  });

/**
 * A document with the ref fields left unset.
 *
 * strictPopulate validates the path name before any query is issued, so an
 * unset ref exercises exactly the check that was failing without needing a live
 * database — populating a *set* ref would try to query one and hang.
 */
const emptyAttendance = () => new Attendance({});

describe('Attendance populate paths', () => {
  it.each([
    'teamMember',
    'approvedBy',
    'reviewedBy',
    'shift',
  ])('accepts %s, which is a real path on the schema', async path => {
    await expect(emptyAttendance().populate(path, '_id')).resolves.toBeDefined();
  });

  it('rejects a path the schema does not have, which is how the bug surfaced', async () => {
    await expect(emptyAttendance().populate('employee', 'firstName')).rejects.toThrow(
      /Cannot populate path `employee`/,
    );
  });
});

describe('Attendance classification fields', () => {
  it('carries the check-in verdict the rules decide, so nothing re-derives it', () => {
    const doc = newAttendance();
    doc.set({ punctuality: 'late', startWindow: 'full_day', dayType: 'needs_review' });
    expect(doc.validateSync()).toBeUndefined();
    expect(doc.punctuality).toBe('late');
    expect(doc.startWindow).toBe('full_day');
    expect(doc.dayType).toBe('needs_review');
  });

  it('refuses a verdict outside the rules', () => {
    const doc = newAttendance();
    doc.set({ punctuality: 'whenever' });
    expect(doc.validateSync()?.errors?.punctuality).toBeDefined();
  });
});
