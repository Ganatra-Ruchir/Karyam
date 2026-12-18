import BiometricMachine from '../models/BiometricMachine';
import TeamMember from '../models/TeamMember';
import Attendance from '../models/Attendance';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import {
  dayTypeFor,
  minutesOfDay,
  punctualityFor,
  startWindowFor,
  zonedDayStart,
  zonedDayStartInstant,
} from '../constants/workingHours';
import crypto from 'crypto';
import { logger } from '../utils/logger';

// Since node-zklib might not have types, we'll use require or any
const ZKLib = require('node-zklib');

export class BiometricService {
  /**
   * Turn raw punches into attendance.
   *
   * Punches are grouped per team member per organisation day. The day's
   * EARLIEST punch is the check-in and its LATEST the check-out, whatever order
   * they arrive in or how many there are (a lunch punch no longer ends the
   * day), and a day already on record is widened rather than overwritten. The
   * arrival is classified with the same punctuality and day-type rules the
   * check-in endpoint uses.
   */
  static async processLogs(machineId: string, logs: Array<{ deviceUserId?: unknown; userId?: unknown; recordTime?: unknown; timestamp?: unknown }>) {
    const machine = await BiometricMachine.findById(machineId);
    if (!machine) throw new Error('Machine not found');

    const results = { processed: 0, matched: 0, created: 0, updated: 0, errors: 0 };
    const timeZone = await resolveOrgTimeZone();

    // biometricId -> day key -> { day, earliest, latest }
    const byMember = new Map<number, Map<string, { day: Date; earliest: Date; latest: Date }>>();
    for (const log of logs) {
      results.processed++;
      const biometricId = Number.parseInt(String(log.deviceUserId ?? log.userId ?? ''), 10);
      const raw = log.recordTime ?? log.timestamp;
      const recordTime = raw instanceof Date ? raw : new Date(String(raw));
      if (!Number.isFinite(biometricId) || Number.isNaN(recordTime.getTime())) continue;

      const day = zonedDayStart(recordTime, timeZone);
      const key = day.toISOString();
      const days = byMember.get(biometricId) ?? new Map();
      const entry = days.get(key);
      if (!entry) {
        days.set(key, { day, earliest: recordTime, latest: recordTime });
      } else {
        if (recordTime < entry.earliest) entry.earliest = recordTime;
        if (recordTime > entry.latest) entry.latest = recordTime;
      }
      byMember.set(biometricId, days);
    }

    for (const [biometricId, days] of byMember) {
      const teamMember = await TeamMember.findOne({ biometricId }).select('_id').lean();
      if (!teamMember) continue;
      results.matched++;

      for (const { day, earliest, latest } of days.values()) {
        try {
          const existing = await Attendance.findOne({ teamMember: teamMember._id, date: day });
          const checkIn = existing?.checkIn && existing.checkIn < earliest ? existing.checkIn : earliest;
          const priorOut = existing?.checkOut && existing.checkOut > latest ? existing.checkOut : latest;
          // A single punch (or punches within a minute) is an arrival, not a day.
          const checkOut = priorOut.getTime() - checkIn.getTime() > 60_000 ? priorOut : undefined;

          const arrivalMinutes = minutesOfDay(checkIn, timeZone);
          const startWindow = startWindowFor(arrivalMinutes);
          const punctuality = punctualityFor(arrivalMinutes);
          const spanHours = checkOut ? (checkOut.getTime() - checkIn.getTime()) / 3_600_000 : 0;
          const breakHours = (existing?.breakTime ?? 0) / 60;
          const hoursWorked = Math.max(0, spanHours - breakHours);

          const update: Record<string, unknown> = {
            checkIn,
            punctuality,
            startWindow,
            status: punctuality === 'late' ? 'late' : 'present',
            entrySource: existing?.entrySource ?? 'biometric',
            'biometricData.deviceId': String(machine._id),
            'biometricData.biometricId': biometricId,
          };
          if (checkOut) {
            update.checkOut = checkOut;
            update.totalHours = Math.round(hoursWorked * 100) / 100;
            update.dayType = dayTypeFor({ startWindow, hoursWorked, spanHours });
          }

          if (!existing) {
            await Attendance.create({
              teamMember: teamMember._id,
              date: day,
              approvalStatus: 'approved',
              ...Object.fromEntries(Object.entries(update).filter(([k]) => !k.includes('.'))),
              biometricData: { deviceId: String(machine._id), biometricId },
            });
            results.created++;
          } else {
            await Attendance.updateOne({ _id: existing._id }, { $set: update });
            results.updated++;
          }
        } catch (err) {
          logger.error('Error processing biometric punches', { error: (err as Error)?.message });
          results.errors++;
        }
      }
    }

    // Update machine last sync
    machine.lastSync = new Date();
    machine.status = 'online';
    await machine.save();

    return results;
  }

  /**
   * SDK Pulling (ZK-TCP)
   */
  static async pullLogsFromMachine(machineId: string) {
    const machine = await BiometricMachine.findById(machineId);
    if (!machine || machine.connectionType !== 'sdk' || !machine.ipAddress) {
      throw new Error('Invalid machine for SDK pulling');
    }

    const zkInstance = new ZKLib(machine.ipAddress, machine.port || 4370, 10000, 4000);
    
    try {
      // Create socket connection
      await zkInstance.createSocket();
      
      // Get all logs
      const logs = await zkInstance.getAttendance();
      
      // Process logs
      // node-zklib builds each record time from the device's wall clock in the
      // SERVER's zone; the device clock is set to the organisation's zone, so
      // reread those wall-clock fields there.
      const timeZone = await resolveOrgTimeZone();
      const punches = (Array.isArray(logs?.data) ? logs.data : []).map((log: { deviceUserId?: unknown; userId?: unknown; recordTime?: unknown }) => ({
        deviceUserId: log.deviceUserId ?? log.userId,
        recordTime: log.recordTime instanceof Date ? BiometricService.fromDeviceWallClock(log.recordTime, timeZone) : log.recordTime,
      }));
      const summary = await this.processLogs(machineId, punches);
      
      // Optional: Clear logs from machine after pulling for "product ready" cleanup
      // await zkInstance.clearAttendanceLog(); 
      
      // Disconnect
      await zkInstance.disconnect();
      
      return summary;
    } catch (error) {
      machine.status = 'offline';
      await machine.save();
      throw error;
    }
  }

  /** A Date built from device wall-clock fields in server-local time, reread in `timeZone`. */
  static fromDeviceWallClock(local: Date, timeZone: string): Date {
    const dayStart = zonedDayStartInstant(new Date(Date.UTC(local.getFullYear(), local.getMonth(), local.getDate())), timeZone);
    return new Date(dayStart.getTime() + ((local.getHours() * 60 + local.getMinutes()) * 60 + local.getSeconds()) * 1000);
  }

  /* -------------------------------------------------------------- *
   * Push (ADMS) device authentication
   * -------------------------------------------------------------- */

  /** A new push token and the hash that is stored. The token is shown once. */
  static issuePushToken(): { token: string; hash: string } {
    const token = crypto.randomBytes(24).toString('base64url');
    return { token, hash: BiometricService.hashPushToken(token) };
  }

  static hashPushToken(token: string): string {
    return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
  }

  /** Constant-time comparison of a presented token against the stored hash. */
  static pushTokenMatches(presented: string, storedHash: string | undefined): boolean {
    if (!presented || !storedHash) return false;
    const a = Buffer.from(BiometricService.hashPushToken(presented), 'hex');
    const b = Buffer.from(storedHash, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  /**
   * Parse an ADMS push body into punches.
   *
   * Two layouts are accepted:
   *  - ZKTeco ATTLOG (`table=ATTLOG`): `PIN<TAB>YYYY-MM-DD HH:MM:SS<TAB>status...`
   *  - key=value lines: `USERID=1<TAB>CHECKTIME=YYYY-MM-DD HH:MM:SS`
   *
   * Device clocks have no zone, so times are read as organisation-local wall
   * time. Malformed lines and punches more than ten minutes in the future are
   * dropped rather than trusted.
   */
  static parsePushLogs(body: string, timeZone: string): Array<{ deviceUserId: string; recordTime: Date }> {
    const MAX_LINES = 5000;
    const PIN = /^\d{1,9}$/;
    const STAMP = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/;
    const latest = Date.now() + 10 * 60 * 1000;
    const logs: Array<{ deviceUserId: string; recordTime: Date }> = [];

    const lines = body.split(/\r?\n/).slice(0, MAX_LINES);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      const fields = line.split('\t').map(f => f.trim());

      let pin: string | undefined;
      let stamp: string | undefined;
      if (fields.some(f => f.includes('='))) {
        for (const field of fields) {
          const eq = field.indexOf('=');
          if (eq < 0) continue;
          const key = field.slice(0, eq).toUpperCase();
          const value = field.slice(eq + 1);
          if (key === 'USERID' || key === 'PIN') pin = value;
          if (key === 'CHECKTIME' || key === 'TIME') stamp = value;
        }
      } else {
        [pin, stamp] = fields;
      }

      if (!pin || !PIN.test(pin) || !stamp) continue;
      const m = stamp.match(STAMP);
      if (!m) continue;
      const [, y, mo, d, h, mi, sec] = m.map(Number);
      if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || sec > 59) continue;

      const dayStart = zonedDayStartInstant(new Date(Date.UTC(y, mo - 1, d)), timeZone);
      const recordTime = new Date(dayStart.getTime() + ((h * 60 + mi) * 60 + sec) * 1000);
      if (Number.isNaN(recordTime.getTime()) || recordTime.getTime() > latest) continue;

      logs.push({ deviceUserId: pin, recordTime });
    }

    if (lines.length === MAX_LINES) {
      logger.warn('Biometric push body truncated', { maxLines: MAX_LINES });
    }
    return logs;
  }
}
