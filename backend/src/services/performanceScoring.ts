/**
 * The evidence behind the scorecard and Champion of the Month figures.
 *
 * Both screens score the same things — work finished, work missed, delivery
 * against deadline, reviewer ratings and attendance — so the queries live here
 * once. The arithmetic that turns evidence into a percentage stays with each
 * caller (constants/performanceScores for the scorecard, the weighted points in
 * championController), but what counts as evidence is decided in one place.
 *
 * Every window is a calendar period in the organisation's time zone. A month
 * read in the server's zone starts at 05:30 IST on a UTC host, so the first
 * morning's work landed in the previous month.
 */
import mongoose from 'mongoose';
import Task from '../models/Task';
import TaskFeedback from '../models/TaskFeedback';
import Attendance from '../models/Attendance';
import Holiday from '../models/Holiday';
import Leave from '../models/Leave';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import {
  countDaysPresent,
  countExpectedDays,
  zonedDayStart,
  zonedDayStartInstant,
  zonedParts,
} from '../constants/workingHours';
import { isPastDue } from '../constants/taskRules';

export interface ScoreWindow {
  /** First instant of the period in the org zone. */
  start: Date;
  /** Last instant of the period in the org zone. */
  end: Date;
  /** UTC-midnight key of the first calendar day — how dates are stored. */
  dayFrom: Date;
  /** UTC-midnight key of the day AFTER the last calendar day (exclusive bound). */
  dayToExclusive: Date;
  timeZone: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const utcDay = (year: number, monthIndex: number, day: number): Date => new Date(Date.UTC(year, monthIndex, day));

function windowFromDays(dayFrom: Date, dayToExclusive: Date, timeZone: string): ScoreWindow {
  const start = zonedDayStartInstant(dayFrom, timeZone);
  const end = new Date(zonedDayStartInstant(dayToExclusive, timeZone).getTime() - 1);
  return { start, end, dayFrom, dayToExclusive, timeZone };
}

/** A calendar month (1-12) in the organisation's zone. */
export async function monthWindow(year: number, month: number): Promise<ScoreWindow> {
  const timeZone = await resolveOrgTimeZone();
  return windowFromDays(utcDay(year, month - 1, 1), utcDay(year, month, 1), timeZone);
}

/** A calendar year in the organisation's zone. */
export async function yearWindow(year: number): Promise<ScoreWindow> {
  const timeZone = await resolveOrgTimeZone();
  return windowFromDays(utcDay(year, 0, 1), utcDay(year + 1, 0, 1), timeZone);
}

/** An arbitrary [start, end] instant range, widened to whole org-zone days. */
export async function windowForRange(start: Date, end: Date): Promise<ScoreWindow> {
  const timeZone = await resolveOrgTimeZone();
  const dayFrom = zonedDayStart(start, timeZone);
  const dayToExclusive = new Date(zonedDayStart(end, timeZone).getTime() + DAY_MS);
  return windowFromDays(dayFrom, dayToExclusive, timeZone);
}

/** Today's year and month (1-12) in the organisation's zone. */
export async function currentYearMonth(): Promise<{ year: number; month: number }> {
  const timeZone = await resolveOrgTimeZone();
  const { year, month } = zonedParts(new Date(), timeZone);
  return { year, month };
}

export interface ScoredTask {
  _id: mongoose.Types.ObjectId;
  priority?: string;
  dueDate?: Date | null;
  status?: string;
  completedAt?: Date | null;
  createdAt?: Date;
  review?: { decision?: string; rating?: number; reviewedBy?: unknown } | null;
}

export interface TaskEvidence {
  /** Tasks that belong to this period: created, due or completed inside it. */
  inPlay: ScoredTask[];
  /** Accepted as done inside the period. */
  completed: ScoredTask[];
  /** Not done by their deadline, where the deadline fell by the end of the period (or now). */
  missed: ScoredTask[];
  /** Completed tasks that had a deadline — the only ones punctuality can judge. */
  completedWithDeadline: ScoredTask[];
  /** Completed after their deadline. */
  late: ScoredTask[];
}

/**
 * The period's task evidence for one assignee.
 *
 * "In play" is wider than "created in the period": work created last month and
 * finished this month is this month's achievement, and work due this month is
 * this month's obligation. Counting completions against creations alone is what
 * produced consistency figures of several hundred percent.
 */
export async function taskEvidence(userId: mongoose.Types.ObjectId, window: ScoreWindow): Promise<TaskEvidence> {
  const { start, end, dayFrom, dayToExclusive, timeZone } = window;
  const tasks = await Task.find({
    assignedTo: userId,
    createdAt: { $lte: end },
    $or: [
      { createdAt: { $gte: start, $lte: end } },
      { completedAt: { $gte: start, $lte: end } },
      { dueDate: { $gte: dayFrom, $lt: dayToExclusive } },
    ],
  })
    .select('priority dueDate status completedAt createdAt review')
    .lean<ScoredTask[]>();

  const now = new Date();
  const judgedAt = now < end ? now : end;

  // Finished before the period began: neither achievement nor obligation here.
  const inPlay = tasks.filter((t) => !(t.status === 'completed' && t.completedAt && new Date(t.completedAt) < start));

  const completedInWindow = (t: ScoredTask) =>
    t.status === 'completed' && !!t.completedAt && new Date(t.completedAt) >= start && new Date(t.completedAt) <= end;

  const completed = inPlay.filter(completedInWindow);
  // A task without a due date is never late and never missed.
  const missed = inPlay.filter((t) => !completedInWindow(t) && isPastDue(t.dueDate ?? null, timeZone, judgedAt));
  const completedWithDeadline = completed.filter((t) => !!t.dueDate);
  const late = completedWithDeadline.filter((t) =>
    isPastDue(t.dueDate ?? null, timeZone, new Date(t.completedAt as Date)),
  );

  return { inPlay, completed, missed, completedWithDeadline, late };
}

/**
 * Quality evidence: one rating per completed task, given by its reviewer.
 *
 * Only a completion rating from someone other than the assignee counts. The
 * assignee's own rating of the collaboration, and "periodic" feedback anyone can
 * leave repeatedly, said nothing about the quality of the work and let people
 * raise their own score.
 */
export async function reviewerRatings(userId: mongoose.Types.ObjectId, completed: ScoredTask[]): Promise<number[]> {
  if (completed.length === 0) return [];
  const ids = completed.map((t) => t._id);
  const feedback = await TaskFeedback.find({
    taskId: { $in: ids },
    type: 'completion',
    authorRole: 'reviewer',
    userId: { $ne: userId },
  })
    .select('taskId rating createdAt')
    .sort({ createdAt: 1 })
    .lean();

  const byTask = new Map<string, number>();
  for (const f of feedback) byTask.set(String(f.taskId), f.rating);

  // Fall back to the decision recorded on the task when no feedback row exists.
  for (const t of completed) {
    const key = String(t._id);
    if (byTask.has(key)) continue;
    const review = t.review;
    if (
      review?.decision === 'approved'
      && typeof review.rating === 'number'
      && review.reviewedBy
      && String(review.reviewedBy) !== String(userId)
    ) {
      byTask.set(key, review.rating);
    }
  }
  return [...byTask.values()];
}

export interface AttendanceEvidence {
  /** Weighted days present (a half day counts half). */
  present: number;
  /** Working days that have passed in the period, after joining, net of holidays and approved leave. */
  expected: number;
}

/**
 * Attendance evidence for one member.
 *
 * Measured against the working days that have passed — not against the days
 * that happen to have a record. A day with no record at all is the plainest
 * absence there is, and dividing by records only ignored it.
 */
export async function attendanceEvidence(
  teamMemberId: mongoose.Types.ObjectId,
  window: ScoreWindow,
  hireDate?: Date | null,
): Promise<AttendanceEvidence> {
  const { dayFrom, dayToExclusive, timeZone } = window;

  const records = await Attendance.find({
    teamMember: teamMemberId,
    date: { $gte: dayFrom, $lt: dayToExclusive },
  })
    .select('status date')
    .lean();

  // Today is still in progress; it only counts once the member has come in.
  const today = zonedDayStart(new Date(), timeZone);
  const lastFullDay = new Date(Math.min(dayToExclusive.getTime(), today.getTime()) - DAY_MS);

  let countFrom = dayFrom;
  if (hireDate) {
    const joined = zonedDayStart(new Date(hireDate), timeZone);
    if (joined > countFrom) countFrom = joined;
  }

  let expected = 0;
  if (countFrom <= lastFullDay) {
    const [holidays, leaves] = await Promise.all([
      Holiday.find({ date: { $gte: dayFrom, $lt: dayToExclusive }, isActive: { $ne: false }, type: 'public' })
        .select('date')
        .lean(),
      Leave.find({
        teamMember: teamMemberId,
        status: 'approved',
        startDate: { $lt: dayToExclusive },
        endDate: { $gte: dayFrom },
      })
        .select('startDate endDate')
        .lean(),
    ]);
    const key = (d: Date) => d.toISOString().slice(0, 10);
    // Holidays are pinned to UTC midnight, the same frame as the day keys.
    const holidayKeys = new Set(holidays.map((h) => key(new Date(h.date))));
    const leaveKeys = new Set<string>();
    for (const leave of leaves) {
      const from = new Date(Math.max(new Date(leave.startDate).getTime(), dayFrom.getTime()));
      const to = new Date(Math.min(new Date(leave.endDate).getTime(), dayToExclusive.getTime() - 1));
      for (let d = utcDay(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()); d <= to; d = new Date(d.getTime() + DAY_MS)) {
        leaveKeys.add(key(d));
      }
    }
    expected = countExpectedDays({ start: countFrom, lastDay: lastFullDay, holidayKeys, leaveKeys, excludeLeave: true });
  }

  // A record for today (or a worked weekend) is attendance the member has given.
  const extra = records.filter((r) => {
    const d = new Date(r.date);
    return d > lastFullDay || d < countFrom || [0, 6].includes(d.getUTCDay());
  });
  const present = countDaysPresent(records);
  expected += extra.filter((r) => r.status !== 'absent').length;

  return { present, expected };
}
