import { Request, Response } from 'express';
import mongoose from 'mongoose';
import ServiceAgreement from '../models/ServiceAgreement';
import TeamMember from '../models/TeamMember';
import fs from 'fs';
import path from 'path';
import PizZip from 'pizzip';
import Docxtemplater from 'docxtemplater';
import { logger } from '../utils/logger';
import { holdsAllPermissions } from '../utils/authorization';
import { pickFields } from '../utils/pickFields';
import { findLinkedTeamMemberId } from '../utils/teamMemberResolver';
import { UPLOADS_ROOT } from '../utils/safeUploadPath';
import { expiryWindow, parseWithinDays } from '../services/crmExpiryService';

// `file` and `generatedBy` are written by the server only (upload endpoint / caller identity).
const AGREEMENT_FIELDS = [
  'agreementDay', 'agreementMonth', 'agreementYear', 'teamMember', 'teamMemberName', 'parentName',
  'teamMemberAge', 'teamMemberAddress', 'designation', 'salary', 'agreementDate', 'startDate',
  'endDate', 'status', 'renewalStatus',
] as const;

const STATUSES = ['draft', 'active', 'expired', 'terminated'];
const RENEWAL_STATUSES = ['not_due', 'due', 'renewed', 'not_renewing'];

/** Where uploaded documents live. Every stored path must resolve inside it. */

/** The stored signed copy's absolute path, or null if it would escape the uploads root. */
const resolveStoredFile = (stored: string | undefined): string | null => {
  if (!stored) return null;
  const full = path.resolve(UPLOADS_ROOT, stored);
  return full.startsWith(UPLOADS_ROOT + path.sep) ? full : null;
};

/**
 * Who may see a given agreement: a holder of `view_service_agreements`, or
 * the team member it belongs to. These documents contain salary, so an agreement
 * with no `teamMember` link is readable by permission holders only — an absent
 * link must never widen access.
 */
const canReadAgreement = async (user: any, agreement: { teamMember?: unknown }): Promise<boolean> => {
  if (holdsAllPermissions(user, ['view_service_agreements'])) return true;
  const linked = (agreement.teamMember as any)?.toString();
  if (!linked) return false;
  const own = await findLinkedTeamMemberId(user);
  return !!own && linked === own.toString();
};

const parseDate = (value: unknown): Date | null => {
  if (value === undefined || value === null || value === '') return null;
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
};

/**
 * Validate the allowlisted body against the stored record (on update), since
 * findByIdAndUpdate does not run the model's pre-validate date check.
 * Returns the $set / $unset to apply, or an error message.
 */
const validateAgreementBody = async (
  body: Record<string, any>,
  current?: { startDate?: Date; endDate?: Date },
): Promise<{ set: Record<string, unknown>; unset: Record<string, 1> } | { error: string }> => {
  const set: Record<string, unknown> = { ...body };
  const unset: Record<string, 1> = {};

  for (const key of ['startDate', 'endDate', 'agreementDate'] as const) {
    if (!(key in body)) continue;
    if (body[key] === '' || body[key] === null) {
      if (key === 'agreementDate') return { error: 'The date of signing is required' };
      delete set[key];
      unset[key] = 1;
      continue;
    }
    const date = parseDate(body[key]);
    if (!date) return { error: `${key} is not a valid date` };
    set[key] = date;
  }
  const start = 'startDate' in body ? (set.startDate as Date | undefined) : current?.startDate;
  const end = 'endDate' in body ? (set.endDate as Date | undefined) : current?.endDate;
  if (start && end && new Date(end) < new Date(start)) return { error: 'The end date must not be before the start date' };

  if ('salary' in body) {
    const salary = typeof body.salary === 'number' ? body.salary : Number(body.salary);
    if (!Number.isFinite(salary) || salary < 0) return { error: 'Salary must be a number of at least 0' };
    set.salary = Math.round(salary * 100) / 100;
  }
  if ('status' in body && !STATUSES.includes(body.status)) return { error: 'Invalid status' };
  if ('renewalStatus' in body && !RENEWAL_STATUSES.includes(body.renewalStatus)) return { error: 'Invalid renewal status' };

  if ('teamMember' in body) {
    if (body.teamMember === '' || body.teamMember === null) {
      delete set.teamMember;
      unset.teamMember = 1;
    } else {
      if (typeof body.teamMember !== 'string' || !mongoose.Types.ObjectId.isValid(body.teamMember)) {
        return { error: 'Invalid team member' };
      }
      if (!(await TeamMember.exists({ _id: body.teamMember }))) return { error: 'That team member does not exist' };
    }
  }
  return { set, unset };
};

export const downloadServiceAgreementDOCX = async (req: Request, res: Response) => {
  try {
    const agreement = await ServiceAgreement.findById(req.params.id);
    if (!agreement) {
      return res.status(404).json({ success: false, message: 'Agreement not found' });
    }

    if (!(await canReadAgreement((req as any).user, agreement))) {
      // 404, not 403: confirming an agreement exists for someone else is itself
      // a disclosure.
      return res.status(404).json({ success: false, message: 'Agreement not found' });
    }

    // The template shipped under its pre-rename name ("Employment"); accept either so the
    // download works whichever file the deployment carries.
    const templatesDir = path.resolve(__dirname, '../../templates');
    const templatePath = ['Service_Agreement_Template.docx', 'Employment_Agreement_Template.docx']
      .map((name) => path.join(templatesDir, name))
      .find((candidate) => fs.existsSync(candidate)) ?? path.join(templatesDir, 'Service_Agreement_Template.docx');
    if (!fs.existsSync(templatePath)) {
      return res.status(500).json({ success: false, message: 'Template file not found' });
    }

    const content = fs.readFileSync(templatePath, 'binary');
    const zip = new PizZip(content);
    const doc = new Docxtemplater(zip, {
      paragraphLoop: true,
      linebreaks: true,
    });

    const agreementDateFormatted = agreement.agreementDate ?
      new Date(agreement.agreementDate).toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'long',
        year: 'numeric'
      }) : '';

    doc.render({
      agreementDay: agreement.agreementDay,
      agreementMonth: agreement.agreementMonth,
      agreementYear: agreement.agreementYear,
      teamMemberName: agreement.teamMemberName,
      parentName: agreement.parentName,
      teamMemberAge: agreement.teamMemberAge,
      teamMemberAddress: agreement.teamMemberAddress,
      designation: agreement.designation,
      salary: Number(agreement.salary ?? 0).toLocaleString('en-IN'),
      agreementDate: agreementDateFormatted
    });

    const buf = doc.getZip().generate({
      type: 'nodebuffer',
      compression: 'DEFLATE',
    });

    // Names can contain non-ASCII characters, which are illegal in a raw header value.
    const baseName = `Service_Agreement_${String(agreement.teamMemberName || 'Team_Member').trim().replace(/\s+/g, '_')}.docx`;
    const asciiName = baseName.replace(/[^A-Za-z0-9._-]/g, '_');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(baseName)}`
    );
    res.send(buf);
  } catch (error: any) {
    logger.error('Error generating service agreement DOCX', { error: error?.message });
    res.status(500).json({ success: false, message: 'Failed to generate document' });
  }
};

/** Active team members with the details an agreement is drafted from. */
export const getAgreementTeamMemberOptions = async (_req: Request, res: Response) => {
  try {
    const members = await TeamMember.find({ status: 'active' })
      .select('_id firstName lastName teamMemberId position address dateOfBirth')
      .sort({ firstName: 1, lastName: 1 })
      .lean();
    res.json({
      success: true,
      data: members.map((m) => ({
        _id: m._id,
        name: `${m.firstName} ${m.lastName}`.trim(),
        teamMemberId: m.teamMemberId,
        position: m.position,
        address: [m.address?.street, m.address?.city, m.address?.state, m.address?.zipCode, m.address?.country]
          .filter(Boolean).join(', '),
        dateOfBirth: m.dateOfBirth,
      })),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Could not load team members' });
  }
};

export const createServiceAgreement = async (req: Request, res: Response) => {
  try {
    const result = await validateAgreementBody(pickFields(req.body, AGREEMENT_FIELDS));
    if ('error' in result) return res.status(400).json({ success: false, message: result.error });

    const agreement = new ServiceAgreement({
      ...result.set,
      generatedBy: (req as any).user._id,
    });
    await agreement.save();
    await agreement.populate('generatedBy', 'name email');
    res.status(201).json({ success: true, data: agreement });
  } catch (error: any) {
    logger.error('Error creating service agreement', { error: error?.message });
    res.status(400).json({ success: false, message: error.name === 'ValidationError' ? error.message : 'Could not create the agreement' });
  }
};

export const getAllServiceAgreements = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const { status, renewalStatus, teamMember, expiringWithinDays } = req.query;

    const filter: Record<string, any> = {};
    if (typeof status === 'string' && status) {
      if (!STATUSES.includes(status)) return res.status(400).json({ success: false, message: 'Invalid status' });
      filter.status = status;
    }
    if (typeof renewalStatus === 'string' && renewalStatus) {
      if (!RENEWAL_STATUSES.includes(renewalStatus)) return res.status(400).json({ success: false, message: 'Invalid renewal status' });
      filter.renewalStatus = renewalStatus;
    }
    if (expiringWithinDays !== undefined && expiringWithinDays !== '') {
      const days = parseWithinDays(expiringWithinDays);
      if (days === null) return res.status(400).json({ success: false, message: 'expiringWithinDays must be a whole number from 1 to 365' });
      const { from, to } = await expiryWindow(days);
      filter.endDate = { $gte: from, $lte: to };
    }

    // Permission holders see every agreement; everyone else only their own,
    // and only if it has been linked to their Team Member record.
    if (holdsAllPermissions(user, ['view_service_agreements'])) {
      if (typeof teamMember === 'string' && teamMember) {
        if (!mongoose.Types.ObjectId.isValid(teamMember)) return res.status(400).json({ success: false, message: 'Invalid team member id' });
        filter.teamMember = teamMember;
      }
    } else {
      const own = await findLinkedTeamMemberId(user);
      if (!own) return res.json({ success: true, data: [] });
      filter.teamMember = own;
    }

    const agreements = await ServiceAgreement.find(filter)
      .populate('generatedBy', 'name email')
      .sort({ createdAt: -1 })
      .limit(1000)
      .lean();
    res.json({ success: true, data: agreements });
  } catch (error: any) {
    logger.error('Error listing service agreements', { error: error?.message });
    res.status(500).json({ success: false, message: 'Could not load agreements' });
  }
};

export const getServiceAgreementById = async (req: Request, res: Response) => {
  try {
    const agreement = await ServiceAgreement.findById(req.params.id)
      .populate('generatedBy', 'name email');
    if (!agreement) return res.status(404).json({ success: false, message: 'Agreement not found' });

    if (!(await canReadAgreement((req as any).user, agreement))) {
      return res.status(404).json({ success: false, message: 'Agreement not found' });
    }

    res.json({ success: true, data: agreement });
  } catch (error: any) {
    logger.error('Error fetching service agreement', { error: error?.message });
    res.status(500).json({ success: false, message: 'Could not load the agreement' });
  }
};

export const updateServiceAgreement = async (req: Request, res: Response) => {
  try {
    const current = await ServiceAgreement.findById(req.params.id).select('startDate endDate').lean();
    if (!current) return res.status(404).json({ success: false, message: 'Agreement not found' });

    const result = await validateAgreementBody(pickFields(req.body, AGREEMENT_FIELDS), current);
    if ('error' in result) return res.status(400).json({ success: false, message: result.error });

    const update: Record<string, unknown> = { $set: result.set };
    if (Object.keys(result.unset).length) update.$unset = result.unset;
    const agreement = await ServiceAgreement.findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true })
      .populate('generatedBy', 'name email');
    if (!agreement) return res.status(404).json({ success: false, message: 'Agreement not found' });
    res.json({ success: true, data: agreement });
  } catch (error: any) {
    logger.error('Error updating service agreement', { error: error?.message });
    res.status(400).json({ success: false, message: error?.name === 'ValidationError' ? error.message : 'Could not update the agreement' });
  }
};

/** Delete the record and, once it is gone, its uploaded signed copy. */
export const deleteServiceAgreement = async (req: Request, res: Response) => {
  try {
    const agreement = await ServiceAgreement.findByIdAndDelete(req.params.id);
    if (!agreement) return res.status(404).json({ success: false, message: 'Agreement not found' });

    if (agreement.file?.path) {
      const full = resolveStoredFile(agreement.file.path);
      if (full) {
        fs.unlink(full, (err) => {
          if (err && err.code !== 'ENOENT') logger.warn('Could not remove a deleted agreement\'s file', { error: err.message });
        });
      } else {
        logger.warn('Refused to delete a service agreement file outside the uploads root');
      }
    }
    res.json({ success: true, message: 'Agreement deleted successfully' });
  } catch (error: any) {
    logger.error('Error deleting service agreement', { error: error?.message });
    res.status(500).json({ success: false, message: 'Could not delete the agreement' });
  }
};

/**
 * Attach a signed copy to an agreement.
 *
 * Separate from the DOCX this system generates: that one is built from the
 * fields and is the draft, this is the document people actually put their names
 * to. Both can exist on a record, and the uploaded one never overwrites the
 * generated template.
 */
export const uploadServiceAgreementFile = async (req: Request, res: Response) => {
  try {
    const file = (req as any).file;
    if (!file) return res.status(400).json({ success: false, message: 'No file was uploaded' });

    const agreement = await ServiceAgreement.findById(req.params.id);
    if (!agreement) {
      // Remove what was just written: keeping it would leave an orphan on disk
      // that nothing references and nothing will ever clean up.
      fs.unlink(file.path, () => undefined);
      return res.status(404).json({ success: false, message: 'Agreement not found' });
    }

    const previous = agreement.file?.path;

    agreement.file = {
      name: file.originalname,
      path: `documents/${path.basename(file.path)}`,
      uploadedAt: new Date(),
      uploadedBy: (req as any).user._id,
    };
    await agreement.save();

    // Only once the new one is safely recorded, and only inside the uploads root.
    if (previous) {
      const previousFull = resolveStoredFile(previous);
      if (previousFull) fs.unlink(previousFull, () => undefined);
      else logger.warn('Refused to delete a service agreement file outside the uploads root');
    }

    res.json({ success: true, data: agreement });
  } catch (error: any) {
    logger.error('Error uploading service agreement file', { error: error?.message });
    res.status(500).json({ success: false, message: 'Could not attach the document' });
  }
};

/** The signed copy, for anyone entitled to read the agreement it belongs to. */
export const downloadServiceAgreementFile = async (req: Request, res: Response) => {
  try {
    const agreement = await ServiceAgreement.findById(req.params.id);
    if (!agreement) return res.status(404).json({ success: false, message: 'Agreement not found' });

    if (!(await canReadAgreement((req as any).user, agreement))) {
      return res.status(404).json({ success: false, message: 'Agreement not found' });
    }
    if (!agreement.file?.path) {
      return res.status(404).json({ success: false, message: 'No document has been uploaded' });
    }

    // Resolved and then checked against the uploads root: a stored path is not
    // trusted to stay inside it just because it was written by this code.
    const full = resolveStoredFile(agreement.file.path);
    if (!full) {
      return res.status(400).json({ success: false, message: 'Invalid document path' });
    }
    if (!fs.existsSync(full)) {
      return res.status(404).json({ success: false, message: 'The stored document is missing' });
    }

    res.download(full, agreement.file.name || path.basename(full));
  } catch (error: any) {
    logger.error('Error downloading service agreement file', { error: error?.message });
    res.status(500).json({ success: false, message: 'Could not download the document' });
  }
};
