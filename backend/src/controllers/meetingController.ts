//path: backend/src/controllers/meetingController.ts

import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Meeting, { IMeeting } from '../models/Meeting';
import User from '../models/User';
import { holdsAllPermissions } from '../utils/authorization';
import { parseDate } from '../utils/parseDate';
import { notify } from '../utils/realtime';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import { notifyUser } from '../services/notificationService';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import { logger } from '../utils/logger';
import type { INotification } from '../models/Notification';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Meeting scheduler: daily and monthly calendar views, scheduling, editing,
 * rescheduling, completion, cancellation, reminders and status.
 */

/**
 * Scope a meeting query to what the caller may see: their own meetings, unless
 * they hold `view_all_meetings`.
 *
 * An unscoped filter here would expose the whole organisation's calendar, so the
 * default is always restrictive.
 */
const visibilityFilter = (user: any): any => {
  if (holdsAllPermissions(user, ['view_all_meetings'])) return {};
  return {
    $or: [
      { organizer: user._id },
      { 'participants.user': user._id },
    ],
  };
};

const canSee = (user: any, meeting: { organizer: unknown; participants: Array<{ user: unknown }> }): boolean => {
  if (holdsAllPermissions(user, ['view_all_meetings'])) return true;
  const me = String(user._id);
  return String(meeting.organizer) === me || meeting.participants.some(p => String(p.user) === me);
};

/** May this caller edit, complete or cancel the meeting? Organiser, or a manage-all holder. */
const canModify = (user: any, meeting: { organizer: mongoose.Types.ObjectId }): boolean =>
  meeting.organizer.toString() === user._id.toString()
  || holdsAllPermissions(user, ['manage_all_meetings']);

/** Resolve and de-duplicate a participant id list, verifying each is an active account. */
const resolveParticipants = async (
  raw: unknown,
  caller: any,
): Promise<{ ids: string[] } | { error: string }> => {
  if (raw === undefined || raw === null) return { ids: [] };
  if (!Array.isArray(raw)) return { error: 'participants must be an array of user ids' };

  const ids = [...new Set(raw.map(String))];
  if (ids.some(id => !mongoose.isValidObjectId(id))) {
    return { error: 'participants contains an invalid user id' };
  }
  if (ids.length === 0) return { ids: [] };
  if (ids.length > 200) return { error: 'A meeting can have at most 200 participants' };

  const filter: Record<string, unknown> = { _id: { $in: ids }, status: 'active' };
  // Root is a system account; only root may invite it.
  if (caller?.role !== 'root') filter.role = { $ne: 'root' };
  const found = await User.countDocuments(filter);
  if (found !== ids.length) return { error: 'One or more participants do not exist or are inactive' };

  return { ids };
};

/**
 * A meeting link is rendered as a clickable href for every participant, so it
 * must be a web address — a `javascript:` or `data:` URL would run in their
 * session. Empty clears the link.
 */
const normaliseMeetingLink = (raw: unknown): { value: string | undefined } | { error: string } => {
  if (raw === undefined || raw === null) return { value: undefined };
  if (typeof raw !== 'string') return { error: 'meetingLink must be a URL' };
  const trimmed = raw.trim();
  if (!trimmed) return { value: '' };
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return { error: 'Meeting link must start with http:// or https://' };
    }
    return { value: url.href };
  } catch {
    return { error: 'Meeting link must be a valid http:// or https:// address' };
  }
};

/** "12 Dec 2026, 10:30 am IST" in the organisation's time zone. */
const formatWhen = (instant: Date, timeZone: string): string =>
  instant.toLocaleString('en-IN', {
    timeZone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  });

interface OverlapConflict {
  meetingId: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  /** Names of the attendees (organiser included) who are double-booked. */
  people: string[];
}

/**
 * Scheduled meetings that overlap [startsAt, endsAt) for any of `attendees`.
 * Meetings the caller cannot see are reported as "Busy", without their title.
 */
const findOverlaps = async (
  caller: any,
  attendees: string[],
  startsAt: Date,
  endsAt: Date,
  excludeId?: unknown,
): Promise<OverlapConflict[]> => {
  if (attendees.length === 0) return [];
  const filter: any = {
    status: 'scheduled',
    startsAt: { $lt: endsAt },
    endsAt: { $gt: startsAt },
    $or: [
      { organizer: { $in: attendees } },
      { 'participants.user': { $in: attendees } },
    ],
  };
  if (excludeId) filter._id = { $ne: excludeId };

  const clashes = await Meeting.find(filter)
    .select('title startsAt endsAt organizer participants')
    .sort({ startsAt: 1 })
    .limit(20)
    .lean<Array<Pick<IMeeting, 'title' | 'startsAt' | 'endsAt' | 'organizer' | 'participants'> & { _id: mongoose.Types.ObjectId }>>();
  if (clashes.length === 0) return [];

  const attendeeSet = new Set(attendees);
  const affectedIds = new Set<string>();
  const perMeeting = clashes.map((m) => {
    const involved = [String(m.organizer), ...m.participants.map(p => String(p.user))]
      .filter(id => attendeeSet.has(id));
    involved.forEach(id => affectedIds.add(id));
    return { meeting: m, involved: [...new Set(involved)] };
  });

  const names = new Map<string, string>();
  const users = await User.find({ _id: { $in: [...affectedIds] } }).select('name email').lean<Array<{ _id: unknown; name?: string; email?: string }>>();
  users.forEach(u => names.set(String(u._id), u.name || u.email || 'A participant'));
  const me = String(caller._id);

  return perMeeting.map(({ meeting, involved }) => ({
    meetingId: String(meeting._id),
    title: canSee(caller, meeting) ? meeting.title : 'Busy',
    startsAt: meeting.startsAt,
    endsAt: meeting.endsAt,
    people: involved.map(id => (id === me ? 'You' : names.get(id) ?? 'A participant')),
  }));
};

const overlapResponse = (res: Response, conflicts: OverlapConflict[]) =>
  res.status(409).json({
    success: false,
    code: 'MEETING_OVERLAP',
    message: 'This time clashes with other meetings. Send allowOverlap to schedule it anyway.',
    conflicts,
  });

/** Who should hear about changes to a meeting: everyone on it. */
const audienceOf = (meeting: { organizer: unknown; participants: Array<{ user: unknown }> }): string[] =>
  [...new Set([String(meeting.organizer), ...meeting.participants.map(p => String(p.user))])];

/** Tell open calendars to refetch. Ids and status only. */
const signalChange = (meeting: any, extraUsers: string[] = []): void => {
  notify(
    'meeting:changed',
    { meetingId: String(meeting._id), status: meeting.status },
    { users: [...audienceOf(meeting), ...extraUsers] },
  );
};

/**
 * Deliver a meeting notification to `recipients`. Fire-and-forget by design: a
 * notification failure must not fail the scheduling request that triggered it.
 */
async function notifyMeeting(
  meeting: any,
  recipients: string[],
  type: INotification['type'],
  title: string,
  message: string,
  skipUserId?: string,
): Promise<void> {
  try {
    const targets = [...new Set(recipients)].filter(id => id && id !== skipUserId);
    await Promise.all(targets.map((userId) =>
      notifyUser({
        userId,
        type,
        title,
        message,
        category: 'meetings',
        meetingId: meeting._id,
        email: { linkPath: '/dashboard/meetings' },
      })
    ));
  } catch (error: any) {
    logger.warn('Meeting notification delivery failed', { error: error?.message });
  }
}

/**
 * Meetings in a range. `date=YYYY-MM-DD` gives the daily view; `month`+`year`
 * gives the monthly view. Defaults to the current month.
 */
export const getMeetings = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const { status } = req.query;

    let start: Date;
    let end: Date;

    if (req.query.date !== undefined) {
      const day = parseDate(req.query.date);
      if (!day) return res.status(400).json({ success: false, message: 'Invalid date' });
      // Same reasoning as the month window below: the viewer's day is not the
      // server's day. Pad a day either side; the client narrows to its own day.
      const dayStartUtc = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate());
      start = new Date(dayStartUtc - DAY_MS);
      end = new Date(dayStartUtc + 2 * DAY_MS);
    } else {
      const now = new Date();
      const year = req.query.year === undefined ? now.getFullYear() : Number(req.query.year);
      const month = req.query.month === undefined ? now.getMonth() + 1 : Number(req.query.month);
      if (!Number.isInteger(year) || year < 2000 || year > 2200
        || !Number.isInteger(month) || month < 1 || month > 12) {
        return res.status(400).json({ success: false, message: 'Invalid month or year' });
      }
      // A meeting is an instant, and the client paints it on the viewer's local
      // calendar day — so "August" means August in the viewer's timezone, which
      // this process cannot know. Pad a day either side (max real offset is
      // under 14h) so the boundary is always covered, and let the client narrow
      // to its own month.
      start = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0) - DAY_MS);
      end = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0) + DAY_MS);
    }

    const filter: any = {
      ...visibilityFilter(user),
      startsAt: { $gte: start, $lt: end },
    };
    if (status === 'scheduled' || status === 'cancelled' || status === 'completed') {
      filter.status = status;
    }

    const meetings = await Meeting.find(filter)
      .populate('organizer', 'name email')
      .populate('participants.user', 'name email')
      .sort({ startsAt: 1 })
      .limit(1000)
      .lean();

    res.json({ success: true, data: meetings });
  } catch (error: any) {
    logger.error('Error fetching meetings', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error fetching meetings' });
  }
};

export const getMeetingById = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const meeting = await Meeting.findOne({
      _id: req.params.id,
      ...visibilityFilter(user),
    })
      .populate('organizer', 'name email')
      .populate('participants.user', 'name email')
      .lean();

    // 404 rather than 403: confirming a meeting exists that the caller may not see
    // is itself a disclosure about someone else's calendar.
    if (!meeting) return res.status(404).json({ success: false, message: 'Meeting not found' });

    res.json({ success: true, data: meeting });
  } catch (error: any) {
    logger.error('Error fetching meeting', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error fetching meeting' });
  }
};


/**
 * Mirror a meeting into the organiser's Google Calendar, if they have connected
 * one.
 *
 * Fire-and-forget in the sense that matters: pushMeeting records its own
 * failures on the connection and never throws, so an unreachable Google cannot
 * fail the scheduling request that triggered it. Only the organiser's calendar
 * is written — a participant's calendar is theirs, and this app holds no
 * consent to write to it.
 */
async function mirrorToGoogle(meeting: any, action: 'upsert' | 'remove'): Promise<void> {
  try {
    const organizerId = (meeting.organizer as any)?._id ?? meeting.organizer;
    const { pushMeeting, removeMeeting } = await import('../services/googleCalendarService');
    if (action === 'remove') {
      await removeMeeting(organizerId, meeting._id.toString());
    } else {
      await pushMeeting(organizerId, meeting);
    }
  } catch (error) {
    logger.warn('Google Calendar mirror failed (non-critical)', { error: (error as Error)?.message });
  }
}

const parseReminder = (raw: unknown, fallback: number): number | null => {
  const reminder = raw === undefined ? fallback : Number(raw);
  return Number.isInteger(reminder) && reminder >= 0 && reminder <= 10080 ? reminder : null;
};

export const createMeeting = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const { title, description, agenda, location, reminderMinutesBefore } = req.body;

    if (typeof title !== 'string' || !title.trim()) {
      return res.status(400).json({ success: false, message: 'Title is required' });
    }

    const startsAt = parseDate(req.body.startsAt);
    const endsAt = parseDate(req.body.endsAt);
    if (!startsAt || !endsAt) {
      return res.status(400).json({ success: false, message: 'startsAt and endsAt must be valid dates' });
    }
    if (endsAt <= startsAt) {
      return res.status(400).json({ success: false, message: 'endsAt must be after startsAt' });
    }

    const participants = await resolveParticipants(req.body.participants, user);
    if ('error' in participants) {
      return res.status(400).json({ success: false, message: participants.error });
    }

    const link = normaliseMeetingLink(req.body.meetingLink);
    if ('error' in link) return res.status(400).json({ success: false, message: link.error });

    const reminder = parseReminder(reminderMinutesBefore, 15);
    if (reminder === null) {
      return res.status(400).json({
        success: false,
        message: 'reminderMinutesBefore must be a whole number of minutes between 0 and 10080',
      });
    }

    const organizerId = user._id.toString();
    // The organiser is excluded from their own participant list — they are on
    // the meeting by virtue of organising it.
    const participantIds = participants.ids.filter(id => id !== organizerId);

    if (req.body.allowOverlap !== true) {
      const conflicts = await findOverlaps(user, [organizerId, ...participantIds], startsAt, endsAt);
      if (conflicts.length) return overlapResponse(res, conflicts);
    }

    const meeting = await Meeting.create({
      title: title.trim(),
      description: typeof description === 'string' ? description.trim() : undefined,
      agenda: typeof agenda === 'string' ? agenda.trim() : undefined,
      organizer: user._id,
      participants: participantIds.map(id => ({ user: id as any, response: 'pending' as const })),
      startsAt,
      endsAt,
      location: typeof location === 'string' ? location.trim() : undefined,
      meetingLink: link.value || undefined,
      status: 'scheduled',
      reminderMinutesBefore: reminder,
    });

    const timeZone = await resolveOrgTimeZone();
    await notifyMeeting(
      meeting,
      participantIds,
      'MEETING_SCHEDULED',
      'Meeting scheduled',
      `You are invited to "${meeting.title}" on ${formatWhen(meeting.startsAt, timeZone)}`,
    );
    signalChange(meeting);

    await mirrorToGoogle(meeting, 'upsert');

    res.status(201).json({ success: true, data: meeting });
  } catch (error: any) {
    logger.error('Error creating meeting', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error creating meeting' });
  }
};

/**
 * Edit or reschedule a meeting. Status changes go through /complete and
 * /cancel; this endpoint only edits details, time and the invite list.
 */
export const updateMeeting = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const meeting = await Meeting.findById(req.params.id);
    if (!meeting || !canSee(user, meeting)) {
      return res.status(404).json({ success: false, message: 'Meeting not found' });
    }

    if (!canModify(user, meeting)) {
      return res.status(403).json({ success: false, message: 'You cannot modify this meeting' });
    }
    if (meeting.status !== 'scheduled') {
      return res.status(409).json({
        success: false,
        message: meeting.status === 'cancelled'
          ? 'A cancelled meeting cannot be edited; schedule a new one'
          : 'A completed meeting cannot be edited',
      });
    }

    if (req.body.status !== undefined && req.body.status !== 'scheduled') {
      return res.status(400).json({
        success: false,
        message: 'Use the complete or cancel action to change a meeting status',
      });
    }

    const before = {
      startsAt: meeting.startsAt.getTime(),
      endsAt: meeting.endsAt.getTime(),
      location: meeting.location ?? '',
      meetingLink: meeting.meetingLink ?? '',
      participants: new Set(meeting.participants.map(p => p.user.toString())),
    };

    if (req.body.title !== undefined) {
      if (typeof req.body.title !== 'string' || !req.body.title.trim()) {
        return res.status(400).json({ success: false, message: 'Title cannot be empty' });
      }
      meeting.title = req.body.title.trim();
    }
    if (typeof req.body.description === 'string') meeting.description = req.body.description.trim();
    if (typeof req.body.agenda === 'string') meeting.agenda = req.body.agenda.trim();
    if (typeof req.body.location === 'string') meeting.location = req.body.location.trim();
    if (req.body.meetingLink !== undefined) {
      const link = normaliseMeetingLink(req.body.meetingLink);
      if ('error' in link) return res.status(400).json({ success: false, message: link.error });
      meeting.meetingLink = link.value || undefined;
    }

    if (req.body.startsAt !== undefined) {
      const startsAt = parseDate(req.body.startsAt);
      if (!startsAt) return res.status(400).json({ success: false, message: 'Invalid startsAt' });
      meeting.startsAt = startsAt;
    }
    if (req.body.endsAt !== undefined) {
      const endsAt = parseDate(req.body.endsAt);
      if (!endsAt) return res.status(400).json({ success: false, message: 'Invalid endsAt' });
      meeting.endsAt = endsAt;
    }
    if (meeting.endsAt <= meeting.startsAt) {
      return res.status(400).json({ success: false, message: 'endsAt must be after startsAt' });
    }
    const timeChanged = meeting.startsAt.getTime() !== before.startsAt || meeting.endsAt.getTime() !== before.endsAt;

    if (req.body.participants !== undefined) {
      const participants = await resolveParticipants(req.body.participants, user);
      if ('error' in participants) {
        return res.status(400).json({ success: false, message: participants.error });
      }
      const existing = new Map(meeting.participants.map(p => [p.user.toString(), p]));
      meeting.participants = participants.ids
        .filter(id => id !== meeting.organizer.toString())
        // Preserve the response of anyone already invited; re-inviting them
        // should not silently reset an acceptance to pending.
        .map(id => existing.get(id) ?? ({ user: id as any, response: 'pending' as const })) as any;
    }

    if (req.body.reminderMinutesBefore !== undefined) {
      const reminder = parseReminder(req.body.reminderMinutesBefore, meeting.reminderMinutesBefore);
      if (reminder === null) {
        return res.status(400).json({
          success: false,
          message: 'reminderMinutesBefore must be a whole number of minutes between 0 and 10080',
        });
      }
      meeting.reminderMinutesBefore = reminder;
    }

    const after = new Set(meeting.participants.map(p => p.user.toString()));
    const added = [...after].filter(id => !before.participants.has(id));
    const removed = [...before.participants].filter(id => !after.has(id));

    // Only the people whose calendars actually change are checked: everyone if
    // the time moved, otherwise just the newcomers.
    const toCheck = timeChanged
      ? [meeting.organizer.toString(), ...after]
      : added;
    if (toCheck.length && req.body.allowOverlap !== true) {
      const conflicts = await findOverlaps(user, toCheck, meeting.startsAt, meeting.endsAt, meeting._id);
      if (conflicts.length) return overlapResponse(res, conflicts);
    }

    // Moving the meeting re-arms the reminder; without this a rescheduled meeting
    // keeps its already-sent marker and nobody is told about the new time.
    if (timeChanged) meeting.reminderSentAt = undefined;

    await meeting.save();

    const timeZone = await resolveOrgTimeZone();
    const when = formatWhen(meeting.startsAt, timeZone);
    const actorId = user._id.toString();
    const stayed = [...after].filter(id => before.participants.has(id));
    const placeChanged = (meeting.location ?? '') !== before.location || (meeting.meetingLink ?? '') !== before.meetingLink;

    if (added.length) {
      await notifyMeeting(meeting, added, 'MEETING_SCHEDULED', 'Meeting invitation',
        `You are invited to "${meeting.title}" on ${when}`, actorId);
    }
    if (removed.length) {
      await notifyMeeting(meeting, removed, 'MEETING_REMOVED', 'Removed from meeting',
        `You are no longer invited to "${meeting.title}" on ${when}`, actorId);
    }
    if (timeChanged || placeChanged) {
      const message = timeChanged
        ? `"${meeting.title}" has moved to ${when}`
        : `"${meeting.title}" on ${when} has a new location or link`;
      await notifyMeeting(meeting, [meeting.organizer.toString(), ...stayed],
        'MEETING_UPDATED', timeChanged ? 'Meeting rescheduled' : 'Meeting updated', message, actorId);
    }
    signalChange(meeting, removed);

    // Any edit, not just a time change: a renamed or relocated meeting is wrong
    // in Google until it is pushed again.
    await mirrorToGoogle(meeting, 'upsert');

    res.json({ success: true, data: meeting });
  } catch (error: any) {
    logger.error('Error updating meeting', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error updating meeting' });
  }
};

/** Mark a meeting as held. Only once it has started. */
export const completeMeeting = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const meeting = await Meeting.findById(req.params.id);
    if (!meeting || !canSee(user, meeting)) {
      return res.status(404).json({ success: false, message: 'Meeting not found' });
    }
    if (!canModify(user, meeting)) {
      return res.status(403).json({ success: false, message: 'You cannot complete this meeting' });
    }
    if (meeting.startsAt.getTime() > Date.now()) {
      return res.status(400).json({ success: false, message: 'A meeting can be marked complete only after it has started' });
    }

    const updated = await transition(Meeting, meeting._id, 'scheduled', {
      $set: { status: 'completed', reminderSentAt: meeting.reminderSentAt ?? new Date() },
    });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);

    signalChange(updated);
    res.json({ success: true, data: updated });
  } catch (error: any) {
    logger.error('Error completing meeting', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error completing meeting' });
  }
};

/** Cancel a meeting. Kept separate from update so a reason can be required. */
export const cancelMeeting = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const { reason } = req.body;

    const meeting = await Meeting.findById(req.params.id);
    if (!meeting || !canSee(user, meeting)) {
      return res.status(404).json({ success: false, message: 'Meeting not found' });
    }

    if (!canModify(user, meeting)) {
      return res.status(403).json({ success: false, message: 'You cannot cancel this meeting' });
    }

    const trimmedReason = typeof reason === 'string' ? reason.trim() : '';
    if (!trimmedReason) {
      return res.status(400).json({
        success: false,
        message: 'A reason is required to cancel a meeting',
      });
    }

    const now = new Date();
    const updated = await transition(Meeting, meeting._id, 'scheduled', {
      $set: {
        status: 'cancelled',
        cancellationReason: trimmedReason.slice(0, 2000),
        cancelledBy: user._id,
        cancelledAt: now,
        // Stops the reminder cron picking it up.
        reminderSentAt: now,
      },
    });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);

    const timeZone = await resolveOrgTimeZone();
    await notifyMeeting(
      updated,
      audienceOf(updated),
      'MEETING_CANCELLED',
      'Meeting cancelled',
      `"${updated.title}" on ${formatWhen(updated.startsAt, timeZone)} was cancelled: ${trimmedReason}`,
      user._id.toString(),
    );
    signalChange(updated);

    await mirrorToGoogle(updated, 'remove');

    res.json({ success: true, data: updated });
  } catch (error: any) {
    logger.error('Error cancelling meeting', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error cancelling meeting' });
  }
};

/** Accept or decline an invitation. Participants only. */
export const respondToMeeting = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const { response } = req.body;

    if (response !== 'accepted' && response !== 'declined') {
      return res.status(400).json({
        success: false,
        message: "response must be either 'accepted' or 'declined'",
      });
    }

    const meeting = await Meeting.findById(req.params.id);
    if (!meeting) return res.status(404).json({ success: false, message: 'Meeting not found' });
    if (meeting.status !== 'scheduled') {
      return res.status(409).json({ success: false, message: `This meeting is ${meeting.status}` });
    }

    const participant = meeting.participants.find(p => p.user.toString() === user._id.toString());
    if (!participant) {
      return res.status(403).json({ success: false, message: 'You are not a participant in this meeting' });
    }

    participant.response = response;
    participant.respondedAt = new Date();
    await meeting.save();

    notify(
      'meeting:responded',
      { meetingId: String(meeting._id), response, userId: String(user._id) },
      { users: [meeting.organizer] },
    );

    res.json({ success: true, data: meeting });
  } catch (error: any) {
    logger.error('Error responding to meeting', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error responding to meeting' });
  }
};

/**
 * Send reminders for meetings whose reminder window has opened. Driven by the
 * cron in utils/cronJobs.
 *
 * `reminderSentAt` is set before the sends complete so a slow run overlapping the
 * next tick cannot remind everyone twice.
 */
export const sendDueMeetingReminders = async (): Promise<number> => {
  const now = new Date();

  // Candidates: scheduled, not yet reminded, and starting within the largest
  // configured window. The per-meeting window is checked below.
  const candidates = await Meeting.find({
    status: 'scheduled',
    reminderSentAt: { $exists: false },
    reminderMinutesBefore: { $gt: 0 },
    startsAt: { $gt: now },
  })
    .select('title startsAt reminderMinutesBefore participants organizer')
    .limit(200);

  let sent = 0;
  const timeZone = await resolveOrgTimeZone();

  for (const meeting of candidates) {
    const dueAt = new Date(meeting.startsAt.getTime() - meeting.reminderMinutesBefore * 60_000);
    if (dueAt > now) continue;

    // Claim it first, conditionally, so two workers cannot both send.
    const claimed = await Meeting.findOneAndUpdate(
      { _id: meeting._id, reminderSentAt: { $exists: false } },
      { reminderSentAt: now },
      { new: true },
    );
    if (!claimed) continue;

    // Declined invitees asked not to come; don't remind them.
    const recipients = [
      meeting.organizer.toString(),
      ...meeting.participants.filter(p => p.response !== 'declined').map(p => p.user.toString()),
    ];
    await notifyMeeting(
      meeting,
      recipients,
      'MEETING_SCHEDULED',
      'Meeting reminder',
      `"${meeting.title}" starts at ${formatWhen(meeting.startsAt, timeZone)}`,
    );
    sent += 1;
  }

  return sent;
};
