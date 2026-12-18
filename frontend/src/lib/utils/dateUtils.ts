/**
 * Older date helpers, kept for existing imports. They delegate to
 * `@/lib/format`, which renders en-IN in the organisation's time zone; new
 * code should import from there directly.
 */
import {
  daysInclusive,
  formatDate as formatDateIN,
  formatDateTime as formatDateTimeIN,
  formatTime as formatTimeIN,
  todayInputValue,
  toDateInputValue,
  zonedInputToDate,
} from '@/lib/format';

export const formatDate = (date: string | Date) => formatDateIN(date);
export const formatTime = (date: string | Date) => formatTimeIN(date);
export const formatDateTime = (date: string | Date) => formatDateTimeIN(date);

/** Calendar days covered, inclusive of both ends, counted in the org zone. */
export const calculateDays = (start: string, end: string) => daysInclusive(start, end);

/** Whole hours between two instants. */
export const calculateHours = (start: string, end: string) =>
  Math.round((new Date(end).getTime() - new Date(start).getTime()) / (1000 * 60 * 60));

/** Whether an instant falls on today's date in the org zone. */
export const isToday = (date: string | Date) => toDateInputValue(date) === todayInputValue();

const addDays = (isoDate: string, days: number) => {
  // Noon keeps the arithmetic clear of any day boundary.
  const base = zonedInputToDate(isoDate, '12:00');
  if (!base) return isoDate;
  return toDateInputValue(new Date(base.getTime() + days * 86_400_000));
};

const weekdayOf = (isoDate: string) => {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};

/** Sunday of the current week in the org zone, "YYYY-MM-DD". */
export const getWeekStart = () => {
  const today = todayInputValue();
  return addDays(today, -weekdayOf(today));
};

/** The seven "YYYY-MM-DD" dates of the current week, Sunday first, in the org zone. */
export const getWeekDates = () => {
  const start = getWeekStart();
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
};

/** First day of the current month in the org zone, "YYYY-MM-DD". */
export const getMonthStart = () => `${todayInputValue().slice(0, 8)}01`;
