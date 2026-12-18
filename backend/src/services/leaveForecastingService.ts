import Leave from '../models/Leave';
import TeamMember from '../models/TeamMember';
import LeaveBalance from '../models/LeaveBalance';
import BlackoutDate from '../models/BlackoutDate';

export class LeaveForecastingService {
  static async detectConflicts(teamMemberId: string, startDate: Date, endDate: Date, department?: string) {
    const conflicts = [];

    const overlappingLeaves = await Leave.find({
      teamMember: { $ne: teamMemberId },
      status: 'approved',
      $or: [
        { startDate: { $lte: endDate }, endDate: { $gte: startDate } }
      ]
    }).populate('teamMember', 'firstName lastName department');

    const teamConflicts = overlappingLeaves.filter(leave => 
      !department || (leave.teamMember as any).department === department
    );

    if (teamConflicts.length > 0) {
      conflicts.push({
        type: 'team_overlap',
        count: teamConflicts.length,
        teamMembers: teamConflicts.map(l => ({
          name: `${(l.teamMember as any).firstName} ${(l.teamMember as any).lastName}`,
          startDate: l.startDate,
          endDate: l.endDate
        }))
      });
    }

    const blackoutDates = await BlackoutDate.find({
      isActive: true,
      startDate: { $lte: endDate },
      endDate: { $gte: startDate },
      $or: [
        { departments: department },
        { departments: { $exists: false } },
        { departments: { $size: 0 } }
      ]
    });

    if (blackoutDates.length > 0) {
      conflicts.push({
        type: 'blackout_period',
        blackoutDates: blackoutDates.map(bd => ({
          name: bd.name,
          reason: bd.reason,
          startDate: bd.startDate,
          endDate: bd.endDate,
          allowExceptions: bd.allowExceptions
        }))
      });
    }

    return conflicts;
  }

  static async getDepartmentLeaveDensity(department: string, startDate: Date, endDate: Date) {
    const teamMembers = await TeamMember.find({ department, status: 'active' });
    const totalTeamMembers = teamMembers.length;

    const leaves = await Leave.find({
      status: 'approved',
      startDate: { $lte: endDate },
      endDate: { $gte: startDate }
    }).populate('teamMember', 'department');

    const departmentLeaves = leaves.filter(l => (l.teamMember as any).department === department);

    const densityMap: { [date: string]: number } = {};
    
    for (const leave of departmentLeaves) {
      let current = new Date(leave.startDate);
      const end = new Date(leave.endDate);
      
      while (current <= end) {
        const dateKey = current.toISOString().split('T')[0];
        densityMap[dateKey] = (densityMap[dateKey] || 0) + 1;
        current.setDate(current.getDate() + 1);
      }
    }

    const heatmap = Object.entries(densityMap).map(([date, count]) => ({
      date,
      count,
      percentage: Math.round((count / totalTeamMembers) * 100),
      severity: count / totalTeamMembers > 0.3 ? 'high' : count / totalTeamMembers > 0.15 ? 'medium' : 'low'
    }));

    return { totalTeamMembers, heatmap };
  }

  static async predictLeavePatterns(teamMemberId: string) {
    const historicalLeaves = await Leave.find({
      teamMember: teamMemberId,
      status: 'approved',
      startDate: { $gte: new Date(Date.now() - 365 * 24 * 60 * 60 * 1000) }
    }).sort({ startDate: 1 });

    if (historicalLeaves.length === 0) {
      return { patterns: [], predictions: [] };
    }

    const monthlyUsage: { [month: number]: number } = {};
    const leaveTypeUsage: { [type: string]: number } = {};

    historicalLeaves.forEach(leave => {
      const month = new Date(leave.startDate).getMonth();
      monthlyUsage[month] = (monthlyUsage[month] || 0) + leave.totalDays;
      leaveTypeUsage[leave.leaveType] = (leaveTypeUsage[leave.leaveType] || 0) + leave.totalDays;
    });

    const patterns = Object.entries(monthlyUsage).map(([month, days]) => ({
      month: parseInt(month),
      averageDays: days / historicalLeaves.filter(l => new Date(l.startDate).getMonth() === parseInt(month)).length,
      totalDays: days
    }));

    const predictions = Object.entries(leaveTypeUsage)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([type, days]) => ({
        leaveType: type,
        predictedUsage: Math.round(days / 12),
        confidence: historicalLeaves.filter(l => l.leaveType === type).length > 3 ? 'high' : 'medium'
      }));

    return { patterns, predictions };
  }

  static async getTeamLeaveCalendar(department?: string, startDate?: Date, endDate?: Date) {
    const start = startDate || new Date();
    const end = endDate || new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);

    const query: any = {
      status: 'approved',
      startDate: { $lte: end },
      endDate: { $gte: start }
    };

    const leaves = await Leave.find(query)
      .populate('teamMember', 'firstName lastName department')
      .sort({ startDate: 1 });

    const filteredLeaves = department 
      ? leaves.filter(l => (l.teamMember as any).department === department)
      : leaves;

    return filteredLeaves.map(leave => ({
      teamMember: {
        id: (leave.teamMember as any)._id,
        name: `${(leave.teamMember as any).firstName} ${(leave.teamMember as any).lastName}`,
        department: (leave.teamMember as any).department
      },
      startDate: leave.startDate,
      endDate: leave.endDate,
      leaveType: leave.leaveType,
      totalDays: leave.totalDays
    }));
  }
}
