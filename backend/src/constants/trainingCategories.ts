/**
 * The categories a training programme can be filed under.
 *
 * Served rather than duplicated in the client, for the same reason the leave
 * categories are: the form must offer exactly what the server will accept, and
 * two lists drift. Category was a free-text field, so the same subject was
 * entered a dozen ways and the category filter could not group anything.
 *
 * Existing values are NOT rejected — a programme created before this list stays
 * on whatever category it was given, and the form keeps that value selectable so
 * editing an old programme does not silently reclassify it.
 */

export interface TrainingCategoryOption {
  /** Stored on the programme as `category`. */
  key: string;
  label: string;
}

export const TRAINING_CATEGORIES: TrainingCategoryOption[] = [
  { key: 'technical', label: 'Technical Skills' },
  { key: 'leadership', label: 'Leadership & Management' },
  { key: 'compliance', label: 'Compliance & Policy' },
  { key: 'safety', label: 'Health & Safety' },
  { key: 'soft_skills', label: 'Communication & Soft Skills' },
  { key: 'product', label: 'Product & Domain' },
  { key: 'tools', label: 'Tools & Systems' },
  { key: 'onboarding', label: 'Onboarding' },
  { key: 'professional', label: 'Professional Development' },
];

export const isTrainingCategory = (value: unknown): boolean =>
  typeof value === 'string' && TRAINING_CATEGORIES.some(c => c.key === value);

/**
 * A programme's status, read from its dates.
 *
 * `status` is stored but nothing has ever advanced it: a programme was written
 * as `scheduled` at creation and stayed `scheduled` for ever, so "Active
 * Programs" counted programmes that finished months ago and never reflected one
 * that had actually started. Cancellation is the one status a human sets, so it
 * always wins.
 *
 * Dates are calendar days held at UTC midnight, and a programme runs to the end
 * of its last day — so the window is closed at both ends.
 */
export type TrainingProgramStatus = 'scheduled' | 'ongoing' | 'completed' | 'cancelled';

export const programStatusFor = (
  startDate: Date | string | null | undefined,
  endDate: Date | string | null | undefined,
  storedStatus: string | null | undefined,
  now: Date = new Date(),
): TrainingProgramStatus => {
  if (storedStatus === 'cancelled') return 'cancelled';
  if (!startDate || !endDate) return (storedStatus as TrainingProgramStatus) ?? 'scheduled';

  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const start = new Date(startDate).getTime();
  const end = new Date(endDate).getTime();

  if (today < start) return 'scheduled';
  if (today > end) return 'completed';
  return 'ongoing';
};
