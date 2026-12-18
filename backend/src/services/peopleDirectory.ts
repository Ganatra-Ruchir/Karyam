import { Request, Response } from 'express';
import User from '../models/User';
import { isRoot } from '../utils/authorization';
import { searchRegex } from '../utils/textSafety';
import { logger } from '../utils/logger';

export interface PersonOption {
  _id: string;
  name: string;
  email: string;
}

const MAX_RESULTS = 50;

/**
 * Colleagues a member can invite to a meeting or start a conversation with.
 *
 * Deliberately narrow: active accounts only, and only id, name and email — the
 * shape a picker needs, not a user directory. Root is a system account and is
 * never offered to anyone but root.
 */
export async function searchPeople(
  caller: { _id?: unknown; role?: string } | undefined,
  search: unknown,
  limit: unknown,
): Promise<PersonOption[]> {
  const filter: Record<string, unknown> = { status: 'active' };
  if (!isRoot(caller as any)) filter.role = { $ne: 'root' };

  const pattern = searchRegex(search);
  if (pattern) filter.$or = [{ name: pattern }, { email: pattern }];

  const parsed = Number.parseInt(String(limit ?? ''), 10);
  const pageSize = Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, MAX_RESULTS) : 20;

  const rows = await User.find(filter)
    .select('_id name email')
    .sort({ name: 1 })
    .limit(pageSize)
    .lean<Array<{ _id: unknown; name?: string; email?: string }>>();

  return rows.map((u) => ({ _id: String(u._id), name: u.name ?? '', email: u.email ?? '' }));
}

/** `GET …/people?search=&limit=` for any signed-in member. */
export const peoplePickerHandler = async (req: Request, res: Response) => {
  try {
    const people = await searchPeople((req as any).user, req.query.search, req.query.limit);
    res.json({ success: true, data: people });
  } catch (error) {
    logger.error(`People picker failed: ${(error as Error)?.message}`);
    res.status(500).json({ success: false, message: 'Could not load people' });
  }
};
