/**
 * Atomic status transitions (gap audit theme 4).
 *
 * Read-check-save lets two concurrent requests both pass the "is it still
 * pending?" check and both write — double approvals, double refunds, a
 * rejection silently overwritten. A transition instead puts the expected
 * current state INTO the update filter, so exactly one request can win:
 *
 *   const updated = await transition(Leave, id, 'pending', { $set: { status: 'approved', approvedBy } });
 *   if (!updated) return res.status(409).json(TRANSITION_CONFLICT);
 *
 * Do any balance/money side-effects only after `transition` returns a document,
 * inside the same session when they touch other collections.
 */
import type { ClientSession, FilterQuery, Model, UpdateQuery } from 'mongoose';

export interface TransitionOptions<T> {
  /** Extra conditions that must also still hold (e.g. `{ 'approvalChain.1.status': 'pending' }`). */
  where?: FilterQuery<T>;
  session?: ClientSession;
  /** Field holding the state. Defaults to `status`. */
  field?: string;
}

export async function transition<T>(
  model: Model<T>,
  id: unknown,
  from: string | readonly string[],
  update: UpdateQuery<T>,
  options: TransitionOptions<T> = {},
): Promise<T | null> {
  const field = options.field ?? 'status';
  const states = typeof from === 'string' ? [from] : [...from];
  const filter = {
    _id: id,
    [field]: states.length === 1 ? states[0] : { $in: states },
    ...(options.where ?? {}),
  } as FilterQuery<T>;
  const updated = await model.findOneAndUpdate(filter, update, {
    new: true,
    runValidators: true,
    session: options.session,
  });
  return updated as T | null;
}

/** Standard response body when `transition` returns null. */
export const TRANSITION_CONFLICT = {
  message: 'This record has already moved on — refresh to see its current state.',
  code: 'STATE_CONFLICT',
} as const;
