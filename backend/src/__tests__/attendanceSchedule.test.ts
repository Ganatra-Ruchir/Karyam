import {
  DEFAULT_SCHEDULE,
  FULL_DAY_HOURS,
  orgSchedule,
  scheduleClock,
  scheduleDayType,
  schedulePunctuality,
  scheduleStartWindow,
  shiftSchedule,
  startWindowFor,
  zonedInstantAt,
} from '../constants/workingHours';

const IST = 'Asia/Kolkata';
const at = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

describe('an early arrival', () => {
  it('opens a full day, so completing the hours is a full day rather than a review', () => {
    expect(startWindowFor(at('08:45'))).toBe('full_day');
    expect(scheduleDayType(DEFAULT_SCHEDULE, { startWindow: startWindowFor(at('08:45')), hoursWorked: FULL_DAY_HOURS, spanHours: FULL_DAY_HOURS })).toBe('full_day');
  });

  it('still leaves a mid-morning arrival outside both windows for review', () => {
    expect(startWindowFor(at('12:00'))).toBe('none');
  });
});

describe('the admin check-in window', () => {
  it('moves the full-day window and keeps the grace before late', () => {
    const s = orgSchedule({ checkInOpensAt: '09:00', checkInClosesAt: '09:30' });
    expect(schedulePunctuality(s, at('09:10'))).toBe('on_time');
    expect(schedulePunctuality(s, at('09:25'))).toBe('late');
    expect(schedulePunctuality(s, at('09:31'))).toBe('unscheduled');
  });

  it('ignores a window that would collide with the half-day start', () => {
    expect(orgSchedule({ checkInOpensAt: '13:00', checkInClosesAt: '15:00' })).toEqual(DEFAULT_SCHEDULE);
  });
});

describe('a night shift', () => {
  const night = shiftSchedule({ startTime: '22:00', endTime: '06:00', gracePeriodMinutes: 15, breakDuration: 60 })!;

  it('crosses midnight', () => {
    expect(night.overnight).toBe(true);
    expect(night.dayEnds).toBe(30 * 60);
    expect(night.fullDayHours).toBe(7);
  });

  it('files a small-hours instant under the shift that began the evening before', () => {
    const instant = zonedInstantAt(new Date(Date.UTC(2026, 8, 2)), '02:00', IST)!;
    const { day, minutes } = scheduleClock(instant, IST, night);
    expect(day.toISOString().slice(0, 10)).toBe('2026-09-01');
    expect(minutes).toBe(26 * 60);
  });

  it('reads a 22:10 arrival as on time and a 22:20 one as late', () => {
    expect(schedulePunctuality(night, at('22:10'))).toBe('on_time');
    expect(schedulePunctuality(night, at('22:20'))).toBe('late');
    expect(scheduleStartWindow(night, at('22:20'))).toBe('full_day');
  });
});
