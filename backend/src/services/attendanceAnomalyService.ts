import Attendance from '../models/Attendance';
import TeamMember from '../models/TeamMember';
import Shift from '../models/Shift';

export class AttendanceAnomalyService {
  static async detectAnomalies(attendanceId: string) {
    const attendance = await Attendance.findById(attendanceId).populate('teamMember shift');
    if (!attendance) throw new Error('Attendance not found');

    const anomalies = [];

    if (attendance.shift) {
      const shift = attendance.shift as any;
      const [shiftHour, shiftMinute] = shift.startTime.split(':').map(Number);
      const shiftStart = new Date(attendance.date);
      shiftStart.setHours(shiftHour, shiftMinute, 0, 0);

      const gracePeriod = shift.gracePeriodMinutes || 15;
      const lateThreshold = new Date(shiftStart.getTime() + gracePeriod * 60000);

      if (attendance.checkIn > lateThreshold) {
        anomalies.push({
          type: 'late_arrival',
          details: `Arrived ${Math.round((attendance.checkIn.getTime() - shiftStart.getTime()) / 60000)} minutes late`
        });
      }

      if (attendance.checkOut) {
        const [endHour, endMinute] = shift.endTime.split(':').map(Number);
        const shiftEnd = new Date(attendance.date);
        shiftEnd.setHours(endHour, endMinute, 0, 0);

        if (attendance.checkOut < shiftEnd) {
          anomalies.push({
            type: 'early_departure',
            details: `Left ${Math.round((shiftEnd.getTime() - attendance.checkOut.getTime()) / 60000)} minutes early`
          });
        }
      }
    }

    if (!attendance.checkOut && attendance.checkIn < new Date(Date.now() - 24 * 60 * 60 * 1000)) {
      anomalies.push({
        type: 'missing_checkout',
        details: 'No checkout recorded'
      });
    }

    if (attendance.gpsLocation && attendance.workLocation === 'office') {
      const isValidLocation = await this.validateGPSLocation(
        attendance.gpsLocation.latitude,
        attendance.gpsLocation.longitude,
        (attendance.teamMember as any)._id
      );

      if (!isValidLocation) {
        anomalies.push({
          type: 'unusual_location',
          details: 'GPS location does not match office location'
        });
      }
    }

    const duplicateCheck = await Attendance.findOne({
      teamMember: attendance.teamMember,
      date: attendance.date,
      _id: { $ne: attendance._id }
    });

    if (duplicateCheck) {
      anomalies.push({
        type: 'duplicate_entry',
        details: 'Multiple attendance records for the same date'
      });
    }

    if (anomalies.length > 0) {
      attendance.anomalyDetected = true;
      attendance.anomalyType = anomalies[0].type as any;
      attendance.anomalyDetails = anomalies.map(a => a.details).join('; ');
      await attendance.save();
    }

    return { hasAnomalies: anomalies.length > 0, anomalies };
  }

  private static async validateGPSLocation(lat: number, lng: number, teamMemberId: string) {
    // TODO: Implement actual office location validation
    // For now, return true
    return true;
  }

  static async getAnomalyReport(startDate: Date, endDate: Date, department?: string) {
    const filter: any = {
      anomalyDetected: true,
      date: { $gte: startDate, $lte: endDate }
    };

    const attendances = await Attendance.find(filter)
      .populate('teamMember', 'firstName lastName department')
      .sort({ date: -1 });

    const filtered = department
      ? attendances.filter(a => (a.teamMember as any).department === department)
      : attendances;

    const byType: any = {};
    filtered.forEach(a => {
      const type = a.anomalyType || 'unknown';
      byType[type] = (byType[type] || 0) + 1;
    });

    return {
      total: filtered.length,
      byType,
      records: filtered.map(a => ({
        teamMember: {
          id: (a.teamMember as any)._id,
          name: `${(a.teamMember as any).firstName} ${(a.teamMember as any).lastName}`,
          department: (a.teamMember as any).department
        },
        date: a.date,
        anomalyType: a.anomalyType,
        anomalyDetails: a.anomalyDetails,
        checkIn: a.checkIn,
        checkOut: a.checkOut
      }))
    };
  }

  static async autoCorrectAttendance(attendanceId: string) {
    const attendance = await Attendance.findById(attendanceId).populate('shift');
    if (!attendance) throw new Error('Attendance not found');

    if (attendance.anomalyType === 'missing_checkout' && attendance.shift) {
      const shift = attendance.shift as any;
      const [endHour, endMinute] = shift.endTime.split(':').map(Number);
      const checkOut = new Date(attendance.date);
      checkOut.setHours(endHour, endMinute, 0, 0);

      attendance.checkOut = checkOut;
      attendance.totalHours = (checkOut.getTime() - attendance.checkIn.getTime()) / (1000 * 60 * 60);
      attendance.anomalyDetected = false;
      attendance.anomalyType = undefined;
      attendance.anomalyDetails = 'Auto-corrected: Set checkout to shift end time';
      
      await attendance.save();
      return { corrected: true, attendance };
    }

    return { corrected: false, message: 'Cannot auto-correct this anomaly type' };
  }
}
