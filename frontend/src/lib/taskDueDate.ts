/**
 * When a task is actually due, and when it is genuinely late.
 *
 * Every task form uses `<input type="date">`, so a due date is a calendar day
 * and is stored as that day's UTC midnight. Two things follow, and both were
 * being got wrong:
 *
 *   1. A day is not missed until it is over. Comparing `now > dueDate` made a
 *      task overdue from the first instant of the day it was due, so a task due
 *      tomorrow could already read as delayed.
 *   2. The stored value must be read back as the UTC day it was written as.
 *      Reading it through the local calendar (`new Date(v).setHours(0,0,0,0)`)
 *      shifts the day by one for any viewer behind UTC — "due tomorrow" showed
 *      as "due today" in the Americas.
 *
 * Shared rather than repeated: the same rule drives the board, the counters, the
 * summary tiles and the project pages, and four copies of it would drift.
 */

/** The stored due date's calendar day, as a comparable day number. */
const dueDayNumber = (value: string | number | Date): number => {
  const date = new Date(value);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
};

/** Today, as the same kind of day number, in the viewer's own calendar. */
const todayDayNumber = (now: Date = new Date()): number =>
  Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());

/**
 * Whole days from today until the due date. Negative once it has passed,
 * `0` on the due date itself, `1` the day before.
 */
export const daysUntilDue = (value: string | number | Date, now?: Date): number =>
  Math.round((dueDayNumber(value) - todayDayNumber(now)) / 86_400_000);

/**
 * Is this task past its deadline?
 *
 * True only once the due day is behind us — the whole of the due date is still
 * time the assignee is entitled to.
 */
export const isTaskOverdue = (
  task: { status?: string; dueDate?: string | null },
  now?: Date,
): boolean => {
  if (!task.dueDate) return false;
  if (task.status === 'completed') return false;
  return daysUntilDue(task.dueDate, now) < 0;
};
