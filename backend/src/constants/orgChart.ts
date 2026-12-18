/**
 * How the organisation chart's reporting lines are worked out.
 *
 * The chart used to read `TeamMember.manager` and nothing else. That field is
 * frequently empty: an organisation can express its whole structure as Teams —
 * a named group with a manager and members — and never fill it in. Every person
 * then came back as a root, and the Org Chart rendered a flat row of
 * disconnected cards. The section existed; it simply had no tree to draw, which
 * is what "the organisation charts are missing" describes.
 *
 * So two sources, in order of authority:
 *
 *   1. `TeamMember.manager` — a reporting line somebody recorded deliberately.
 *   2. The manager of a team the person belongs to — inferred, and marked as
 *      inferred so nobody reads it as a stated line.
 *
 * Pure, and separate from the queries that feed it, so the rules can be
 * exercised without standing up a database.
 */

export type ReportingLineSource = 'reporting' | 'team';

export interface ChartMemberInput {
  id: string;
  /** `TeamMember.manager`, when one is recorded. */
  managerId?: string | null;
}

export interface ChartTeamInput {
  managerId?: string | null;
  memberIds: string[];
}

export interface ResolvedLine {
  managerId: string | null;
  via: ReportingLineSource | null;
}

/**
 * Reporting lines for every member, keyed by id.
 *
 * A manager outside the given set is dropped rather than pointed at, so the
 * node renders as a root instead of disappearing into a dangling reference.
 * Nobody reports to themselves, and a person placed by one team is not moved by
 * another — one line each.
 */
export const resolveReportingLines = (
  members: ChartMemberInput[],
  teams: ChartTeamInput[],
): Map<string, ResolvedLine> => {
  const present = new Set(members.map(m => m.id));
  const lines = new Map<string, ResolvedLine>();

  // Recorded lines first: they are what somebody actually stated.
  for (const member of members) {
    const managerId = member.managerId ? String(member.managerId) : null;
    if (managerId && managerId !== member.id && present.has(managerId)) {
      lines.set(member.id, { managerId, via: 'reporting' });
    }
  }

  // Team membership fills the gaps, and only the gaps.
  for (const team of teams) {
    const managerId = team.managerId ? String(team.managerId) : null;
    if (!managerId || !present.has(managerId)) continue;

    for (const raw of team.memberIds ?? []) {
      const memberId = String(raw);
      if (memberId === managerId || !present.has(memberId) || lines.has(memberId)) continue;
      lines.set(memberId, { managerId, via: 'team' });
    }
  }

  return lines;
};

/**
 * Would making `childId` report to `managerId` close a loop?
 *
 * A cycle leaves everyone caught in it with no root, so they drop out of the
 * chart altogether rather than merely rendering in the wrong place.
 */
export const wouldCycle = (
  childId: string,
  managerId: string,
  parentOf: Map<string, string>,
): boolean => {
  const seen = new Set<string>([childId]);
  let cursor: string | undefined = managerId;
  while (cursor) {
    if (seen.has(cursor)) return true;
    seen.add(cursor);
    cursor = parentOf.get(cursor);
  }
  return false;
};

/**
 * Apply the lines, breaking any cycle by cutting its edge.
 *
 * The person becomes a root — visible, and fixable by whoever owns the data —
 * rather than vanishing.
 */
export const applyReportingLines = (
  members: ChartMemberInput[],
  lines: Map<string, ResolvedLine>,
): Map<string, ResolvedLine> => {
  const applied = new Map<string, ResolvedLine>();
  const parentOf = new Map<string, string>();

  for (const member of members) {
    const line = lines.get(member.id);
    if (!line?.managerId || wouldCycle(member.id, line.managerId, parentOf)) {
      applied.set(member.id, { managerId: null, via: null });
      continue;
    }
    applied.set(member.id, line);
    parentOf.set(member.id, line.managerId);
  }

  return applied;
};

/**
 * Does anything connect anybody?
 *
 * Every node a root means no reporting lines and no teams to infer them from.
 * The chart says so rather than drawing a row of disconnected cards and leaving
 * the reader to work out that it is not a chart.
 */
export const hasKnownHierarchy = (total: number, rootCount: number): boolean =>
  total > 0 && rootCount < total;
