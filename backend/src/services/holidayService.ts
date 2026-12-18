import Holiday from '../models/Holiday';
import HolidaySelection from '../models/HolidaySelection';
import HolidaySwap from '../models/HolidaySwap';
import TeamMember from '../models/TeamMember';
import { parse } from 'csv-parse/sync';

export class HolidayService {
  static async getHolidaysByLocation(location: string, year: number) {
    return await Holiday.find({
      $or: [
        { locations: location },
        { locations: { $exists: false } },
        { locations: { $size: 0 } }
      ],
      year,
      isActive: true
    }).sort({ date: 1 });
  }

  static async getFloatingHolidays(year: number, department?: string) {
    const filter: any = {
      isFloating: true,
      year,
      isActive: true
    };

    if (department) {
      filter.$or = [
        { departments: department },
        { departments: { $exists: false } },
        { departments: { $size: 0 } }
      ];
    }

    return await Holiday.find(filter).sort({ date: 1 });
  }

  static async selectFloatingHoliday(teamMemberId: string, holidayId: string) {
    const teamMember = await TeamMember.findById(teamMemberId);
    if (!teamMember) throw new Error('Team Member not found');

    const holiday = await Holiday.findById(holidayId);
    if (!holiday || !holiday.isFloating) {
      throw new Error('Invalid floating holiday');
    }

    const year = holiday.year;
    const existingSelections = await HolidaySelection.countDocuments({
      teamMember: teamMemberId,
      year,
      status: { $in: ['selected', 'approved'] }
    });

    const maxSelections = holiday.maxFloatingSelections || 3;
    if (existingSelections >= maxSelections) {
      throw new Error(`Maximum ${maxSelections} floating holidays already selected`);
    }

    const selection = await HolidaySelection.create({
      teamMember: teamMemberId,
      holiday: holidayId,
      year,
      status: 'selected'
    });

    return selection;
  }

  static async requestHolidaySwap(
    requesterId: string,
    requestedHolidayId: string,
    offeredHolidayId: string,
    reason: string
  ) {
    const requestedHoliday = await Holiday.findById(requestedHolidayId);
    const offeredHoliday = await Holiday.findById(offeredHolidayId);

    if (!requestedHoliday || !offeredHoliday) {
      throw new Error('Invalid holidays');
    }

    if (requestedHoliday.type === 'public' || offeredHoliday.type === 'public') {
      throw new Error('Cannot swap public holidays');
    }

    const swap = await HolidaySwap.create({
      requester: requesterId,
      requestedHoliday: requestedHolidayId,
      offeredHoliday: offeredHolidayId,
      reason,
      year: requestedHoliday.year,
      status: 'pending'
    });

    return swap;
  }

  static async getHolidayAnalytics(year: number, department?: string) {
    const filter: any = { year, isActive: true };
    
    if (department) {
      filter.$or = [
        { departments: department },
        { departments: { $exists: false } }
      ];
    }

    const holidays = await Holiday.find(filter);
    
    const byType = {
      public: holidays.filter(h => h.type === 'public').length,
      optional: holidays.filter(h => h.type === 'optional').length,
      restricted: holidays.filter(h => h.type === 'restricted').length,
      floating: holidays.filter(h => h.type === 'floating').length
    };

    const selections = await HolidaySelection.find({
      year,
      status: { $in: ['selected', 'approved', 'used'] }
    }).populate('holiday', 'name type');

    const utilizationByHoliday: any = {};
    selections.forEach(sel => {
      const holidayName = (sel.holiday as any).name;
      utilizationByHoliday[holidayName] = (utilizationByHoliday[holidayName] || 0) + 1;
    });

    const mostUsed = Object.entries(utilizationByHoliday)
      .sort((a: any, b: any) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, count]) => ({ name, count }));

    return {
      totalHolidays: holidays.length,
      byType,
      floatingHolidaysSelected: selections.length,
      mostUsedOptionalHolidays: mostUsed
    };
  }

  static async importHolidaysFromCSV(csvData: string, year: number) {
    const records = parse(csvData, {
      columns: true,
      skip_empty_lines: true
    }) as any[];

    const holidays = [];
    for (const record of records) {
      const holiday = await Holiday.create({
        name: record.name,
        date: new Date(record.date),
        type: record.type || 'public',
        description: record.description,
        locations: record.locations ? record.locations.split(',') : [],
        departments: record.departments ? record.departments.split(',') : [],
        year,
        isActive: true
      });
      holidays.push(holiday);
    }

    return { imported: holidays.length, holidays };
  }

  static async exportHolidaysToCSV(year: number) {
    const holidays = await Holiday.find({ year, isActive: true }).sort({ date: 1 });

    const data = holidays.map(h => ({
      name: h.name,
      date: h.date.toISOString().split('T')[0],
      type: h.type,
      description: h.description || '',
      locations: h.locations?.join(',') || '',
      departments: h.departments?.join(',') || ''
    }));

    return data;
  }

  static async suggestLongWeekends(year: number, location?: string) {
    const holidays = await Holiday.find({
      year,
      isActive: true,
      type: { $in: ['public', 'optional'] },
      ...(location && { locations: location })
    }).sort({ date: 1 });

    const suggestions = [];

    for (const holiday of holidays) {
      const dayOfWeek = holiday.date.getDay();
      
      if (dayOfWeek === 1) {
        suggestions.push({
          holiday: holiday.name,
          date: holiday.date,
          suggestion: 'Take Friday off for 4-day weekend',
          leaveDaysNeeded: 1,
          totalDaysOff: 4
        });
      } else if (dayOfWeek === 5) {
        suggestions.push({
          holiday: holiday.name,
          date: holiday.date,
          suggestion: 'Take Monday off for 4-day weekend',
          leaveDaysNeeded: 1,
          totalDaysOff: 4
        });
      } else if (dayOfWeek === 2) {
        suggestions.push({
          holiday: holiday.name,
          date: holiday.date,
          suggestion: 'Take Monday off for 4-day weekend',
          leaveDaysNeeded: 1,
          totalDaysOff: 4
        });
      } else if (dayOfWeek === 4) {
        suggestions.push({
          holiday: holiday.name,
          date: holiday.date,
          suggestion: 'Take Friday off for 4-day weekend',
          leaveDaysNeeded: 1,
          totalDaysOff: 4
        });
      }
    }

    return suggestions;
  }
}
