import axios from 'axios';
import mongoose from 'mongoose';
import GoogleCalendarConnection, {
  openToken,
  sealToken,
  type IGoogleCalendarConnection,
} from '../models/GoogleCalendarConnection';
import Meeting, { type IMeeting } from '../models/Meeting';
import { logger } from '../utils/logger';

/**
 * Two-way sync between the in-app calendar and each person's own Google
 * Calendar.
 *
 * ## What is in scope, and what can never be
 *
 * Meetings only. The Holiday Calendar is out of scope by requirement, and it is
 * excluded structurally rather than by convention: nothing in this file imports
 * the Holiday model, every write is built from a Meeting document by
 * `meetingToGoogleEvent`, and events pulled back from Google become Meetings.
 * There is no code path from a holiday to Google or back, so the exclusion
 * cannot be broken by a later edit that merely forgets about it — it would have
 * to be added deliberately. `assertNotHolidayCalendar` refuses a calendar id
 * that names the organisation's holiday calendar as a second line.
 *
 * ## Why REST rather than the googleapis SDK
 *
 * Three endpoints are needed — token exchange, token refresh, and calendar
 * events. Adding a large dependency for that is not worth the supply-chain
 * surface, and axios is already here.
 */

const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const OAUTH_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo';
const CALENDAR_API = 'https://www.googleapis.com/calendar/v3';

/**
 * Read and write the user's calendar, and read their address so the connection
 * can say which account it is. No mail scopes: the requirement is calendar
 * sync, and a scope granted is a scope that can be used.
 */
const SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/userinfo.email',
];

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

/** Null when the deployment has not been given Google credentials. */
export const googleOAuthConfig = (): GoogleOAuthConfig | null => {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const redirectUri = process.env.GOOGLE_REDIRECT_URI?.trim();
  if (!clientId || !clientSecret || !redirectUri) return null;
  return { clientId, clientSecret, redirectUri };
};

/**
 * The Google calendar the organisation publishes holidays to, if any.
 *
 * Naming it is what lets this service refuse it. Unset, the structural
 * exclusion above still holds — this only guards against someone pointing a
 * personal connection at a holiday calendar by hand.
 */
const holidayCalendarId = (): string | null =>
  process.env.GOOGLE_HOLIDAY_CALENDAR_ID?.trim() || null;

export class HolidayCalendarRefused extends Error {
  readonly statusCode = 400;
  constructor() {
    super('The Holiday Calendar cannot be connected to Google. Only meetings sync.');
    this.name = 'HolidayCalendarRefused';
  }
}

/**
 * Refuse a calendar id that is the holiday calendar, or that reads as one of
 * Google's own read-only holiday feeds.
 */
export const assertNotHolidayCalendar = (calendarId: string): void => {
  const id = calendarId.trim().toLowerCase();
  const configured = holidayCalendarId()?.toLowerCase();
  if (configured && id === configured) throw new HolidayCalendarRefused();
  // Google's built-in holiday calendars all carry this marker.
  if (id.includes('holiday@group.v.calendar.google.com')) throw new HolidayCalendarRefused();
  if (id.includes('#holiday@')) throw new HolidayCalendarRefused();
};

/** The Google consent URL a person is sent to. `state` carries their user id. */
export const buildConsentUrl = (config: GoogleOAuthConfig, state: string): string => {
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: SCOPES.join(' '),
    // offline + consent is what returns a refresh token. Without prompt=consent
    // Google omits it on a repeat authorisation, and the connection silently
    // stops working once the first access token expires.
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return `${OAUTH_AUTH_URL}?${params.toString()}`;
};

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
}

export const exchangeCodeForTokens = async (
  config: GoogleOAuthConfig,
  code: string,
): Promise<{ accessToken: string; refreshToken: string; expiresAt: Date; email: string }> => {
  const { data } = await axios.post<TokenResponse>(OAUTH_TOKEN_URL, new URLSearchParams({
    code,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: config.redirectUri,
    grant_type: 'authorization_code',
  }).toString(), { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });

  if (!data.refresh_token) {
    // Without it the connection dies in an hour and looks like a Google fault.
    throw new Error('Google did not return a refresh token; the connection would expire in an hour');
  }

  const { data: profile } = await axios.get<{ email: string }>(USERINFO_URL, {
    headers: { Authorization: `Bearer ${data.access_token}` },
  });

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: new Date(Date.now() + data.expires_in * 1000),
    email: profile.email,
  };
};

/**
 * A usable access token for this connection, refreshing it when it is close to
 * expiry. Returns null when the connection can no longer be used, having
 * recorded why on the row.
 */
const accessTokenFor = async (
  connection: IGoogleCalendarConnection,
): Promise<string | null> => {
  const config = googleOAuthConfig();
  if (!config) return null;

  // A minute of headroom: a token that expires mid-request is a failed sync.
  if (connection.accessTokenExpiresAt.getTime() - Date.now() > 60_000) {
    return openToken(connection.accessToken);
  }

  const refreshToken = openToken(connection.refreshToken);
  if (!refreshToken) {
    connection.lastSyncError = 'Stored credentials could not be read. Reconnect the account.';
    await connection.save();
    return null;
  }

  try {
    const { data } = await axios.post<TokenResponse>(OAUTH_TOKEN_URL, new URLSearchParams({
      refresh_token: refreshToken,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: 'refresh_token',
    }).toString(), { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });

    connection.accessToken = sealToken(data.access_token);
    connection.accessTokenExpiresAt = new Date(Date.now() + data.expires_in * 1000);
    connection.lastSyncError = undefined;
    await connection.save();
    return data.access_token;
  } catch (error: any) {
    // A revoked grant is permanent: stop syncing rather than retrying forever.
    const revoked = error?.response?.data?.error === 'invalid_grant';
    connection.lastSyncError = revoked
      ? 'Access was revoked in the Google account. Reconnect to resume syncing.'
      : `Could not refresh Google access: ${error?.message ?? 'unknown error'}`;
    if (revoked) connection.syncEnabled = false;
    await connection.save();
    logger.warn(`Google token refresh failed for user ${connection.user}: ${connection.lastSyncError}`);
    return null;
  }
};

/** The connection for a user, with its secret fields, or null. */
export const connectionFor = async (
  userId: mongoose.Types.ObjectId | string,
): Promise<IGoogleCalendarConnection | null> =>
  GoogleCalendarConnection.findOne({ user: userId }).select('+accessToken +refreshToken');

interface GoogleEvent {
  id?: string;
  summary?: string;
  description?: string;
  location?: string;
  status?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  extendedProperties?: { private?: Record<string, string> };
}

/**
 * A meeting as a Google event.
 *
 * `elixirMeetingId` on the event is what makes the sync idempotent in both
 * directions: pushing the same meeting twice updates one event rather than
 * creating a second, and an event pulled back is recognised as one this app
 * already owns instead of being imported as a duplicate meeting.
 */
const meetingToGoogleEvent = (meeting: IMeeting) => ({
  summary: meeting.title,
  description: meeting.description || meeting.agenda || undefined,
  location: meeting.location || meeting.meetingLink || undefined,
  start: { dateTime: meeting.startsAt.toISOString() },
  end: { dateTime: meeting.endsAt.toISOString() },
  status: meeting.status === 'cancelled' ? 'cancelled' : 'confirmed',
  extendedProperties: { private: { elixirMeetingId: meeting._id.toString() } },
});

/**
 * Push one meeting to the person's Google Calendar.
 *
 * Best-effort: a sync failure records itself on the connection and returns
 * false. Scheduling a meeting must not fail because Google is unreachable.
 */
export const pushMeeting = async (
  userId: mongoose.Types.ObjectId | string,
  meeting: IMeeting,
): Promise<boolean> => {
  const connection = await connectionFor(userId);
  if (!connection || !connection.syncEnabled) return false;

  try {
    assertNotHolidayCalendar(connection.calendarId);
  } catch {
    connection.lastSyncError = 'This connection points at a holiday calendar and will not be synced.';
    connection.syncEnabled = false;
    await connection.save();
    return false;
  }

  const token = await accessTokenFor(connection);
  if (!token) return false;

  const headers = { Authorization: `Bearer ${token}` };
  const calendar = encodeURIComponent(connection.calendarId);

  try {
    // Is it already there? Matched on the private property, not on the title.
    const { data: existing } = await axios.get<{ items?: GoogleEvent[] }>(
      `${CALENDAR_API}/calendars/${calendar}/events`,
      {
        headers,
        params: {
          privateExtendedProperty: `elixirMeetingId=${meeting._id.toString()}`,
          showDeleted: true,
          maxResults: 1,
        },
      },
    );

    const found = existing.items?.[0];
    const body = meetingToGoogleEvent(meeting);

    if (found?.id) {
      await axios.put(`${CALENDAR_API}/calendars/${calendar}/events/${found.id}`, body, { headers });
    } else {
      await axios.post(`${CALENDAR_API}/calendars/${calendar}/events`, body, { headers });
    }

    connection.lastSyncedAt = new Date();
    connection.lastSyncError = undefined;
    await connection.save();
    return true;
  } catch (error: any) {
    connection.lastSyncError = `Could not write to Google Calendar: ${error?.response?.data?.error?.message ?? error?.message ?? 'unknown error'}`;
    await connection.save();
    logger.warn(`Google Calendar push failed for meeting ${meeting._id}: ${connection.lastSyncError}`);
    return false;
  }
};

/**
 * Pull events from the person's Google Calendar into meetings.
 *
 * Only events they own that this app did not create: anything carrying an
 * `elixirMeetingId` came from here and would round-trip into a duplicate.
 * Imported meetings list the connecting user as organiser and carry no
 * participants — this app has no way to map a Google attendee's address to an
 * account it can invite, and inventing one would put people in meetings they
 * were never asked to.
 */
export const pullEvents = async (
  userId: mongoose.Types.ObjectId | string,
  options: { from?: Date; to?: Date } = {},
): Promise<{ imported: number; updated: number }> => {
  const connection = await connectionFor(userId);
  if (!connection || !connection.syncEnabled) return { imported: 0, updated: 0 };

  assertNotHolidayCalendar(connection.calendarId);

  const token = await accessTokenFor(connection);
  if (!token) return { imported: 0, updated: 0 };

  const from = options.from ?? new Date();
  const to = options.to ?? new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);

  const { data } = await axios.get<{ items?: GoogleEvent[] }>(
    `${CALENDAR_API}/calendars/${encodeURIComponent(connection.calendarId)}/events`,
    {
      headers: { Authorization: `Bearer ${token}` },
      params: {
        timeMin: from.toISOString(),
        timeMax: to.toISOString(),
        singleEvents: true,
        orderBy: 'startTime',
        maxResults: 250,
      },
    },
  );

  let imported = 0;
  let updated = 0;

  for (const event of data.items ?? []) {
    if (event.status === 'cancelled') continue;
    // Ours already — pushing it back would duplicate it.
    if (event.extendedProperties?.private?.elixirMeetingId) continue;
    // All-day entries have `date` rather than `dateTime`. A meeting is an
    // instant-bounded thing; an all-day block is not one.
    if (!event.start?.dateTime || !event.end?.dateTime || !event.id) continue;

    // Scoped to this user: two invitees of one Google event share its id, and a global
    // lookup made the second person's pull overwrite the first person's meeting.
    const existing = await Meeting.findOne({ googleEventId: event.id, organizer: userId });
    const fields = {
      title: event.summary?.slice(0, 200) || 'Untitled Google event',
      description: event.description?.slice(0, 2000),
      location: event.location?.slice(0, 300),
      startsAt: new Date(event.start.dateTime),
      endsAt: new Date(event.end.dateTime),
    };

    if (existing) {
      existing.set(fields);
      await existing.save();
      updated += 1;
    } else {
      await Meeting.create({
        ...fields,
        organizer: userId,
        participants: [],
        status: 'scheduled',
        googleEventId: event.id,
      });
      imported += 1;
    }
  }

  connection.lastSyncedAt = new Date();
  connection.lastSyncError = undefined;
  await connection.save();
  return { imported, updated };
};

/** Remove a meeting's event from Google, when the meeting is cancelled. */
export const removeMeeting = async (
  userId: mongoose.Types.ObjectId | string,
  meetingId: string,
): Promise<void> => {
  const connection = await connectionFor(userId);
  if (!connection || !connection.syncEnabled) return;

  const token = await accessTokenFor(connection);
  if (!token) return;

  const headers = { Authorization: `Bearer ${token}` };
  const calendar = encodeURIComponent(connection.calendarId);

  try {
    const { data } = await axios.get<{ items?: GoogleEvent[] }>(
      `${CALENDAR_API}/calendars/${calendar}/events`,
      { headers, params: { privateExtendedProperty: `elixirMeetingId=${meetingId}`, maxResults: 1 } },
    );
    const found = data.items?.[0];
    if (found?.id) {
      await axios.delete(`${CALENDAR_API}/calendars/${calendar}/events/${found.id}`, { headers });
    }
  } catch (error: any) {
    logger.warn(`Google Calendar delete failed for meeting ${meetingId}: ${error?.message}`);
  }
};
