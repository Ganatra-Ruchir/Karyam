import { Request, Response } from 'express';
import crypto from 'crypto';
import GoogleCalendarConnection, {
  googleTokenEncryptionConfigured,
  sealToken,
} from '../models/GoogleCalendarConnection';
import {
  assertNotHolidayCalendar,
  buildConsentUrl,
  exchangeCodeForTokens,
  googleOAuthConfig,
  HolidayCalendarRefused,
  pullEvents,
} from '../services/googleCalendarService';
import { logger } from '../utils/logger';

/**
 * Connecting a person's own Google Calendar, and moving meetings across it.
 *
 * Every route here acts on the caller's own connection. There is no endpoint
 * that reads or changes someone else's, and none that names a calendar other
 * than the one on the caller's row — a person's calendar is theirs.
 */

/**
 * One-time state values: each proves a consent was started by this server, and
 * by which signed-in user — /complete accepts it only from that same user.
 *
 * Held in memory: they live for minutes, and a restart mid-consent costs one
 * retry rather than admitting a forged callback.
 */
const pendingStates = new Map<string, { userId: string; createdAt: number }>();
const STATE_TTL_MS = 10 * 60 * 1000;

const sweepStates = () => {
  const cutoff = Date.now() - STATE_TTL_MS;
  for (const [state, entry] of pendingStates) {
    if (entry.createdAt < cutoff) pendingStates.delete(state);
  }
};

export const getSyncStatus = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user._id;
    const connection = await GoogleCalendarConnection.findOne({ user: userId }).lean();

    return res.json({
      success: true,
      data: {
        // Both are needed before a connection can be offered at all, and saying
        // which is missing is the difference between "broken" and "not set up".
        available: !!googleOAuthConfig() && googleTokenEncryptionConfigured(),
        connected: !!connection,
        googleEmail: connection?.googleEmail ?? null,
        calendarId: connection?.calendarId ?? null,
        syncEnabled: connection?.syncEnabled ?? false,
        lastSyncedAt: connection?.lastSyncedAt ?? null,
        lastSyncError: connection?.lastSyncError ?? null,
      },
    });
  } catch (error) {
    logger.error(`Calendar sync status failed: ${(error as Error)?.message}`);
    return res.status(500).json({ success: false, message: 'Could not read the calendar connection' });
  }
};

/** The Google consent URL for the caller to visit. */
export const startAuthorization = async (req: Request, res: Response) => {
  const config = googleOAuthConfig();
  if (!config) {
    return res.status(503).json({
      success: false,
      message: 'Google Calendar is not configured on this deployment (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI).',
    });
  }
  if (!googleTokenEncryptionConfigured()) {
    // Refusing here beats storing a token that cannot be read back after a
    // restart, which would look like Google revoking access.
    return res.status(503).json({
      success: false,
      message: 'GOOGLE_TOKEN_ENCRYPTION_KEY is not set, so Google credentials cannot be stored safely.',
    });
  }

  sweepStates();
  const state = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, { userId: (req as any).user._id.toString(), createdAt: Date.now() });

  return res.json({ success: true, data: { url: buildConsentUrl(config, state) } });
};

const frontendBase = (): string => process.env.FRONTEND_URL?.trim().replace(/\/$/, '') || '';

/**
 * Where the person's browser lands after the callback.
 *
 * This endpoint is reached by a redirect from Google, not by the app's own
 * fetch, so its response is a page the person sees — returning JSON would leave
 * them staring at `{"success":true}`. The outcome rides in the query string for
 * the settings page to report.
 */
const settingsRedirect = (outcome: 'declined' | 'failed' | 'expired'): string =>
  `${frontendBase()}/dashboard/settings?tab=calendar&calendar=${outcome}`;

/**
 * Google sends the person's browser back here, unauthenticated by necessity.
 *
 * Nothing is linked at this point. A consent link can be forwarded: if this
 * step stored the connection, anyone could start a consent for THEIR account,
 * send the link to a colleague, and have the colleague's Google Calendar
 * attached to it. Instead the code is handed to the app page in the URL
 * fragment (never sent to a server, kept out of logs), and the signed-in app
 * completes it with POST /complete — where the state must belong to the caller.
 */
export const completeAuthorization = async (req: Request, res: Response) => {
  const config = googleOAuthConfig();
  if (!config) return res.redirect(settingsRedirect('failed'));

  const { code, state, error: consentError } = req.query;

  if (consentError) {
    if (typeof state === 'string') pendingStates.delete(state);
    return res.redirect(settingsRedirect('declined'));
  }
  if (typeof code !== 'string' || typeof state !== 'string' || code.length > 2048 || state.length > 128) {
    return res.redirect(settingsRedirect('failed'));
  }

  sweepStates();
  if (!pendingStates.has(state)) return res.redirect(settingsRedirect('expired'));

  const fragment = new URLSearchParams({ calendarCode: code, calendarState: state }).toString();
  return res.redirect(`${frontendBase()}/dashboard/settings?tab=calendar#${fragment}`);
};

/**
 * Finish a consent: exchange the code and store the connection for the caller.
 * The state must have been issued to the caller, which is what ties the Google
 * account to the person who started the connection in this browser.
 */
export const finishAuthorization = async (req: Request, res: Response) => {
  const config = googleOAuthConfig();
  if (!config) {
    return res.status(503).json({ success: false, message: 'Google Calendar is not configured on this deployment.' });
  }

  const { code, state } = req.body ?? {};
  if (typeof code !== 'string' || typeof state !== 'string' || !code || code.length > 2048 || state.length > 128) {
    return res.status(400).json({ success: false, message: 'Missing authorisation code' });
  }

  sweepStates();
  const pending = pendingStates.get(state);
  // Single use, whatever the outcome below.
  pendingStates.delete(state);
  if (!pending) {
    return res.status(410).json({ success: false, code: 'CONSENT_EXPIRED', message: 'That connection attempt has expired. Please connect again.' });
  }
  const userId = String((req as any).user._id);
  if (pending.userId !== userId) {
    logger.warn('Calendar consent completed by a different user than started it', { startedBy: pending.userId, completedBy: userId });
    return res.status(403).json({ success: false, message: 'This connection was started by someone else. Start it again from your own settings.' });
  }

  try {
    const tokens = await exchangeCodeForTokens(config, code);

    await GoogleCalendarConnection.findOneAndUpdate(
      { user: userId },
      {
        user: userId,
        googleEmail: tokens.email,
        accessToken: sealToken(tokens.accessToken),
        refreshToken: sealToken(tokens.refreshToken),
        accessTokenExpiresAt: tokens.expiresAt,
        calendarId: 'primary',
        syncEnabled: true,
        lastSyncError: undefined,
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );

    return res.json({ success: true, data: { googleEmail: tokens.email } });
  } catch (error) {
    // Google's own error text is logged, not returned.
    logger.error(`Google authorisation failed: ${(error as Error)?.message}`);
    return res.status(502).json({ success: false, message: 'Google did not accept the authorisation. Please connect again.' });
  }
};

/** Pause or resume syncing, or point at a different calendar. */
export const updateConnection = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user._id;
    const connection = await GoogleCalendarConnection.findOne({ user: userId });
    if (!connection) return res.status(404).json({ success: false, message: 'No Google Calendar is connected' });

    if (req.body.syncEnabled !== undefined) {
      connection.syncEnabled = !!req.body.syncEnabled;
    }

    if (typeof req.body.calendarId === 'string' && req.body.calendarId.trim()) {
      const calendarId = req.body.calendarId.trim();
      // The requirement is absolute: the Holiday Calendar never syncs.
      assertNotHolidayCalendar(calendarId);
      connection.calendarId = calendarId;
    }

    await connection.save();
    return res.json({ success: true, data: connection.toJSON() });
  } catch (error) {
    if (error instanceof HolidayCalendarRefused) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    logger.error(`Calendar connection update failed: ${(error as Error)?.message}`);
    return res.status(500).json({ success: false, message: 'Could not update the calendar connection' });
  }
};

/** Forget the connection entirely. The Google-side grant is the person's to revoke. */
export const disconnect = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user._id;
    await GoogleCalendarConnection.deleteOne({ user: userId });
    return res.json({
      success: true,
      message: 'Disconnected. Revoke this app in your Google account settings to withdraw access entirely.',
    });
  } catch (error) {
    logger.error(`Calendar disconnect failed: ${(error as Error)?.message}`);
    return res.status(500).json({ success: false, message: 'Could not disconnect the calendar' });
  }
};

/** Pull the caller's Google events in as meetings. */
export const pullFromGoogle = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user._id;
    const result = await pullEvents(userId);
    return res.json({ success: true, data: result });
  } catch (error) {
    if (error instanceof HolidayCalendarRefused) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    logger.error(`Calendar pull failed: ${(error as Error)?.message}`);
    return res.status(500).json({ success: false, message: 'Could not read events from Google Calendar' });
  }
};
