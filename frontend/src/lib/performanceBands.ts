/**
 * How a performance score is described to whoever is reading it.
 *
 * Everyone sees the band. The underlying percentage is an extra, shown only to
 * holders of `view_team_member_performance_metrics` — a number invites people to
 * compare each other down to the point, which is not what these scores are for,
 * while the band still tells you where you stand.
 *
 * Every metric starts the period at 100 and loses ground against real evidence,
 * so "Excellent" is the resting state of someone with nothing yet measured, not
 * a claim about work nobody has looked at.
 */

/**
 * The score a clean record carries, matching the server's `BASELINE_SCORE`.
 *
 * Every metric starts the period here and is deducted from against real
 * evidence, so an absent figure means "nothing measured against this person",
 * which is the baseline — not zero, and not a dash. A dash reads as a fault in
 * the page; zero reads as the worst possible result. Both were wrong for
 * somebody who simply has not done anything yet.
 */
export const BASELINE_SCORE = 100;

/**
 * A score to display, given what the server sent. Absent means the baseline.
 *
 * Every surface that shows one of these figures goes through this, so no
 * component can quietly invent its own answer for "no data".
 */
export function resolveScore(value: number | null | undefined): number {
  return value === null || value === undefined || Number.isNaN(value)
    ? BASELINE_SCORE
    : value;
}

export interface Band {
  label: string;
  /** Maps onto the existing semantic token classes. */
  tone: 'success' | 'warning' | 'error' | 'muted';
}

const SCORE_BANDS: Array<{ min: number; band: Band }> = [
  { min: 90, band: { label: 'Excellent', tone: 'success' } },
  { min: 75, band: { label: 'Good', tone: 'success' } },
  { min: 60, band: { label: 'Fairly good', tone: 'warning' } },
  { min: 40, band: { label: 'Needs attention', tone: 'warning' } },
  { min: 0, band: { label: 'Needs improvement', tone: 'error' } },
];

export function scoreBand(value: number | null | undefined): Band {
  // An absent score is the baseline, not an unknown. See resolveScore.
  const score = resolveScore(value);
  return SCORE_BANDS.find(b => score >= b.min)!.band;
}

/**
 * Improvement is a month-over-month delta capped at ±5, so the meaningful
 * distinction is direction and whether the movement is worth remarking on —
 * a tenth of a point either way is noise.
 */
export function improvementBand(value: number | null | undefined): Band {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return { label: 'No previous period', tone: 'muted' };
  }
  if (value >= 2) return { label: 'Improving strongly', tone: 'success' };
  if (value > 0.4) return { label: 'Improving', tone: 'success' };
  if (value >= -0.4) return { label: 'Steady', tone: 'muted' };
  if (value > -2) return { label: 'Slipping', tone: 'warning' };
  return { label: 'Slipping sharply', tone: 'error' };
}

export const TONE_TEXT_CLASS: Record<Band['tone'], string> = {
  success: 'text-success',
  warning: 'text-warning',
  error: 'text-error',
  muted: 'text-muted-foreground',
};

/** Signed, to one decimal: +3.5, -1.2, 0.0. */
export function formatImprovement(value: number): string {
  return `${value > 0 ? '+' : ''}${value.toFixed(1)}%`;
}

/**
 * Whole days a task is past its due date, counted on calendar days rather than
 * elapsed hours so something due yesterday afternoon reads as "1 day overdue"
 * this morning rather than "0".
 */
export function daysOverdue(dueDate: string | Date, now: Date = new Date()): number {
  const due = new Date(dueDate);
  if (Number.isNaN(due.getTime())) return 0;
  const dueDay = Date.UTC(due.getFullYear(), due.getMonth(), due.getDate());
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.round((today - dueDay) / 86_400_000));
}

export function formatDaysOverdue(dueDate: string | Date, now?: Date): string {
  const days = daysOverdue(dueDate, now);
  if (days <= 0) return 'Due today';
  return days === 1 ? '1 day overdue' : `${days} days overdue`;
}
