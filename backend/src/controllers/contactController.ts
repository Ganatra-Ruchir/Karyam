// backend/src/controllers/contactController.ts
import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Contact, { IContact } from '../models/Contact';
import { logger } from '../utils/logger';
import { notify } from '../utils/realtime';
import { holdsAllPermissions, isRoot } from '../utils/authorization';
import { pickFields } from '../utils/pickFields';
import { searchRegex } from '../utils/textSafety';
import {
  CONTACT_STATUS,
  visibleContactsFilter,
} from '../constants/contactApproval';

const CONTACT_FIELDS = [
  'name', 'email', 'phone', 'company', 'position', 'address', 'notes', 'tags',
  'categories', 'vendorTypes', 'gstNumber', 'panNumber', 'registeredAddress',
] as const;

const MAX_IMPORT_ROWS = 500;

/**
 * Who may admit a contact to the shared directory and edit any record: root,
 * or the holder of `update_contact`. Proposing is open to everyone.
 */
const canReviewContacts = (req: Request): boolean =>
  isRoot(req.user as any) || holdsAllPermissions(req.user, ['update_contact']);

/** Who may delete any contact, not just their own open proposal. */
const canDeleteAnyContact = (req: Request): boolean =>
  isRoot(req.user as any) || holdsAllPermissions(req.user, ['delete_contact']);

// Use `_id` (always present as an ObjectId or, after the Redis cache's JSON
// round-trip, a string) rather than the `id` virtual, which is lost there.
const getUserId = (req: Request): string => {
  const u = req.user as any;
  const id = u?._id ?? u?.id;
  if (!id) {
    throw new Error('User not authenticated');
  }
  return String(id);
};

const isOwnOpenProposal = (contact: IContact, userId: string): boolean =>
  String(contact.createdBy) === userId
  && (contact.status === CONTACT_STATUS.PENDING || contact.status === CONTACT_STATUS.REJECTED);

/**
 * Ids and status only — a contact record is PII. Pending and rejected
 * proposals are visible to their proposer and reviewers; approved ones to the
 * whole directory audience.
 */
const announce = (event: string, contact: Pick<IContact, '_id' | 'createdBy' | 'status'>) => {
  const approved = !contact.status || contact.status === CONTACT_STATUS.APPROVED;
  notify(event, { _id: String(contact._id), status: contact.status ?? CONTACT_STATUS.APPROVED }, {
    users: [contact.createdBy as any],
    permissions: approved ? ['update_contact', 'view_contacts'] : ['update_contact'],
  });
};

const validationMessage = (error: any): string | null => {
  if (error?.name === 'ValidationError') {
    return Object.values(error.errors ?? {}).map((e: any) => e.message).join('; ') || 'Invalid contact details';
  }
  return null;
};

/**
 * Tell the people who can decide that a contact is waiting. Best-effort: the
 * contact is already saved and queued, so a failure here costs a nudge only.
 */
async function notifyContactReviewers(proposedBy: string, count = 1): Promise<void> {
  try {
    const { default: User } = await import('../models/User');
    const { Role } = await import('../models/Role');
    const { notifyUser } = await import('../services/notificationService');

    const rolesWithPermission = await Role.find({
      permissions: 'update_contact',
      isActive: { $ne: false },
    }).select('_id').lean();

    const reviewers = await User.find({
      status: 'active',
      $or: [
        { role: 'root' },
        { roles: { $in: rolesWithPermission.map(r => r._id) } },
        { customPermissions: 'update_contact' },
      ],
    }).select('_id').lean();

    await Promise.all(
      reviewers
        .filter(r => String(r._id) !== String(proposedBy))
        .map(r => notifyUser({
          userId: r._id as any,
          type: 'CONTACT_PENDING_APPROVAL',
          title: count === 1 ? 'A contact is waiting for approval' : `${count} contacts are waiting for approval`,
          // No name or email: a contact record is PII and a notification is not
          // the place to copy it.
          message: count === 1
            ? 'A team member has proposed a new contact for the directory.'
            : `A team member has proposed ${count} new contacts for the directory.`,
        }))
    );
  } catch (err) {
    logger.error('Contact reviewer notification failed', { error: (err as Error)?.message });
  }
}

/**
 * Approve or reject a proposed contact. Rejection keeps the record and the
 * reason so the proposer can correct and resubmit.
 */
export const reviewContact = async (req: Request, res: Response) => {
  try {
    if (!canReviewContacts(req)) {
      return res.status(403).json({ message: 'You cannot approve or reject contacts' });
    }

    const { decision, note } = req.body ?? {};
    if (decision !== CONTACT_STATUS.APPROVED && decision !== CONTACT_STATUS.REJECTED) {
      return res.status(400).json({ message: "decision must be 'approved' or 'rejected'" });
    }
    if (decision === CONTACT_STATUS.REJECTED && (typeof note !== 'string' || !note.trim())) {
      return res.status(400).json({ message: 'A reason is required when rejecting a contact' });
    }

    const contact = await Contact.findById(req.params.id);
    if (!contact) {
      return res.status(404).json({ message: 'Contact not found' });
    }

    contact.status = decision;
    contact.reviewedBy = getUserId(req) as any;
    contact.reviewedAt = new Date();
    contact.reviewNote = decision === CONTACT_STATUS.REJECTED ? String(note).trim().slice(0, 500) : undefined;
    await contact.save();

    announce('contact:reviewed', contact);

    try {
      const { notifyUser } = await import('../services/notificationService');
      await notifyUser({
        userId: contact.createdBy as any,
        type: decision === CONTACT_STATUS.APPROVED ? 'CONTACT_APPROVED' : 'CONTACT_REJECTED',
        title: decision === CONTACT_STATUS.APPROVED
          ? 'Your contact was approved'
          : 'Your contact was not approved',
        message: decision === CONTACT_STATUS.APPROVED
          ? 'The contact you proposed is now in the shared directory.'
          : `The contact you proposed was not approved. ${contact.reviewNote}`,
      });
    } catch (err) {
      logger.error('Contact decision notification failed', { error: (err as Error)?.message });
    }

    return res.status(200).json(contact);
  } catch (error) {
    logger.error('Error reviewing contact:', error);
    return res.status(500).json({ message: 'Error reviewing contact' });
  }
};

// The approved directory plus the caller's own proposals; reviewers see all.
export const getContacts = async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const contacts = await Contact.find(visibleContactsFilter(userId, canReviewContacts(req)))
      .sort({ name: 1 });
    return res.status(200).json(contacts);
  } catch (error) {
    logger.error('Error fetching contacts:', error);
    return res.status(500).json({ message: 'Error fetching contacts' });
  }
};

export const getContactById = async (req: Request, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'Invalid contact id' });
    }
    const userId = getUserId(req);
    const contact = await Contact.findOne({
      _id: req.params.id,
      ...visibleContactsFilter(userId, canReviewContacts(req)),
    });

    if (!contact) {
      return res.status(404).json({ message: 'Contact not found' });
    }

    return res.status(200).json(contact);
  } catch (error) {
    logger.error('Error fetching contact:', error);
    return res.status(500).json({ message: 'Error fetching contact' });
  }
};

/** A new contact from allowlisted fields, approved at once when a reviewer proposes it. */
const buildContact = (req: Request, body: Record<string, unknown>, userId: string) => {
  const reviewer = canReviewContacts(req);
  return new Contact({
    ...pickFields(body, CONTACT_FIELDS),
    createdBy: userId,
    // Somebody who could approve it anyway is not made to queue behind themselves.
    status: reviewer ? CONTACT_STATUS.APPROVED : CONTACT_STATUS.PENDING,
    reviewedBy: reviewer ? userId : undefined,
    reviewedAt: reviewer ? new Date() : undefined,
  });
};

export const createContact = async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const { name, email, phone } = req.body ?? {};
    if (!name || !phone || !email) {
      return res.status(400).json({ message: 'Name, phone and email are required' });
    }

    const savedContact = await buildContact(req, req.body, userId).save();
    announce('contact:created', savedContact);
    if (savedContact.status === CONTACT_STATUS.PENDING) {
      await notifyContactReviewers(userId);
    }
    return res.status(201).json(savedContact);
  } catch (error) {
    const message = validationMessage(error);
    if (message) return res.status(400).json({ message });
    logger.error('Error creating contact:', error);
    return res.status(500).json({ message: 'Error creating contact' });
  }
};

/**
 * Create many contacts at once (CSV import). Each row follows the same rules
 * as a single create; invalid rows are reported back by index and skipped.
 */
export const importContacts = async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const rows = req.body?.rows;
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ message: 'rows must be a non-empty list' });
    }
    if (rows.length > MAX_IMPORT_ROWS) {
      return res.status(400).json({ message: `Import at most ${MAX_IMPORT_ROWS} contacts at a time` });
    }

    const valid: IContact[] = [];
    const failed: Array<{ row: number; message: string }> = [];
    for (const [index, row] of rows.entries()) {
      if (!row || typeof row !== 'object') {
        failed.push({ row: index + 1, message: 'Not a contact' });
        continue;
      }
      if (!row.name || !row.email || !row.phone) {
        failed.push({ row: index + 1, message: 'Name, phone and email are required' });
        continue;
      }
      const doc = buildContact(req, row, userId);
      try {
        await doc.validate();
        valid.push(doc);
      } catch (error) {
        failed.push({ row: index + 1, message: validationMessage(error) ?? 'Invalid contact' });
      }
    }

    const created = valid.length ? await Contact.insertMany(valid, { ordered: false }) : [];
    if (created.length) {
      notify('contact:created', { count: created.length }, {
        users: [userId],
        permissions: canReviewContacts(req) ? ['update_contact', 'view_contacts'] : ['update_contact'],
      });
      if (!canReviewContacts(req)) await notifyContactReviewers(userId, created.length);
    }
    return res.status(created.length ? 201 : 400).json({ created: created.length, failed });
  } catch (error) {
    logger.error('Error importing contacts:', error);
    return res.status(500).json({ message: 'Error importing contacts' });
  }
};

/**
 * Reviewers edit any contact. A proposer may edit their own proposal while it
 * is pending or rejected; editing a rejected one resubmits it for review.
 */
export const updateContact = async (req: Request, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'Invalid contact id' });
    }
    const userId = getUserId(req);
    const contact = await Contact.findById(req.params.id);
    if (!contact) {
      return res.status(404).json({ message: 'Contact not found' });
    }

    const reviewer = canReviewContacts(req);
    if (!reviewer && !isOwnOpenProposal(contact, userId)) {
      return res.status(403).json({ message: 'You can only edit your own contacts that are awaiting approval' });
    }

    const updates = pickFields(req.body, CONTACT_FIELDS);
    for (const [key, value] of Object.entries(updates)) {
      // Required fields cannot be blanked; optional ones can be cleared with ''.
      if ((key === 'name' || key === 'email' || key === 'phone') && !value) continue;
      contact.set(key, value);
    }

    let resubmitted = false;
    if (!reviewer && contact.status === CONTACT_STATUS.REJECTED) {
      contact.status = CONTACT_STATUS.PENDING;
      contact.reviewNote = undefined;
      contact.reviewedBy = undefined;
      contact.reviewedAt = undefined;
      resubmitted = true;
    }

    const updatedContact = await contact.save();
    announce('contact:updated', updatedContact);
    if (resubmitted) await notifyContactReviewers(userId);
    return res.status(200).json(updatedContact);
  } catch (error) {
    const message = validationMessage(error);
    if (message) return res.status(400).json({ message });
    logger.error('Error updating contact:', error);
    return res.status(500).json({ message: 'Error updating contact' });
  }
};

/** Holders of delete_contact delete any contact; a proposer may withdraw their own open proposal. */
export const deleteContact = async (req: Request, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'Invalid contact id' });
    }
    const userId = getUserId(req);
    const contact = await Contact.findById(req.params.id);
    if (!contact) {
      return res.status(404).json({ message: 'Contact not found' });
    }
    if (!canDeleteAnyContact(req) && !isOwnOpenProposal(contact, userId)) {
      return res.status(403).json({ message: 'You cannot delete this contact' });
    }

    await contact.deleteOne();
    announce('contact:deleted', contact);
    return res.status(200).json({ message: 'Contact deleted successfully' });
  } catch (error) {
    logger.error('Error deleting contact:', error);
    return res.status(500).json({ message: 'Error deleting contact' });
  }
};

// Search within what the caller may see.
export const searchContacts = async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const pattern = searchRegex(req.query.query);
    if (!pattern) {
      return res.status(400).json({ message: 'Search query is required' });
    }

    const contacts = await Contact.find({
      $and: [
        visibleContactsFilter(userId, canReviewContacts(req)),
        {
          $or: [
            { name: pattern },
            { email: pattern },
            { phone: pattern },
            { company: pattern },
          ],
        },
      ],
    }).sort({ name: 1 }).limit(200);

    return res.status(200).json(contacts);
  } catch (error) {
    logger.error('Error searching contacts:', error);
    return res.status(500).json({ message: 'Error searching contacts' });
  }
};
