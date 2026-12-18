import { Request, Response } from 'express';
import fs from 'fs';
import mongoose from 'mongoose';
import PDFDocument from 'pdfkit';
import AppointmentLetter, {
  APPOINTMENT_LETTER_STATUSES,
  EMPLOYMENT_TYPES,
  IAppointmentLetter,
} from '../models/AppointmentLetter';
import TeamMember from '../models/TeamMember';
import Location from '../models/Location';
import AdminSettings, { resolveOrgTimeZone } from '../models/AdminSettings';
import { nextSequence } from '../models/Counter';
import { zonedParts } from '../constants/workingHours';
import { pickFields } from '../utils/pickFields';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import { holdsAllPermissions, isRoot, refuseSelfDecision } from '../utils/authorization';
import { recordHRAudit } from '../utils/hrAudit';
import { searchRegex } from '../utils/textSafety';
import { getPaginationOptions, createPaginatedResponse } from '../utils/pagination';
import { findLinkedTeamMemberId } from '../utils/teamMemberResolver';
import { notify } from '../utils/realtime';
import { notifyPeople } from '../services/peopleNotifications';
import { logger } from '../utils/logger';

/**
 * Appointment letters for team members.
 *
 * Staff with `view_appointment_letters` read every letter; `create_appointment_letter`
 * drafts, edits, issues and revokes. A team member sees their own letter once it
 * has been issued — never a draft — and accepts it. Pay (CTC and its breakup)
 * goes only to those audiences.
 */

const DEFAULT_COMPANY_NAME = 'Kaizenith Technologies Pvt Ltd';
const PLACEHOLDER_COMPANY_NAMES = new Set(['', 'your company']);
const MEMBER_SELECT = 'firstName lastName teamMemberId position department status userId';
const MIN_REASON_LENGTH = 5;
const LETTER_AUDIENCE = ['view_appointment_letters', 'create_appointment_letter'] as const;

/** Body fields a draft may carry. Status, numbering and audit fields are server-owned. */
const CONTENT_FIELDS = [
  'teamMember', 'candidateName', 'fatherName', 'candidateAddress', 'designation', 'department',
  'employmentType', 'joiningDate', 'workLocation', 'reportingManager', 'ctcAnnualPaise', 'ctcBreakup',
  'probationMonths', 'noticePeriodDays', 'workingHours', 'identifiers', 'terms', 'signatoryName',
  'signatoryDesignation', 'letterDate',
] as const;

const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

class LetterInputError extends Error {}

const readText = (value: unknown, max = 500): string =>
  (typeof value === 'string' ? value.trim().slice(0, max) : '');

const isOneOf = <T extends string>(value: unknown, allowed: readonly T[]): value is T =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value);

const memberName = (m: { firstName?: string; lastName?: string } | null | undefined): string =>
  `${m?.firstName ?? ''} ${m?.lastName ?? ''}`.trim();

const formatAddress = (address: any): string =>
  address
    ? [address.street, address.city, address.state, address.zipCode, address.country]
      .filter((part) => typeof part === 'string' && part.trim())
      .join(', ')
    : '';

const canReadAll = (user: unknown): boolean =>
  isRoot(user as any) || LETTER_AUDIENCE.some((p) => holdsAllPermissions(user, [p]));

const readPaise = (value: unknown, label: string): number | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new LetterInputError(`${label} must be a whole number of paise, not negative`);
  return n;
};

const readDate = (value: unknown, label: string): Date | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const d = new Date(value as string);
  if (Number.isNaN(d.getTime())) throw new LetterInputError(`${label} is not a valid date`);
  return d;
};

const readWhole = (value: unknown, label: string, max: number): number | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > max) throw new LetterInputError(`${label} must be a whole number between 0 and ${max}`);
  return n;
};

/**
 * Identity numbers a letter may carry. Aadhaar is accepted as its last four
 * digits only: a full number is refused rather than truncated, so nobody
 * believes it was stored.
 */
function readIdentifiers(raw: unknown): IAppointmentLetter['identifiers'] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object') throw new LetterInputError('Identifiers must be an object');
  const source = raw as Record<string, unknown>;
  const out: Record<string, string> = {};

  const pan = readText(source.pan, 20).toUpperCase().replace(/\s+/g, '');
  if (pan) {
    if (!PAN_PATTERN.test(pan)) throw new LetterInputError('PAN must look like ABCDE1234F');
    out.pan = pan;
  }

  if ('aadhaar' in source || 'aadhaarNumber' in source) {
    throw new LetterInputError('Only the last four digits of Aadhaar may be recorded');
  }
  const aadhaar = readText(source.aadhaarLast4, 20).replace(/[\s-]+/g, '');
  if (aadhaar) {
    if (/^\d{12}$/.test(aadhaar)) throw new LetterInputError('Enter only the last four digits of Aadhaar, not the full number');
    if (!/^\d{4}$/.test(aadhaar)) throw new LetterInputError('Aadhaar (last four digits) must be four digits');
    out.aadhaarLast4 = aadhaar;
  }

  const uan = readText(source.uan, 20).replace(/\s+/g, '');
  if (uan) {
    if (!/^\d{12}$/.test(uan)) throw new LetterInputError('UAN must be 12 digits');
    out.uan = uan;
  }
  return out;
}

function readBreakup(raw: unknown): IAppointmentLetter['ctcBreakup'] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) throw new LetterInputError('CTC breakup must be a list');
  if (raw.length > 30) throw new LetterInputError('CTC breakup can have at most 30 components');
  return raw.map((row, index) => {
    const label = readText((row as any)?.label, 80);
    if (!label) throw new LetterInputError(`Breakup line ${index + 1} needs a label`);
    const annualPaise = readPaise((row as any)?.annualPaise, `Breakup line "${label}"`);
    if (annualPaise === undefined) throw new LetterInputError(`Breakup line "${label}" needs an amount`);
    return { label, annualPaise };
  });
}

/** An active member's record, with the reporting manager's name and work location resolved. */
async function loadActiveMember(id: unknown) {
  if (typeof id !== 'string' || !mongoose.isValidObjectId(id)) return null;
  const member = await TeamMember.findOne({ _id: id, status: 'active' })
    .select('firstName lastName position department hireDate manager address locationId userId')
    .lean();
  if (!member) return null;
  const [manager, location] = await Promise.all([
    member.manager ? TeamMember.findById(member.manager).select('firstName lastName').lean() : null,
    (member as any).locationId ? Location.findById((member as any).locationId).select('name').lean() : null,
  ]);
  return { member, managerName: memberName(manager), locationName: (location as any)?.name as string | undefined };
}

/**
 * Validate a create/update body into the fields to write. `prefill` supplies
 * what the member record already says, for any field the body leaves out.
 */
function buildContent(body: Record<string, any>, prefill?: Record<string, unknown>): Record<string, unknown> {
  const raw = pickFields(body, CONTENT_FIELDS);
  const out: Record<string, unknown> = { ...(prefill ?? {}) };

  for (const key of ['candidateName', 'fatherName', 'designation', 'department', 'workLocation', 'workingHours', 'signatoryName', 'signatoryDesignation'] as const) {
    if (key in raw) out[key] = readText(raw[key], 200) || undefined;
  }
  if ('candidateAddress' in raw) out.candidateAddress = readText(raw.candidateAddress, 500) || undefined;
  if ('terms' in raw) out.terms = readText(raw.terms, 10000) || undefined;

  if ('employmentType' in raw) {
    if (!isOneOf(raw.employmentType, EMPLOYMENT_TYPES)) {
      throw new LetterInputError(`Employment type must be one of: ${EMPLOYMENT_TYPES.join(', ')}`);
    }
    out.employmentType = raw.employmentType;
  }
  if ('joiningDate' in raw) out.joiningDate = readDate(raw.joiningDate, 'Joining date');
  if ('letterDate' in raw) out.letterDate = readDate(raw.letterDate, 'Letter date');
  if ('probationMonths' in raw) out.probationMonths = readWhole(raw.probationMonths, 'Probation (months)', 24);
  if ('noticePeriodDays' in raw) out.noticePeriodDays = readWhole(raw.noticePeriodDays, 'Notice period (days)', 365);
  if ('identifiers' in raw) out.identifiers = readIdentifiers(raw.identifiers);
  if ('reportingManager' in raw) {
    const id = readText(raw.reportingManager, 40);
    if (id && !mongoose.isValidObjectId(id)) throw new LetterInputError('Invalid reporting manager');
    out.reportingManager = id || undefined;
  }

  if ('ctcAnnualPaise' in raw) out.ctcAnnualPaise = readPaise(raw.ctcAnnualPaise, 'Annual CTC');
  if ('ctcBreakup' in raw) out.ctcBreakup = readBreakup(raw.ctcBreakup);
  const breakup = out.ctcBreakup as IAppointmentLetter['ctcBreakup'];
  if (breakup && breakup.length > 0) {
    const total = breakup.reduce((sum, row) => sum + row.annualPaise, 0);
    if (out.ctcAnnualPaise === undefined) out.ctcAnnualPaise = total;
    else if (out.ctcAnnualPaise !== total) {
      throw new LetterInputError('The CTC breakup must add up to the annual CTC');
    }
  }
  return out;
}

/** What the member record says, as letter fields. */
function prefillFrom(found: NonNullable<Awaited<ReturnType<typeof loadActiveMember>>>): Record<string, unknown> {
  const { member, managerName, locationName } = found;
  return {
    teamMember: member._id,
    candidateName: memberName(member),
    candidateAddress: formatAddress((member as any).address) || undefined,
    designation: member.position || undefined,
    department: member.department || undefined,
    joiningDate: member.hireDate || undefined,
    reportingManager: member.manager || undefined,
    reportingManagerName: managerName || undefined,
    workLocation: locationName || undefined,
  };
}

/** Is this letter about the signed-in member? */
async function isOwnLetter(req: Request, letter: { teamMember?: unknown }): Promise<boolean> {
  if (!letter.teamMember) return false;
  const own = await findLinkedTeamMemberId(req.user as any);
  return !!own && String(own) === String((letter.teamMember as any)?._id ?? letter.teamMember);
}

/**
 * The response shape: legacy rows mapped onto the current fields and `cnic`
 * never returned. Callers reach here only as letters staff or as the member,
 * the two audiences entitled to the pay figures.
 */
function present(letter: any) {
  const out: Record<string, any> = { ...letter };
  const isLegacy = !letter.teamMember && (letter.teamMemberName || letter.cnic || letter.salary !== undefined);
  if (isLegacy) {
    out.isLegacy = true;
    out.candidateName = letter.candidateName || letter.teamMemberName;
    out.candidateAddress = letter.candidateAddress || letter.teamMemberAddress;
    out.reportingManagerName = letter.reportingManagerName || letter.reportingTo;
    if (typeof letter.salary === 'number') out.legacySalaryRupees = letter.salary;
    out.legacyProbationPeriod = letter.probationPeriod;
  }
  out.status = letter.status ?? (isLegacy ? 'issued' : 'draft');
  for (const field of ['cnic', 'teamMemberName', 'teamMemberAddress', 'salary', 'salaryInWords', 'reportingTo', 'probationPeriod']) {
    delete out[field];
  }
  return out;
}

const populateLetter = (query: any) =>
  query
    .populate('teamMember', MEMBER_SELECT)
    .populate('reportingManager', 'firstName lastName')
    .populate('generatedBy', 'name')
    .populate('issuedBy', 'name')
    .populate('revokedBy', 'name');

async function memberUserId(teamMemberId: unknown): Promise<unknown> {
  if (!teamMemberId) return null;
  const m = await TeamMember.findById(teamMemberId).select('userId').lean();
  return m?.userId ?? null;
}

async function signal(letter: { _id?: unknown; status?: string; teamMember?: unknown }, includeMember: boolean) {
  const userId = includeMember ? await memberUserId(letter.teamMember) : null;
  notify('appointmentLetter:changed', { _id: String(letter._id), status: letter.status ?? null }, {
    users: userId ? [userId as any] : [],
    permissions: [...LETTER_AUDIENCE],
  });
}

const sendError = (res: Response, error: unknown, fallback: string) => {
  if (error instanceof LetterInputError) return res.status(400).json({ message: error.message });
  if (error instanceof mongoose.Error.ValidationError) {
    return res.status(400).json({ message: Object.values(error.errors)[0]?.message ?? 'Some details were not accepted' });
  }
  logger.error(`${fallback}: ${(error as Error)?.message}`);
  return res.status(500).json({ message: fallback });
};

// ── Reads ────────────────────────────────────────────────────────────────────

export const getAllAppointmentLetters = async (req: Request, res: Response) => {
  try {
    const filter: Record<string, any> = {};
    const status = readText(req.query.status, 20);
    if (status) {
      if (!isOneOf(status, APPOINTMENT_LETTER_STATUSES)) return res.status(400).json({ message: 'Unknown status' });
      // Legacy rows carry no status and read as issued.
      filter.status = status === 'issued' ? { $in: ['issued', null] } : status;
    }
    const teamMember = readText(req.query.teamMember, 40);
    if (teamMember) {
      if (!mongoose.isValidObjectId(teamMember)) return res.status(400).json({ message: 'Invalid team member' });
      filter.teamMember = teamMember;
    }
    const pattern = searchRegex(req.query.search);
    if (pattern) {
      filter.$or = [
        { letterNumber: pattern }, { candidateName: pattern }, { teamMemberName: pattern },
        { designation: pattern }, { department: pattern },
      ];
    }

    const { page, limit, skip } = getPaginationOptions(req);
    const [rows, total] = await Promise.all([
      populateLetter(AppointmentLetter.find(filter)).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      AppointmentLetter.countDocuments(filter),
    ]);
    res.json(createPaginatedResponse(rows.map((row: any) => present(row)), total, { page, limit, skip }));
  } catch (error) {
    sendError(res, error, 'Error loading appointment letters');
  }
};

/** The caller's own issued or accepted letters. */
export const getMyAppointmentLetters = async (req: Request, res: Response) => {
  try {
    const own = await findLinkedTeamMemberId(req.user as any);
    if (!own) return res.json({ data: [] });
    const rows = await populateLetter(
      AppointmentLetter.find({ teamMember: own, status: { $in: ['issued', 'accepted'] } }),
    ).sort({ issuedAt: -1 }).limit(20).lean();
    res.json({ data: rows.map((row: any) => present(row)) });
  } catch (error) {
    sendError(res, error, 'Error loading your appointment letters');
  }
};

/**
 * A letter the caller may see, or null with the response already sent. Staff
 * see every letter; the member sees their own once it is issued. Anyone else
 * is told it does not exist.
 */
async function loadVisible(req: Request, res: Response): Promise<{ letter: any; own: boolean } | null> {
  const letter = await populateLetter(AppointmentLetter.findById(req.params.id)).lean();
  if (!letter) {
    res.status(404).json({ message: 'Letter not found' });
    return null;
  }
  const own = await isOwnLetter(req, letter);
  const status = letter.status ?? 'issued';
  // Their own draft stays hidden from a member even when they hold letter permissions.
  const ownDraft = own && status === 'draft' && !isRoot(req.user as any);
  if (canReadAll(req.user) && !ownDraft) return { letter, own };
  if (own && ['issued', 'accepted'].includes(status)) return { letter, own };
  res.status(404).json({ message: 'Letter not found' });
  return null;
}

export const getAppointmentLetterById = async (req: Request, res: Response) => {
  try {
    const found = await loadVisible(req, res);
    if (!found) return;
    res.json({ data: present(found.letter) });
  } catch (error) {
    sendError(res, error, 'Error loading the appointment letter');
  }
};

// ── Writes ───────────────────────────────────────────────────────────────────

export const createAppointmentLetter = async (req: Request, res: Response) => {
  try {
    const found = await loadActiveMember(req.body?.teamMember);
    if (!found) return res.status(400).json({ message: 'Choose an active team member' });
    const refusal = await refuseSelfDecision(req.user, { teamMemberId: found.member._id });
    if (refusal) return res.status(403).json({ message: 'You cannot prepare your own appointment letter' });

    const content = buildContent(req.body ?? {}, prefillFrom(found));
    content.teamMember = found.member._id;
    if (!content.designation) return res.status(400).json({ message: 'Designation is required' });
    if (!content.department) return res.status(400).json({ message: 'Department is required' });
    if (!content.joiningDate) return res.status(400).json({ message: 'Joining date is required' });
    if (content.reportingManager && String(content.reportingManager) !== String(found.member.manager ?? '')) {
      const manager = await TeamMember.findById(content.reportingManager).select('firstName lastName').lean();
      if (!manager) return res.status(400).json({ message: 'Reporting manager not found' });
      content.reportingManagerName = memberName(manager);
    }

    const letter = await AppointmentLetter.create({
      ...content,
      letterDate: content.letterDate ?? new Date(),
      status: 'draft',
      generatedBy: req.user?._id,
      updatedBy: req.user?._id,
    });

    await recordHRAudit(req, {
      action: 'appointment_letter_drafted',
      entityType: 'appointment_letter',
      entityId: letter._id,
      changes: { teamMember: String(found.member._id), fields: Object.keys(content) },
    });
    await signal(letter, false);
    const saved = await populateLetter(AppointmentLetter.findById(letter._id)).lean();
    res.status(201).json({ data: present(saved) });
  } catch (error) {
    sendError(res, error, 'Error creating the appointment letter');
  }
};

export const updateAppointmentLetter = async (req: Request, res: Response) => {
  try {
    const existing = await AppointmentLetter.findById(req.params.id).select('status teamMember').lean();
    if (!existing) return res.status(404).json({ message: 'Letter not found' });
    if (existing.status !== 'draft') return res.status(409).json({ message: 'Only a draft letter can be edited' });

    let prefill: Record<string, unknown> | undefined;
    const body = { ...(req.body ?? {}) };
    if (body.teamMember && String(body.teamMember) !== String(existing.teamMember)) {
      const found = await loadActiveMember(body.teamMember);
      if (!found) return res.status(400).json({ message: 'Choose an active team member' });
      const refusal = await refuseSelfDecision(req.user, { teamMemberId: found.member._id });
      if (refusal) return res.status(403).json({ message: 'You cannot prepare your own appointment letter' });
      prefill = prefillFrom(found);
    } else {
      delete body.teamMember;
    }

    const content = buildContent(body, prefill);
    if ('designation' in content && !content.designation) return res.status(400).json({ message: 'Designation is required' });
    if ('department' in content && !content.department) return res.status(400).json({ message: 'Department is required' });
    if ('joiningDate' in content && !content.joiningDate) return res.status(400).json({ message: 'Joining date is required' });
    if ('reportingManager' in content) {
      if (content.reportingManager) {
        const manager = await TeamMember.findById(content.reportingManager).select('firstName lastName').lean();
        if (!manager) return res.status(400).json({ message: 'Reporting manager not found' });
        content.reportingManagerName = memberName(manager);
      } else {
        content.reportingManagerName = undefined;
      }
    }

    const $set: Record<string, unknown> = { updatedBy: req.user?._id };
    const $unset: Record<string, 1> = {};
    for (const [key, value] of Object.entries(content)) {
      if (value === undefined) $unset[key] = 1;
      else $set[key] = value;
    }
    const updated = await transition(AppointmentLetter, existing._id, 'draft', {
      $set,
      ...(Object.keys($unset).length ? { $unset } : {}),
    });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);

    await recordHRAudit(req, {
      action: 'appointment_letter_updated',
      entityType: 'appointment_letter',
      entityId: existing._id,
      changes: { fields: Object.keys(content) },
    });
    await signal(updated, false);
    const saved = await populateLetter(AppointmentLetter.findById(existing._id)).lean();
    res.json({ data: present(saved) });
  } catch (error) {
    sendError(res, error, 'Error updating the appointment letter');
  }
};

export const issueAppointmentLetter = async (req: Request, res: Response) => {
  try {
    const letter = await AppointmentLetter.findById(req.params.id).lean();
    if (!letter) return res.status(404).json({ message: 'Letter not found' });
    if (letter.status !== 'draft') return res.status(409).json({ message: 'Only a draft letter can be issued' });
    if (!letter.teamMember) return res.status(409).json({ message: 'Choose the team member this letter is for' });
    const refusal = await refuseSelfDecision(req.user, { teamMemberId: letter.teamMember });
    if (refusal) return res.status(403).json({ message: 'You cannot issue your own appointment letter' });

    const missing: string[] = [];
    if (!letter.designation) missing.push('designation');
    if (!letter.department) missing.push('department');
    if (!letter.joiningDate) missing.push('joining date');
    if (!letter.ctcAnnualPaise) missing.push('annual CTC');
    if (!letter.signatoryName) missing.push('signatory');
    if (missing.length) return res.status(400).json({ message: `Add the ${missing.join(', ')} before issuing` });

    const member = await TeamMember.findOne({ _id: letter.teamMember, status: 'active' }).select('_id').lean();
    if (!member) return res.status(409).json({ message: 'This team member is no longer active' });

    const timeZone = await resolveOrgTimeZone();
    const issuedAt = new Date();
    const { year } = zonedParts(issuedAt, timeZone);
    // A number lost to a concurrent issue leaves a gap in the series, never a duplicate.
    const sequence = await nextSequence(`appointmentLetter:${year}`);
    const letterNumber = `AL-${year}-${String(sequence).padStart(4, '0')}`;

    const updated = await transition(
      AppointmentLetter,
      letter._id,
      'draft',
      { $set: { status: 'issued', issuedAt, issuedBy: req.user?._id, letterNumber, letterDate: issuedAt, updatedBy: req.user?._id } },
      { where: { teamMember: letter.teamMember } },
    );
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);

    await recordHRAudit(req, {
      action: 'appointment_letter_issued',
      entityType: 'appointment_letter',
      entityId: letter._id,
      changes: { status: { from: 'draft', to: 'issued' }, letterNumber },
    });
    await notifyPeople({
      type: 'HR_LIFECYCLE',
      title: 'Your appointment letter has been issued',
      message: `Appointment letter ${letterNumber} is ready to read, download and accept.`,
      teamMembers: [letter.teamMember],
      exclude: [req.user?._id],
    });
    await signal(updated, true);
    const saved = await populateLetter(AppointmentLetter.findById(letter._id)).lean();
    res.json({ data: present(saved) });
  } catch (error) {
    sendError(res, error, 'Error issuing the appointment letter');
  }
};

export const acceptAppointmentLetter = async (req: Request, res: Response) => {
  try {
    const letter = await AppointmentLetter.findById(req.params.id).select('status teamMember generatedBy issuedBy').lean();
    if (!letter || !(await isOwnLetter(req, letter))) return res.status(404).json({ message: 'Letter not found' });
    if (letter.status !== 'issued') return res.status(409).json({ message: 'Only an issued letter can be accepted' });

    const updated = await transition(AppointmentLetter, letter._id, 'issued', { $set: { status: 'accepted', acceptedAt: new Date() } });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);

    await recordHRAudit(req, {
      action: 'appointment_letter_accepted',
      entityType: 'appointment_letter',
      entityId: letter._id,
      changes: { status: { from: 'issued', to: 'accepted' } },
    });
    await notifyPeople({
      type: 'HR_LIFECYCLE',
      title: 'Appointment letter accepted',
      message: 'A team member has accepted their appointment letter.',
      users: [letter.issuedBy, letter.generatedBy],
      exclude: [req.user?._id],
    });
    await signal(updated, true);
    const saved = await populateLetter(AppointmentLetter.findById(letter._id)).lean();
    res.json({ data: present(saved) });
  } catch (error) {
    sendError(res, error, 'Error accepting the appointment letter');
  }
};

export const revokeAppointmentLetter = async (req: Request, res: Response) => {
  try {
    const reason = readText(req.body?.reason, 1000);
    if (reason.length < MIN_REASON_LENGTH) {
      return res.status(400).json({ message: `Give a reason of at least ${MIN_REASON_LENGTH} characters` });
    }
    const letter = await AppointmentLetter.findById(req.params.id).select('status teamMember').lean();
    if (!letter) return res.status(404).json({ message: 'Letter not found' });
    if (!['issued', 'accepted'].includes(letter.status as string)) {
      return res.status(409).json({ message: 'Only an issued or accepted letter can be revoked' });
    }
    const refusal = await refuseSelfDecision(req.user, { teamMemberId: letter.teamMember });
    if (refusal) return res.status(403).json({ message: 'You cannot revoke your own appointment letter' });

    const updated = await transition(AppointmentLetter, letter._id, ['issued', 'accepted'], {
      $set: { status: 'revoked', revokedAt: new Date(), revokedBy: req.user?._id, revocationReason: reason, updatedBy: req.user?._id },
    });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);

    await recordHRAudit(req, {
      action: 'appointment_letter_revoked',
      entityType: 'appointment_letter',
      entityId: letter._id,
      changes: { status: { from: letter.status, to: 'revoked' } },
    });
    await notifyPeople({
      type: 'HR_LIFECYCLE',
      title: 'Appointment letter revoked',
      message: `Your appointment letter was revoked: ${reason}`,
      teamMembers: [letter.teamMember],
      exclude: [req.user?._id],
    });
    await signal(updated, true);
    const saved = await populateLetter(AppointmentLetter.findById(letter._id)).lean();
    res.json({ data: present(saved) });
  } catch (error) {
    sendError(res, error, 'Error revoking the appointment letter');
  }
};

/** Only a draft is deleted; an issued letter is revoked, which keeps the record. */
export const deleteAppointmentLetter = async (req: Request, res: Response) => {
  try {
    const letter = await AppointmentLetter.findOneAndDelete({ _id: req.params.id, status: 'draft' }).select('_id').lean();
    if (!letter) {
      const exists = await AppointmentLetter.exists({ _id: req.params.id });
      return exists
        ? res.status(409).json({ message: 'Only a draft can be deleted. Revoke an issued letter instead.' })
        : res.status(404).json({ message: 'Letter not found' });
    }
    await recordHRAudit(req, {
      action: 'appointment_letter_deleted',
      entityType: 'appointment_letter',
      entityId: letter._id,
    });
    await signal({ _id: letter._id, status: 'deleted' }, false);
    res.json({ message: 'Draft deleted' });
  } catch (error) {
    sendError(res, error, 'Error deleting the appointment letter');
  }
};

// ── PDF ──────────────────────────────────────────────────────────────────────

/**
 * pdfkit's built-in fonts have no ₹ glyph. A Unicode TTF is used when one is
 * available (PDF_UNICODE_FONT_PATH, or a common system font); otherwise
 * amounts are written with "Rs.".
 */
const UNICODE_FONT_CANDIDATES = [
  process.env.PDF_UNICODE_FONT_PATH,
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/TTF/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf',
  'C:\\Windows\\Fonts\\arial.ttf',
  '/System/Library/Fonts/Supplemental/Arial.ttf',
].filter((p): p is string => !!p);

let unicodeFontPath: string | null | undefined;
const resolveUnicodeFont = (): string | null => {
  if (unicodeFontPath !== undefined) return unicodeFontPath;
  unicodeFontPath = UNICODE_FONT_CANDIDATES.find((p) => {
    try {
      return fs.existsSync(p);
    } catch {
      return false;
    }
  }) ?? null;
  return unicodeFontPath;
};

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
  'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

const belowHundred = (n: number): string =>
  n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`;

const belowThousand = (n: number): string => {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  return [hundreds ? `${ONES[hundreds]} Hundred` : '', rest ? belowHundred(rest) : ''].filter(Boolean).join(' ');
};

/** Whole rupees in words, Indian grouping (crore, lakh, thousand). */
export function rupeesInWords(rupees: number): string {
  let n = Math.floor(Math.abs(rupees));
  if (n === 0) return 'Zero';
  const parts: string[] = [];
  const crore = Math.floor(n / 10000000);
  n %= 10000000;
  const lakh = Math.floor(n / 100000);
  n %= 100000;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  if (crore) parts.push(`${crore >= 100 ? rupeesInWords(crore) : belowHundred(crore)} Crore`);
  if (lakh) parts.push(`${belowHundred(lakh)} Lakh`);
  if (thousand) parts.push(`${belowHundred(thousand)} Thousand`);
  if (n) parts.push(belowThousand(n));
  return parts.join(' ');
}

const EMPLOYMENT_LABELS: Record<string, string> = {
  full_time: 'full-time', part_time: 'part-time', contract: 'contractual', intern: 'internship',
};

async function companyName(): Promise<string> {
  try {
    const settings = await AdminSettings.findOne().select('general.companyName').lean();
    const configured = settings?.general?.companyName?.trim() ?? '';
    return PLACEHOLDER_COMPANY_NAMES.has(configured.toLowerCase()) ? DEFAULT_COMPANY_NAME : configured;
  } catch {
    return DEFAULT_COMPANY_NAME;
  }
}

/** Indian digit grouping with two decimals, e.g. 12,34,567.00. */
const groupedRupees = (paise: number): string =>
  (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const downloadAppointmentLetterPdf = async (req: Request, res: Response) => {
  try {
    const found = await loadVisible(req, res);
    if (!found) return;
    const letter = present(found.letter);

    const [company, timeZone] = await Promise.all([companyName(), resolveOrgTimeZone()]);
    const fontPath = resolveUnicodeFont();
    const currency = fontPath ? '₹' : 'Rs.';
    const money = (paise?: number) => `${currency} ${groupedRupees(paise ?? 0)}`;
    const day = (value?: Date | string) =>
      value
        ? new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone })
        : '—';

    const doc = new PDFDocument({
      size: 'A4',
      margin: 56,
      bufferPages: true,
      info: { Title: `Appointment Letter ${letter.letterNumber ?? ''}`.trim() },
    });
    const regular = fontPath ? 'Body' : 'Helvetica';
    const bold = fontPath ? 'Body' : 'Helvetica-Bold';
    if (fontPath) doc.registerFont('Body', fontPath);

    const fileName = `appointment-letter-${letter.letterNumber ?? String(letter._id)}.pdf`.replace(/[^\w.-]+/g, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    doc.pipe(res);

    const left = 56;
    const width = doc.page.width - 112;

    // Letterhead
    doc.font(bold).fontSize(18).text(company, { align: 'center' });
    doc.moveDown(0.2).font(regular).fontSize(10).fillColor('#555555').text('Appointment Letter', { align: 'center' });
    doc.fillColor('#000000').moveDown(0.6);
    doc.moveTo(left, doc.y).lineTo(left + width, doc.y).strokeColor('#999999').stroke();
    doc.moveDown(0.8);

    doc.font(regular).fontSize(10);
    if (letter.letterNumber) doc.text(`Ref: ${letter.letterNumber}`);
    doc.text(`Date: ${day(letter.issuedAt ?? letter.letterDate)}`);
    doc.moveDown();

    const name = letter.candidateName || memberName(letter.teamMember) || 'Team Member';
    doc.font(bold).text(name);
    doc.font(regular);
    if (letter.fatherName) doc.text(`S/o / D/o ${letter.fatherName}`);
    if (letter.candidateAddress) doc.text(letter.candidateAddress, { width: width * 0.6 });
    doc.moveDown();

    doc.font(bold).fontSize(11).text('Subject: Letter of Appointment');
    doc.moveDown(0.6).font(regular).fontSize(10.5);
    doc.text(`Dear ${name.split(' ')[0] || name},`);
    doc.moveDown(0.6);

    const employment = EMPLOYMENT_LABELS[letter.employmentType ?? 'full_time'] ?? 'full-time';
    doc.text(
      `We are pleased to appoint you to the ${employment} position of ${letter.designation ?? '—'} in the `
        + `${letter.department ?? '—'} department of ${company}, with effect from ${day(letter.joiningDate)}, `
        + 'on the terms and conditions set out below.',
      { align: 'justify' },
    );
    doc.moveDown(0.8);

    const row = (label: string, value: string) => {
      const y = doc.y;
      doc.font(bold).text(label, left, y, { width: 170 });
      doc.font(regular).text(value, left + 180, y, { width: width - 180 });
      doc.moveDown(0.35);
    };
    row('Designation', letter.designation ?? '—');
    row('Department', letter.department ?? '—');
    row('Date of joining', day(letter.joiningDate));
    if (letter.workLocation) row('Place of work', letter.workLocation);
    const manager = letter.reportingManagerName || memberName(letter.reportingManager);
    if (manager) row('Reporting to', manager);
    if (letter.workingHours) row('Working hours', letter.workingHours);
    if (letter.identifiers?.pan) row('PAN', letter.identifiers.pan);
    if (letter.identifiers?.aadhaarLast4) row('Aadhaar', `XXXX XXXX ${letter.identifiers.aadhaarLast4}`);
    if (letter.identifiers?.uan) row('UAN', letter.identifiers.uan);
    doc.x = left;
    doc.moveDown(0.6);

    doc.font(bold).fontSize(11).text('Compensation');
    doc.moveDown(0.4).font(regular).fontSize(10.5);
    if (typeof letter.ctcAnnualPaise === 'number') {
      const rupees = Math.round(letter.ctcAnnualPaise / 100);
      doc.text(
        `Your annual Cost to Company (CTC) will be ${money(letter.ctcAnnualPaise)} `
          + `(Rupees ${rupeesInWords(rupees)} only).`,
        { align: 'justify' },
      );
      const breakup = (letter.ctcBreakup ?? []) as Array<{ label: string; annualPaise: number }>;
      if (breakup.length > 0) {
        doc.moveDown(0.5);
        const cols = [left, left + width * 0.5, left + width * 0.75];
        const header = doc.y;
        doc.font(bold).text('Component', cols[0], header, { width: width * 0.5 });
        doc.text('Annual', cols[1], header, { width: width * 0.25, align: 'right' });
        doc.text('Monthly', cols[2], header, { width: width * 0.25, align: 'right' });
        doc.moveDown(0.3).font(regular);
        for (const line of breakup) {
          if (doc.y > doc.page.height - 120) doc.addPage();
          const y = doc.y;
          doc.text(line.label, cols[0], y, { width: width * 0.5 });
          doc.text(money(line.annualPaise), cols[1], y, { width: width * 0.25, align: 'right' });
          doc.text(money(Math.round(line.annualPaise / 12)), cols[2], y, { width: width * 0.25, align: 'right' });
          doc.moveDown(0.2);
        }
        const totalY = doc.y + 2;
        doc.font(bold).text('Total CTC', cols[0], totalY, { width: width * 0.5 });
        doc.text(money(letter.ctcAnnualPaise), cols[1], totalY, { width: width * 0.25, align: 'right' });
        doc.text(money(Math.round(letter.ctcAnnualPaise / 12)), cols[2], totalY, { width: width * 0.25, align: 'right' });
        doc.font(regular);
      }
    } else if (typeof letter.legacySalaryRupees === 'number') {
      doc.text(`Salary: ${money(Math.round(letter.legacySalaryRupees * 100))}`);
    } else {
      doc.text('As agreed separately.');
    }
    doc.x = left;
    doc.moveDown(0.8);

    doc.font(bold).fontSize(11).text('Terms of employment');
    doc.moveDown(0.4).font(regular).fontSize(10.5);
    if (typeof letter.probationMonths === 'number' && letter.probationMonths > 0) {
      doc.text(
        `You will be on probation for ${letter.probationMonths} month${letter.probationMonths === 1 ? '' : 's'} from your date of joining. `
          + 'Your confirmation will be communicated in writing on satisfactory completion of the probation period.',
        { align: 'justify' },
      );
      doc.moveDown(0.4);
    } else if (letter.legacyProbationPeriod) {
      doc.text(`Probation period: ${letter.legacyProbationPeriod}.`);
      doc.moveDown(0.4);
    }
    if (typeof letter.noticePeriodDays === 'number') {
      doc.text(
        `Either party may end this employment by giving ${letter.noticePeriodDays} days' notice in writing, `
          + 'or salary in lieu of the notice period.',
        { align: 'justify' },
      );
      doc.moveDown(0.4);
    }
    if (letter.terms) {
      doc.text(letter.terms, { align: 'justify' });
      doc.moveDown(0.4);
    }
    doc.text(
      'This appointment is subject to verification of the documents and information you have provided, '
        + 'and to the policies of the company as amended from time to time.',
      { align: 'justify' },
    );
    doc.moveDown(1.2);

    if (doc.y > doc.page.height - 200) doc.addPage();
    doc.text(`For ${company}`);
    doc.moveDown(2.2);
    doc.font(bold).text(letter.signatoryName || 'Authorised Signatory');
    doc.font(regular);
    if (letter.signatoryDesignation) doc.text(letter.signatoryDesignation);
    doc.moveDown(1.5);

    doc.font(bold).fontSize(11).text('Acceptance');
    doc.moveDown(0.4).font(regular).fontSize(10.5);
    doc.text('I have read and understood the terms of this appointment and accept them.');
    doc.moveDown(0.6);
    if (letter.status === 'accepted' && letter.acceptedAt) {
      doc.text(`Accepted electronically by ${name} on ${day(letter.acceptedAt)}.`);
    } else {
      doc.text(`Signature: ____________________    Name: ${name}    Date: ______________`);
    }

    // Stamp a draft or revoked letter on every page so a copy cannot pass for a valid one.
    const stamp = letter.status === 'draft' ? 'DRAFT' : letter.status === 'revoked' ? 'REVOKED' : null;
    if (stamp) {
      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i += 1) {
        doc.switchToPage(i);
        doc.save();
        doc.rotate(-35, { origin: [doc.page.width / 2, doc.page.height / 2] });
        doc.font(bold).fontSize(96).fillColor('#cc0000').opacity(0.12)
          .text(stamp, 0, doc.page.height / 2 - 48, { width: doc.page.width, align: 'center', lineBreak: false });
        doc.restore();
      }
    }

    await recordHRAudit(req, {
      action: 'appointment_letter_downloaded',
      entityType: 'appointment_letter',
      entityId: letter._id,
      changes: { status: letter.status, bySubject: found.own },
    });
    doc.end();
  } catch (error) {
    logger.error(`Error generating appointment letter PDF: ${(error as Error)?.message}`);
    if (!res.headersSent) res.status(500).json({ message: 'Could not generate the letter' });
  }
};
