/**
 * The organisation chart's reporting lines.
 *
 * The reported defect is the second case here: an organisation whose structure
 * lives entirely in Teams saw every person come back as a root, so the Org Chart
 * drew a flat row of disconnected cards. The section rendered — it had no tree.
 */
import {
  applyReportingLines,
  hasKnownHierarchy,
  resolveReportingLines,
  wouldCycle,
} from '../constants/orgChart';

const members = (...ids: Array<[string, string | null]>) =>
  ids.map(([id, managerId]) => ({ id, managerId }));

describe('resolveReportingLines', () => {
  it('uses a recorded manager', () => {
    const lines = resolveReportingLines(members(['a', null], ['b', 'a']), []);
    expect(lines.get('b')).toEqual({ managerId: 'a', via: 'reporting' });
  });

  it('falls back to the manager of the team a person is in', () => {
    // The live defect: no manager recorded anywhere, structure held as teams.
    const lines = resolveReportingLines(
      members(['boss', null], ['x', null], ['y', null]),
      [{ managerId: 'boss', memberIds: ['x', 'y'] }],
    );
    expect(lines.get('x')).toEqual({ managerId: 'boss', via: 'team' });
    expect(lines.get('y')).toEqual({ managerId: 'boss', via: 'team' });
  });

  it('prefers the recorded manager over the team it could infer', () => {
    const lines = resolveReportingLines(
      members(['boss', null], ['lead', null], ['x', 'lead']),
      [{ managerId: 'boss', memberIds: ['x'] }],
    );
    expect(lines.get('x')).toEqual({ managerId: 'lead', via: 'reporting' });
  });

  it('does not make a manager report to themselves through their own team', () => {
    const lines = resolveReportingLines(
      members(['boss', null], ['x', null]),
      [{ managerId: 'boss', memberIds: ['boss', 'x'] }],
    );
    expect(lines.has('boss')).toBe(false);
  });

  it('keeps one line per person when they sit in two teams', () => {
    const lines = resolveReportingLines(
      members(['m1', null], ['m2', null], ['x', null]),
      [
        { managerId: 'm1', memberIds: ['x'] },
        { managerId: 'm2', memberIds: ['x'] },
      ],
    );
    expect(lines.get('x')).toEqual({ managerId: 'm1', via: 'team' });
  });

  it('drops a manager who is not in the returned set', () => {
    // Dangling reference — the node renders as a root rather than disappearing.
    const lines = resolveReportingLines(members(['x', 'someone-not-here']), []);
    expect(lines.has('x')).toBe(false);
  });

  it('ignores a team whose manager is not in the set', () => {
    const lines = resolveReportingLines(members(['x', null]), [
      { managerId: 'gone', memberIds: ['x'] },
    ]);
    expect(lines.has('x')).toBe(false);
  });
});

describe('wouldCycle', () => {
  it('is false for an ordinary line', () => {
    expect(wouldCycle('c', 'b', new Map([['b', 'a']]))).toBe(false);
  });

  it('catches a two-person loop', () => {
    expect(wouldCycle('a', 'b', new Map([['b', 'a']]))).toBe(true);
  });

  it('catches a longer loop', () => {
    expect(wouldCycle('a', 'c', new Map([['c', 'b'], ['b', 'a']]))).toBe(true);
  });
});

describe('applyReportingLines', () => {
  it('keeps sound lines intact', () => {
    const rows = members(['a', null], ['b', 'a']);
    const applied = applyReportingLines(rows, resolveReportingLines(rows, []));
    expect(applied.get('b')).toEqual({ managerId: 'a', via: 'reporting' });
    expect(applied.get('a')).toEqual({ managerId: null, via: null });
  });

  it('cuts a cycle rather than losing the people caught in it', () => {
    const rows = members(['a', 'b'], ['b', 'a']);
    const applied = applyReportingLines(rows, resolveReportingLines(rows, []));
    // One of them becomes a root; both are still present and still rendered.
    expect(applied.size).toBe(2);
    expect([...applied.values()].filter(l => l.managerId === null)).toHaveLength(1);
  });
});

describe('hasKnownHierarchy', () => {
  it('is false when everybody is a root — nothing connects anybody', () => {
    expect(hasKnownHierarchy(8, 8)).toBe(false);
  });

  it('is true once anything reports to anything', () => {
    expect(hasKnownHierarchy(8, 1)).toBe(true);
  });

  it('is false for an empty organisation', () => {
    expect(hasKnownHierarchy(0, 0)).toBe(false);
  });
});
