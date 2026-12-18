/**
 * Sandwich-rule questions asked from outside a leave request. The counting
 * itself lives in workCalendarService — the same counter applying for leave
 * uses — so a preview can never disagree with what is charged.
 */
import { countLeaveDays, loadMemberProfile, buildCalendar, resolveSandwichMode, addDays } from './workCalendarService';

export class SandwichRuleService {
  static async getSandwichRule(department: string | undefined, leaveType: string) {
    return resolveSandwichMode(department, leaveType);
  }

  static async calculateSandwichDays(teamMemberId: string, startDate: Date, endDate: Date, leaveType: string) {
    const count = await countLeaveDays({ teamMemberId, start: startDate, end: endDate, leaveType });
    const byKey = new Map(count.days.map(d => [d.key, d]));
    return {
      sandwichDays: count.sandwichDates.map(key => ({ date: key, type: byKey.get(key)?.kind === 'holiday' ? 'holiday' : 'weekend', name: byKey.get(key)?.holidayName })),
      totalSandwichDays: count.sandwichDays,
      workingDays: count.workingDays,
      totalDeduction: count.totalDays,
      ruleApplied: count.ruleApplied ?? 'none',
    };
  }

  /**
   * The five start dates in a month that cost the fewest leave days for
   * `daysNeeded` consecutive days away — starting on working days only.
   */
  static async suggestOptimalLeaveSplit(teamMemberId: string, daysNeeded: number, leaveType: string, month: number, year: number) {
    const profile = await loadMemberProfile(teamMemberId);
    if (!profile) throw new Error('Team Member not found');
    const monthStart = new Date(Date.UTC(year, month, 1));
    const monthEnd = new Date(Date.UTC(year, month + 1, 0));
    const calendar = await buildCalendar(profile, monthStart, monthEnd);
    const suggestions = [];
    for (const day of calendar.filter(d => d.kind === 'working')) {
      const end = addDays(day.date, daysNeeded - 1);
      const count = await countLeaveDays({ teamMemberId, start: day.date, end, leaveType, profile });
      if (count.totalDays === 0) continue;
      suggestions.push({
        startDate: day.key,
        endDate: end.toISOString().slice(0, 10),
        workingDays: count.workingDays,
        sandwichDays: count.sandwichDays,
        totalCost: count.totalDays,
        efficiency: Math.round((daysNeeded / count.totalDays) * 100) / 100,
      });
    }
    return suggestions.sort((a, b) => a.totalCost - b.totalCost || b.efficiency - a.efficiency).slice(0, 5);
  }
}
