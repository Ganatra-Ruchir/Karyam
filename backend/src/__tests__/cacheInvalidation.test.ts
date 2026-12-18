/**
 * The team-member list and detail caches were keyed `team members:` / `team
 * member:<id>` while every write invalidated the prefixes `teamMembers` /
 * `teamMember:<id>`. invalidateCache is a prefix scan, so nothing ever matched
 * and stale rows survived for the full TTL. These pin the two prefixes together.
 */
import { getCachedResult, invalidateCache } from '../utils/cache';

const listKey = (page: number) => `teamMembers:list:{}:${page}:20:all`;
const detailKey = (id: string) => `teamMember:${id}:all`;

describe('team member cache invalidation', () => {
  afterEach(async () => {
    await invalidateCache('*');
  });

  it('clears list entries when a write invalidates the "teamMembers" prefix', async () => {
    const query = jest.fn().mockResolvedValueOnce('first').mockResolvedValueOnce('second');

    expect(await getCachedResult(listKey(1), query, 300)).toBe('first');
    // Served from cache — the query must not run again.
    expect(await getCachedResult(listKey(1), query, 300)).toBe('first');
    expect(query).toHaveBeenCalledTimes(1);

    await invalidateCache('teamMembers');

    expect(await getCachedResult(listKey(1), query, 300)).toBe('second');
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('clears a detail entry when a write invalidates that record', async () => {
    const id = '507f1f77bcf86cd799439011';
    const query = jest.fn().mockResolvedValueOnce('before').mockResolvedValueOnce('after');

    expect(await getCachedResult(detailKey(id), query, 300)).toBe('before');
    await invalidateCache(`teamMember:${id}`);
    expect(await getCachedResult(detailKey(id), query, 300)).toBe('after');
  });

  it('does not let a single-record invalidation wipe the whole list cache', async () => {
    const listQuery = jest.fn().mockResolvedValue('list');
    await getCachedResult(listKey(1), listQuery, 300);

    // `teamMember:<id>` must not be a prefix of `teamMembers:list:...`.
    await invalidateCache('teamMember:507f1f77bcf86cd799439011');

    await getCachedResult(listKey(1), listQuery, 300);
    expect(listQuery).toHaveBeenCalledTimes(1);
  });
});
