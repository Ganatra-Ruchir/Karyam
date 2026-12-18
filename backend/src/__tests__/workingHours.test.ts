/**
 * The attendance rules, pinned.
 *
 * Every case here was a live defect or an explicit requirement: the day boundary
 * and the punctuality verdict were being read in the server's zone rather than
 * the organisation's, half day was decided by a bare `totalHours < 4` that knew
 * nothing about when the day started, and early arrival was being treated as a
 * problem rather than as a good sign.
 */
import {
  FULL_DAY_HOURS,
  HALF_DAY_HOURS,
  dayTypeFor,
  formatMinutes,
  isEarlyArrival,
  isEarlyExit,
  isLateDeparture,
  isSameZonedDay,
  minutesOfDay,
  punctualityFor,
  startWindowFor,
  zonedDayKey,
  zonedDayStart,
  zonedParts,
} from '../constants/workingHours';

const IST = 'Asia/Kolkata';

/** An instant expressed as a UTC wall clock, which is what the server sees. */
const utc = (iso: string) => new Date(iso);

describe('zone-aware reading', () => {
  it('reads the wall clock in the organisation zone, not the server zone', () => {
    // 04:45 UTC is 10:15 in India — the arrival the old code judged as 04:45.
    expect(zonedParts(utc('2026-09-01T04:45:00Z'), IST)).toEqual({
      year: 2026, month: 9, day: 1, hour: 10, minute: 15,
    });
    expect(minutesOfDay(utc('2026-09-01T04:45:00Z'), IST)).toBe(10 * 60 + 15);
  });

  it('renders midnight as hour 0, whichever way the engine formats it', () => {
    expect(zonedParts(utc('2026-08-31T18:30:00Z'), IST).hour).toBe(0);
    expect(minutesOfDay(utc('2026-08-31T18:30:00Z'), IST)).toBe(0);
  });

  it('files a small-hours arrival under the day it happened locally', () => {
    // 20:00 UTC on the 1st is 01:30 on the 2nd in India. Server-local bucketing
    // filed this under the 1st.
    const instant = utc('2026-09-01T20:00:00Z');
    expect(zonedDayKey(instant, IST)).toBe('2026-09-02');
    expect(zonedDayStart(instant, IST).toISOString()).toBe('2026-09-02T00:00:00.000Z');
  });

  it('keeps daytime arrivals on the day they were already filed under', () => {
    // The common case: existing rows stay valid across this change.
    const instant = utc('2026-09-01T04:45:00Z');
    expect(zonedDayStart(instant, IST).toISOString()).toBe('2026-09-01T00:00:00.000Z');
  });

  it('groups two instants by their local day', () => {
    expect(isSameZonedDay(utc('2026-09-01T04:00:00Z'), utc('2026-09-01T13:00:00Z'), IST)).toBe(true);
    expect(isSameZonedDay(utc('2026-09-01T20:00:00Z'), utc('2026-09-01T13:00:00Z'), IST)).toBe(false);
  });
});

describe('punctuality', () => {
  const at = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + m;
  };

  it.each(['00:00', '07:30', '09:59'])('treats %s as early, which is a good sign', clock => {
    expect(punctualityFor(at(clock))).toBe('early');
  });

  it.each(['10:00', '10:10', '10:20'])('treats %s as on time', clock => {
    expect(punctualityFor(at(clock))).toBe('on_time');
  });

  it.each(['10:21', '10:30'])('treats %s as late', clock => {
    expect(punctualityFor(at(clock))).toBe('late');
  });

  it.each(['14:00', '14:15', '14:30'])('treats %s as the sanctioned half-day start', clock => {
    expect(punctualityFor(at(clock))).toBe('on_time');
    expect(startWindowFor(at(clock))).toBe('half_day');
  });

  it.each(['10:31', '12:00', '13:59', '14:31', '18:00'])(
    'treats %s as unscheduled — neither window, so a person decides',
    clock => {
      expect(punctualityFor(at(clock))).toBe('unscheduled');
      expect(startWindowFor(at(clock))).toBe('none');
    },
  );
});

describe('day type', () => {
  it('grants a full day only when both the hours and the span reach the threshold', () => {
    expect(dayTypeFor({ startWindow: 'full_day', hoursWorked: FULL_DAY_HOURS, spanHours: FULL_DAY_HOURS }))
      .toBe('full_day');
    // Worked eight hours, but over a span shorter than eight: impossible, so the
    // pairing is what catches a bad clock rather than trusting either alone.
    expect(dayTypeFor({ startWindow: 'full_day', hoursWorked: FULL_DAY_HOURS, spanHours: 7 }))
      .toBe('half_day');
  });

  it('drops a full-day start that fell short to a half day, not to nothing', () => {
    expect(dayTypeFor({ startWindow: 'full_day', hoursWorked: 5, spanHours: 6 })).toBe('half_day');
  });

  it('sends a full-day start below the half-day hours for review', () => {
    expect(dayTypeFor({ startWindow: 'full_day', hoursWorked: 2, spanHours: 3 })).toBe('needs_review');
  });

  it('grants a half day from the half-day window', () => {
    expect(dayTypeFor({ startWindow: 'half_day', hoursWorked: HALF_DAY_HOURS, spanHours: HALF_DAY_HOURS }))
      .toBe('half_day');
  });

  it('never grants a full day from the half-day window, however long the day ran', () => {
    expect(dayTypeFor({ startWindow: 'half_day', hoursWorked: 12, spanHours: 12 })).toBe('half_day');
  });

  it('refuses to guess when the day started outside both windows', () => {
    expect(dayTypeFor({ startWindow: 'none', hoursWorked: 9, spanHours: 9 })).toBe('needs_review');
  });
});

describe('start and end of day', () => {
  it('reads early arrival against the organisation clock', () => {
    // 03:30 UTC is 09:00 in India — early. 05:00 UTC is 10:30 — not.
    expect(isEarlyArrival(utc('2026-09-01T03:30:00Z'), IST)).toBe(true);
    expect(isEarlyArrival(utc('2026-09-01T05:00:00Z'), IST)).toBe(false);
  });

  it('reads early exit and late departure against the organisation clock', () => {
    // 18:30 IST is the end of the day, which is 13:00 UTC.
    expect(isEarlyExit(utc('2026-09-01T12:00:00Z'), IST)).toBe(true);
    expect(isEarlyExit(utc('2026-09-01T14:00:00Z'), IST)).toBe(false);
    expect(isLateDeparture(utc('2026-09-01T14:00:00Z'), IST)).toBe(true);
    expect(isLateDeparture(utc('2026-09-01T12:00:00Z'), IST)).toBe(false);
  });
});

describe('formatMinutes', () => {
  it.each([
    [0, '00:00'],
    [600, '10:00'],
    [620, '10:20'],
    [870, '14:30'],
  ])('renders %i as %s', (minutes, expected) => {
    expect(formatMinutes(minutes)).toBe(expected);
  });
});
