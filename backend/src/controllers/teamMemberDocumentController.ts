import { Request, Response } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import TeamMemberDocument, { TEAM_MEMBER_DOCUMENT_TYPES } from '../models/TeamMemberDocument';
import TeamMember from '../models/TeamMember';
import { parseDate } from '../utils/parseDate';
import { logger } from '../utils/logger';
import { holdsAllPermissions, isRoot, refuseSelfDecision } from '../utils/authorization';
import { recordHRAudit } from '../utils/hrAudit';
import type { PermissionName } from '../constants/permissions';

const DOCUMENT_BUCKET = 'teamMemberDocuments';

const PDF_MIME = 'application/pdf';
const IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
const WORD_MIMES = [
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
];

const ALLOWED_MIME = new Set([PDF_MIME, ...IMAGE_MIMES, ...WORD_MIMES]);

// Per-type narrowing applied in the handler, where the parsed `documentType`
// body field is reliably available. Aadhaar and PAN are statutory identity
// documents and must be filed as PDF; a scan pasted into an image is rejected.
const DOCUMENT_TYPE_MIME: Record<string, string[]> = {
  aadhaar_card: [PDF_MIME],
  pan_card: [PDF_MIME],
  cancelled_cheque: [PDF_MIME, ...IMAGE_MIMES],
  cv: [PDF_MIME, ...WORD_MIMES],
};

const MIME_EXTENSIONS: Record<string, string[]> = {
  [PDF_MIME]: ['.pdf'],
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/jpg': ['.jpg', '.jpeg'],
  'image/webp': ['.webp'],
  'application/msword': ['.doc'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
};

const documentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_MIME.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only PDF, PNG/JPEG/WEBP images and Word documents are allowed'));
    }
  },
});

export const documentUploadMiddleware = documentUpload.single('document');

/**
 * Who may do what with a member's paperwork (Aadhaar, PAN, cheque, CV).
 *
 * The member themself may list, download and upload their own documents, and
 * delete their own UNVERIFIED uploads. Anyone else needs the document
 * permission for the action — `view_team_members` is not enough: it is held by
 * managers and analysts who have no business reading identity documents.
 */
type DocumentAction = 'read' | 'upload' | 'delete' | 'verify';
const STAFF_PERMISSIONS: Record<DocumentAction, PermissionName[]> = {
  read: ['view_documents'],
  upload: ['upload_documents', 'update_team_member'],
  delete: ['delete_documents', 'delete_team_member'],
  verify: ['approve_documents', 'update_team_member'],
};

const holdsAny = (user: unknown, permissions: PermissionName[]): boolean =>
  isRoot(user as any) || permissions.some((p) => holdsAllPermissions(user, [p]));

async function isOwnRecord(req: Request, teamMemberId: unknown): Promise<boolean> {
  const callerId = String((req.user as any)?._id ?? '');
  if (!callerId || !mongoose.isValidObjectId(String(teamMemberId))) return false;
  const member = await TeamMember.findById(teamMemberId).select('userId').lean();
  return !!member?.userId && String(member.userId) === callerId;
}

async function mayAct(req: Request, action: DocumentAction, teamMemberId: unknown): Promise<'staff' | 'self' | null> {
  if (holdsAny(req.user, STAFF_PERMISSIONS[action])) return 'staff';
  if (action !== 'verify' && (await isOwnRecord(req, teamMemberId))) return 'self';
  return null;
}

/** Last four characters only — the full number is on the document itself. */
export function maskDocumentNumber(value?: string | null): string | undefined {
  if (!value) return undefined;
  const clean = String(value).replace(/\s+/g, '');
  if (clean.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(clean.length - 4, 8))}${clean.slice(-4)}`;
}

const presentDocument = (doc: any) => {
  const plain = typeof doc?.toObject === 'function' ? doc.toObject() : { ...doc };
  plain.documentNumber = maskDocumentNumber(plain.documentNumber);
  return plain;
};

/**
 * Stores an team member document in GridFS. Mirrors the avatar/task-attachment
 * pattern: files never touch the local disk, which is ephemeral in the deployed
 * environment and left earlier uploads unreachable.
 */
export const uploadDocument = async (req: Request, res: Response) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: 'No file uploaded' });
    }

    const { teamMemberId, documentType, documentName, documentNumber, notes } = req.body;

    if (!teamMemberId || !documentType || !documentName) {
      return res.status(400).json({ message: 'Missing required fields' });
    }
    if (!mongoose.isValidObjectId(teamMemberId)) {
      return res.status(400).json({ message: 'Invalid team member id' });
    }
    if (!(TEAM_MEMBER_DOCUMENT_TYPES as readonly string[]).includes(documentType)) {
      return res.status(400).json({
        message: `Document type must be one of: ${TEAM_MEMBER_DOCUMENT_TYPES.join(', ')}`,
      });
    }

    const allowedForType = DOCUMENT_TYPE_MIME[documentType] ?? [...ALLOWED_MIME];
    const extension = path.extname(req.file.originalname).toLowerCase();
    const expectedExtensions = MIME_EXTENSIONS[req.file.mimetype] ?? [];
    if (!allowedForType.includes(req.file.mimetype) || !expectedExtensions.includes(extension)) {
      return res.status(400).json({
        message: documentType === 'aadhaar_card' || documentType === 'pan_card'
          ? 'Aadhaar and PAN cards must be uploaded as a PDF'
          : 'The uploaded file type is not accepted for this document type',
      });
    }

    let expiryDate: Date | undefined;
    if (req.body.expiryDate) {
      const parsed = parseDate(req.body.expiryDate);
      if (!parsed) {
        return res.status(400).json({ message: 'Expiry date is not a valid date' });
      }
      expiryDate = parsed;
    }

    const teamMember = await TeamMember.findById(teamMemberId).select('_id').lean();
    if (!teamMember) {
      return res.status(404).json({ message: 'Team Member not found' });
    }

    const access = await mayAct(req, 'upload', teamMemberId);
    if (!access) {
      return res.status(403).json({ message: 'You cannot upload documents for this team member' });
    }

    // `as any`: the driver types `connection.db` as possibly-undefined; GridFSBucket
    // needs a Db. Same pattern as avatarController.ts.
    const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db as any, {
      bucketName: DOCUMENT_BUCKET,
    });

    const uploadStream = bucket.openUploadStream(req.file.originalname, {
      contentType: req.file.mimetype,
      metadata: { teamMemberId, documentType, uploadedBy: req.user?._id },
    });

    let responded = false;
    const safeSend = (status: number, body: any) => {
      if (responded || res.headersSent) return;
      responded = true;
      res.status(status).json(body);
    };

    uploadStream.end(req.file.buffer);

    uploadStream.on('finish', async () => {
      try {
        const fileId = uploadStream.id as mongoose.Types.ObjectId;
        const document = await TeamMemberDocument.create({
          teamMemberId,
          documentType,
          documentName,
          documentNumber,
          fileId,
          filePath: `/api/team-member-documents/file/${fileId.toString()}/download`,
          fileSize: req.file!.size,
          mimeType: req.file!.mimetype,
          uploadedBy: req.user?._id,
          expiryDate,
          notes,
        });

        await recordHRAudit(req, {
          action: access === 'self' ? 'document_self_uploaded' : 'document_uploaded',
          entityType: 'document',
          entityId: document._id,
          changes: { teamMemberId: String(teamMemberId), documentType },
        });

        safeSend(201, presentDocument(document));
      } catch (err: any) {
        try {
          await bucket.delete(uploadStream.id as mongoose.Types.ObjectId);
        } catch (cleanupError: any) {
          logger.warn('Orphaned team member document file could not be removed', {
            error: cleanupError?.message,
          });
        }
        logger.error('Team Member document persist error', { error: err?.message });
        safeSend(400, { message: 'Error uploading document', error: err.message });
      }
    });

    uploadStream.on('error', (error) => {
      logger.error('Team Member document upload error', { error: error.message });
      safeSend(500, { message: 'Upload failed' });
    });
  } catch (error: any) {
    logger.error('Team Member document upload error', { error: error?.message });
    res.status(400).json({ message: 'Error uploading document', error: error.message });
  }
};

export const getTeamMemberDocuments = async (req: Request, res: Response) => {
  try {
    if (!mongoose.isValidObjectId(req.params.teamMemberId)) {
      return res.status(400).json({ message: 'Invalid team member id' });
    }
    if (!(await mayAct(req, 'read', req.params.teamMemberId))) {
      return res.status(403).json({ message: 'You cannot view these documents' });
    }
    const documents = await TeamMemberDocument.find({ teamMemberId: req.params.teamMemberId })
      .populate('uploadedBy', 'name')
      .populate('verifiedBy', 'name')
      .sort({ createdAt: -1 })
      .lean();
    res.json(documents.map(presentDocument));
  } catch (error) {
    res.status(500).json({ message: 'Error fetching documents', error });
  }
};

/**
 * Streams a stored document out of GridFS. Always sent as an attachment so a
 * PDF or Word file can never be rendered inline in the browser.
 */
export const downloadDocument = async (req: Request, res: Response) => {
  try {
    if (!mongoose.isValidObjectId(req.params.fileId)) {
      return res.status(400).json({ message: 'Invalid file id' });
    }
    const fileId = new mongoose.Types.ObjectId(req.params.fileId);

    const document = await TeamMemberDocument.findOne({ fileId }).select('_id teamMemberId documentType').lean();
    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }
    if (!(await mayAct(req, 'read', document.teamMemberId))) {
      return res.status(403).json({ message: 'You cannot download this document' });
    }

    // `as any`: the driver types `connection.db` as possibly-undefined; GridFSBucket
    // needs a Db. Same pattern as avatarController.ts.
    const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db as any, {
      bucketName: DOCUMENT_BUCKET,
    });

    const files = await bucket.find({ _id: fileId }).toArray();
    if (!files || files.length === 0) {
      return res.status(404).json({ message: 'Document file not found' });
    }

    const fileName = (files[0].filename || 'document').replace(/["\r\n]/g, '');
    res.set('Content-Type', files[0].contentType || 'application/octet-stream');
    res.set('Content-Disposition', `attachment; filename="${fileName}"`);
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cache-Control', 'private, no-store');

    await recordHRAudit(req, {
      action: 'document_downloaded',
      entityType: 'document',
      entityId: document._id,
      changes: { teamMemberId: String(document.teamMemberId), documentType: document.documentType },
    });

    const downloadStream = bucket.openDownloadStream(fileId);
    downloadStream.pipe(res);

    downloadStream.on('error', (error) => {
      logger.error('Team Member document download error', { error: error.message });
      if (!res.headersSent) res.status(404).json({ message: 'Document file not found' });
    });
  } catch (error: any) {
    logger.error('Team Member document download error', { error: error?.message });
    if (!res.headersSent) res.status(500).json({ message: 'Error downloading document' });
  }
};

export const verifyDocument = async (req: Request, res: Response) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid document id' });
    }
    const existing = await TeamMemberDocument.findById(req.params.id).select('teamMemberId').lean();
    if (!existing) {
      return res.status(404).json({ message: 'Document not found' });
    }
    if (!(await mayAct(req, 'verify', existing.teamMemberId))) {
      return res.status(403).json({ message: 'You cannot verify documents' });
    }
    const refusal = await refuseSelfDecision(req.user, { teamMemberId: existing.teamMemberId });
    if (refusal) return res.status(403).json({ message: 'You cannot verify your own documents' });

    const document = await TeamMemberDocument.findOneAndUpdate(
      { _id: req.params.id, isVerified: { $ne: true } },
      { isVerified: true, verifiedBy: req.user?._id, verifiedAt: new Date() },
      { new: true }
    );
    if (!document) {
      return res.status(409).json({ message: 'This document is already verified' });
    }

    await recordHRAudit(req, {
      action: 'document_verified',
      entityType: 'document',
      entityId: document._id,
    });

    res.json(presentDocument(document));
  } catch (error: any) {
    logger.error('Team Member document verify error', { error: error?.message });
    res.status(400).json({ message: 'Error verifying document' });
  }
};

export const deleteDocument = async (req: Request, res: Response) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid document id' });
    }
    const document = await TeamMemberDocument.findById(req.params.id);
    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }
    const access = await mayAct(req, 'delete', document.teamMemberId);
    if (!access) {
      return res.status(403).json({ message: 'You cannot delete this document' });
    }
    // A verified document is part of the record; only HR removes it.
    if (access === 'self' && document.isVerified) {
      return res.status(403).json({ message: 'A verified document can only be removed by HR' });
    }

    if (document.fileId) {
      // `as any`: the driver types `connection.db` as possibly-undefined; GridFSBucket
      // needs a Db. Same pattern as avatarController.ts.
      const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db as any, {
        bucketName: DOCUMENT_BUCKET,
      });
      try {
        await bucket.delete(document.fileId);
      } catch (bucketError: any) {
        // The metadata record is still worth removing even if the blob is gone.
        logger.warn('Team Member document file already missing from storage', {
          documentId: document._id,
          error: bucketError?.message,
        });
      }
    } else {
      // Records written before storage moved to GridFS still point at a local file.
      const filePath = path.join(__dirname, '../../public', document.filePath);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }

    await document.deleteOne();

    await recordHRAudit(req, {
      action: 'document_deleted',
      entityType: 'document',
      entityId: document._id,
      changes: { teamMemberId: String(document.teamMemberId), documentType: document.documentType },
    });

    res.json({ message: 'Document deleted successfully' });
  } catch (error: any) {
    logger.error('Team Member document delete error', { error: error?.message });
    res.status(500).json({ message: 'Error deleting document', error: error.message });
  }
};
