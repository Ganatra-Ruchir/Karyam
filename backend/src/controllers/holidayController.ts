import { Request, Response } from 'express';
import Holiday from '../models/Holiday';
import { parseDate } from '../utils/parseDate';
import { logger } from '../utils/logger';

const HOLIDAY_TYPES = ['public', 'optional', 'restricted', 'floating'] as const;
type HolidayType = (typeof HOLIDAY_TYPES)[number];

/**
 * Holidays are date-only values. They are stored at UTC midnight so the calendar
 * day never shifts with the server's timezone — the CSV export in holidayService
 * and the day-by-day maps in leaveController/sandwichRuleService already assume
 * this, as do all records created before this change.
 */
const toUtcMidnight = (date: Date): Date =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));

const parseYear = (input: unknown): number | null => {
  const year = Number(input);
  if (!Number.isInteger(year) || year < 1970 || year > 2200) return null;
  return year;
};

/** Fields a client may set directly; `year` is always derived from `date`. */
const OPTIONAL_FIELDS = [
  'departments',
  'locations',
  'offices',
  'region',
  'state',
  'country',
  'description',
  'maxFloatingSelections',
] as const;

export const createHoliday = async (req: Request, res: Response) => {
  try {
    const { name, date, type, isFloating, isActive } = req.body;

    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ message: 'Holiday name is required' });
    }

    const parsedDate = parseDate(date);
    if (!parsedDate) {
      return res.status(400).json({ message: 'A valid holiday date is required' });
    }

    if (type !== undefined && !HOLIDAY_TYPES.includes(type)) {
      return res.status(400).json({ message: `Holiday type must be one of: ${HOLIDAY_TYPES.join(', ')}` });
    }

    const holidayDate = toUtcMidnight(parsedDate);
    const holidayType: HolidayType = type ?? 'public';

    const payload: Record<string, unknown> = {
      name: name.trim(),
      date: holidayDate,
      type: holidayType,
      // Derived, never trusted from the client: `year` is required by the schema and
      // must always agree with `date`.
      year: holidayDate.getUTCFullYear(),
      isFloating: typeof isFloating === 'boolean' ? isFloating : holidayType === 'floating',
      isActive: typeof isActive === 'boolean' ? isActive : true,
    };

    for (const field of OPTIONAL_FIELDS) {
      if (req.body[field] !== undefined) payload[field] = req.body[field];
    }

    const holiday = await Holiday.create(payload);
    res.status(201).json(holiday);
  } catch (error: any) {
    logger.error('Error creating holiday', { error: error?.message });
    // A schema rejection is the caller's problem and its message is safe to echo;
    // anything else is ours. Reporting both as a bare 400 "Error creating holiday"
    // left the operator with no way to tell which, or what to change.
    if (error?.name === 'ValidationError') {
      return res.status(400).json({ message: error.message });
    }
    res.status(500).json({ message: 'Error creating holiday' });
  }
};

export const getAllHolidays = async (req: Request, res: Response) => {
  try {
    const { year, department } = req.query;
    const filter: any = {};

    if (year !== undefined && year !== '') {
      const parsedYear = parseYear(year);
      if (parsedYear === null) {
        return res.status(400).json({ message: 'Invalid year' });
      }
      // Half-open UTC range so the boundary days (Jan 1 / Dec 31) are never dropped.
      filter.date = {
        $gte: new Date(Date.UTC(parsedYear, 0, 1)),
        $lt: new Date(Date.UTC(parsedYear + 1, 0, 1))
      };
    }

    if (department) {
      filter.$or = [
        { departments: department },
        { departments: { $exists: false } },
        { departments: { $size: 0 } }
      ];
    }

    const holidays = await Holiday.find(filter).sort({ date: 1 }).lean();
    res.json(holidays);
  } catch (error: any) {
    logger.error('Error fetching holidays', { error: error?.message });
    res.status(500).json({ message: 'Error fetching holidays' });
  }
};

export const updateHoliday = async (req: Request, res: Response) => {
  try {
    const { name, date, type, isFloating, isActive } = req.body;
    const update: Record<string, unknown> = {};

    if (name !== undefined) {
      if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ message: 'Holiday name is required' });
      }
      update.name = name.trim();
    }

    if (date !== undefined) {
      const parsedDate = parseDate(date);
      if (!parsedDate) {
        return res.status(400).json({ message: 'A valid holiday date is required' });
      }
      const holidayDate = toUtcMidnight(parsedDate);
      update.date = holidayDate;
      update.year = holidayDate.getUTCFullYear();
    }

    if (type !== undefined) {
      if (!HOLIDAY_TYPES.includes(type)) {
        return res.status(400).json({ message: `Holiday type must be one of: ${HOLIDAY_TYPES.join(', ')}` });
      }
      update.type = type;
      if (typeof isFloating !== 'boolean') update.isFloating = type === 'floating';
    }

    if (typeof isFloating === 'boolean') update.isFloating = isFloating;
    if (typeof isActive === 'boolean') update.isActive = isActive;

    for (const field of OPTIONAL_FIELDS) {
      if (req.body[field] !== undefined) update[field] = req.body[field];
    }

    const holiday = await Holiday.findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true });
    if (!holiday) return res.status(404).json({ message: 'Holiday not found' });
    res.json(holiday);
  } catch (error: any) {
    logger.error('Error updating holiday', { error: error?.message });
    res.status(400).json({ message: 'Error updating holiday' });
  }
};

export const deleteHoliday = async (req: Request, res: Response) => {
  try {
    const holiday = await Holiday.findByIdAndDelete(req.params.id);
    if (!holiday) return res.status(404).json({ message: 'Holiday not found' });
    res.json({ message: 'Holiday deleted successfully' });
  } catch (error: any) {
    logger.error('Error deleting holiday', { error: error?.message });
    res.status(500).json({ message: 'Error deleting holiday' });
  }
};
