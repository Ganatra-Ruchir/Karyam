/**
 * The Holiday Calendar boundary, pinned.
 *
 * "This must not extend to the Holiday Calendar — Gmail should not connect to or
 * sync with the Holiday Calendar under any circumstance" is the one absolute in
 * the requirement, so it is tested as an absolute: the guard refuses the
 * configured holiday calendar and Google's own holiday feeds, and the sync
 * module has no reference to holidays at all.
 *
 * The structural half matters more than the guard. A guard can be bypassed by
 * new code that forgets it; a module that never imports the Holiday model and
 * builds every payload from a Meeting cannot leak one without somebody
 * deliberately adding the import.
 */
import fs from 'fs';
import path from 'path';

const SERVICE = path.join(__dirname, '..', 'services', 'googleCalendarService.ts');

describe('holiday calendar exclusion', () => {
  const load = async () => {
    jest.resetModules();
    return import('../services/googleCalendarService');
  };

  it.each([
    'en.indian#holiday@group.v.calendar.google.com',
    'en.uk#holiday@group.v.calendar.google.com',
    'EN.USA#HOLIDAY@GROUP.V.CALENDAR.GOOGLE.COM',
  ])('refuses %s', async id => {
    const { assertNotHolidayCalendar, HolidayCalendarRefused } = await load();
    expect(() => assertNotHolidayCalendar(id)).toThrow(HolidayCalendarRefused);
  });

  it('refuses the calendar the organisation publishes holidays to', async () => {
    process.env.GOOGLE_HOLIDAY_CALENDAR_ID = 'org-holidays@example.org';
    const { assertNotHolidayCalendar, HolidayCalendarRefused } = await load();
    expect(() => assertNotHolidayCalendar('org-holidays@example.org')).toThrow(HolidayCalendarRefused);
    // Case and surrounding whitespace must not be a way past it.
    expect(() => assertNotHolidayCalendar('  ORG-Holidays@example.org  ')).toThrow(HolidayCalendarRefused);
    delete process.env.GOOGLE_HOLIDAY_CALENDAR_ID;
  });

  it('allows an ordinary calendar', async () => {
    const { assertNotHolidayCalendar } = await load();
    expect(() => assertNotHolidayCalendar('primary')).not.toThrow();
    expect(() => assertNotHolidayCalendar('someone@example.org')).not.toThrow();
  });

  it('has no path from a holiday to Google: the module never references one', () => {
    const source = fs.readFileSync(SERVICE, 'utf8');
    // Strip comments — they discuss holidays deliberately.
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      .filter(line => !line.trim().startsWith('*') && !line.trim().startsWith('//'))
      .join('\n');

    // No holiday data can be reached from here: none of these models is
    // imported, so there is nothing to read a holiday out of.
    expect(code).not.toMatch(/models\/Holiday/);
    expect(code).not.toMatch(/\bHolidaySelection\b/);
    expect(code).not.toMatch(/\bHolidaySwap\b/);
    expect(code).not.toMatch(/\bHoliday\.(find|create|aggregate)/);

    // The only models it touches are the connection and the meeting. If this
    // fails, something new became syncable and needs deciding on deliberately.
    const imported = [...code.matchAll(/from '\.\.\/models\/(\w+)'/g)].map(m => m[1]);
    expect(new Set(imported)).toEqual(new Set(['GoogleCalendarConnection', 'Meeting']));
  });
});

describe('token sealing', () => {
  const KEY = 'a'.repeat(64);

  it('round-trips a token and rejects a tampered one', async () => {
    process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = KEY;
    jest.resetModules();
    const { sealToken, openToken } = await import('../models/GoogleCalendarConnection');

    const sealed = sealToken('a-refresh-token');
    expect(sealed).not.toContain('a-refresh-token');
    expect(openToken(sealed)).toBe('a-refresh-token');

    // GCM authentication: a flipped byte must fail rather than decrypt to junk.
    const [iv, tag, data] = sealed.split(':');
    const flipped = `${iv}:${tag}:${data.slice(0, -2)}${data.slice(-2) === 'ff' ? '00' : 'ff'}`;
    expect(openToken(flipped)).toBeNull();

    delete process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;
  });

  it('refuses a key that is not 32 bytes', async () => {
    process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = 'abcd';
    jest.resetModules();
    const { sealToken } = await import('../models/GoogleCalendarConnection');
    expect(() => sealToken('x')).toThrow(/32 bytes/);
    delete process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;
  });

  it('reports itself unconfigured rather than inventing a key', async () => {
    delete process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;
    jest.resetModules();
    const { googleTokenEncryptionConfigured } = await import('../models/GoogleCalendarConnection');
    expect(googleTokenEncryptionConfigured()).toBe(false);
  });
});
