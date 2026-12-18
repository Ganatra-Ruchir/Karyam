import api from './client';
import { storedDayKey, todayKey } from '@/lib/utils/orgTime';

/** Must stay in sync with `HOLIDAY_TYPES` in backend/src/controllers/holidayController.ts. */
export const HOLIDAY_TYPES = [
  { value: 'public', label: 'Public Holiday' },
  { value: 'optional', label: 'Optional Holiday' },
  { value: 'restricted', label: 'Restricted Holiday' },
  { value: 'floating', label: 'Floating Holiday' },
] as const;

export type HolidayType = (typeof HOLIDAY_TYPES)[number]['value'];

export interface Holiday {
  _id: string;
  name: string;
  date: string;
  type: HolidayType;
  /** Server-derived: true for `type: 'floating'` unless overridden explicitly. */
  isFloating?: boolean;
  isActive?: boolean;
  /** Empty means every department. */
  departments?: string[];
  /** Cities or states the holiday applies to; empty means everywhere. */
  locations?: string[];
  state?: string;
  country?: string;
  description?: string;
  /** Derived server-side from `date`; never sent by the client. */
  year: number;
  createdAt: string;
  updatedAt: string;
}

export interface HolidayInput {
  name: string;
  /** YYYY-MM-DD */
  date: string;
  type: HolidayType;
  departments?: string[];
  locations?: string[];
  state?: string;
  country?: string;
  description?: string;
  isActive?: boolean;
}

export interface HolidayCounts {
  total: number;
  public: number;
  optional: number;
  restricted: number;
  floating: number;
}

export const holidayAPI = {
  getAll: async (params?: { year?: number; department?: string }): Promise<Holiday[]> => {
    const response = await api.get('/holidays', { params });
    return Array.isArray(response.data) ? response.data : [];
  },

  create: async (holiday: HolidayInput): Promise<Holiday> => {
    const response = await api.post('/holidays', holiday);
    return response.data;
  },

  update: async (id: string, holiday: Partial<HolidayInput>): Promise<Holiday> => {
    const response = await api.put(`/holidays/${id}`, holiday);
    return response.data;
  },

  delete: async (id: string): Promise<void> => {
    await api.delete(`/holidays/${id}`);
  },

  /**
   * The next active holidays from today (on the organisation's calendar),
   * looking into next year as well, so January's holidays appear in December.
   */
  getUpcoming: async (limit: number = 5, timeZone?: string): Promise<Holiday[]> => {
    const today = todayKey(timeZone);
    const year = Number(today.slice(0, 4));
    const [thisYear, nextYear] = await Promise.all([
      holidayAPI.getAll({ year }),
      holidayAPI.getAll({ year: year + 1 }),
    ]);
    return [...thisYear, ...nextYear]
      .filter(h => h.isActive !== false && storedDayKey(h.date) >= today)
      .sort((a, b) => storedDayKey(a.date).localeCompare(storedDayKey(b.date)))
      .slice(0, limit);
  },

  getCount: async (year?: number, timeZone?: string): Promise<HolidayCounts> => {
    const holidays = (await holidayAPI.getAll({ year: year ?? Number(todayKey(timeZone).slice(0, 4)) }))
      .filter(h => h.isActive !== false);
    return {
      total: holidays.length,
      public: holidays.filter(h => h.type === 'public').length,
      optional: holidays.filter(h => h.type === 'optional').length,
      restricted: holidays.filter(h => h.type === 'restricted').length,
      floating: holidays.filter(h => h.type === 'floating').length,
    };
  },
};

export default holidayAPI;
