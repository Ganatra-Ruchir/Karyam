import multer from 'multer';
import path from 'path';
import fs from 'fs';
import mongoSanitize from 'express-mongo-sanitize';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { UPLOADS_ROOT } from '../utils/safeUploadPath';

// Ensure upload directories exist
const uploadDirs = ['receipts', 'documents', 'certificates', 'assets'];

uploadDirs.forEach(dir => {
  const fullPath = path.join(UPLOADS_ROOT, dir);
  if (!fs.existsSync(fullPath)) {
    fs.mkdirSync(fullPath, { recursive: true });
  }
});

// Configure storage
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    // Sub-folder by field name; anything else lands at the uploads root.
    const sub =
      file.fieldname === 'receipts' ? 'receipts'
      : file.fieldname === 'documents' ? 'documents'
      : file.fieldname === 'certificate' ? 'certificates'
      : file.fieldname === 'asset' ? 'assets'
      : '';
    cb(null, path.join(UPLOADS_ROOT, sub));
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
  }
});

// File filter
const fileFilter = (req: any, file: any, cb: any) => {
  // Anchored: the old unanchored regex also accepted names like ".pdf.html" or odd
  // MIME strings that merely contained one of these words.
  const allowedExtensions = /^\.(jpe?g|png|pdf|docx?|xlsx?)$/;
  const allowedMimeTypes = /^(image\/(jpeg|png)|application\/(pdf|msword|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet)|vnd\.ms-excel))$/;
  const extname = allowedExtensions.test(path.extname(file.originalname).toLowerCase());
  const mimetype = allowedMimeTypes.test(file.mimetype);

  if (mimetype && extname) {
    return cb(null, true);
  } else {
    cb(new Error('Only images, PDFs, and documents are allowed!'));
  }
};

// Create multer instance
export const upload = multer({
  storage: storage,
  limits: {
    fileSize: 5 * 1024 * 1024 // 5MB limit
  },
  fileFilter: fileFilter
});

/**
 * Run a multer middleware, then strip Mongo operators from the fields it parsed.
 * The global mongo-sanitize runs before any route, so it never sees multipart
 * fields — and multer turns `a[$ne]=x` into `{ a: { $ne: 'x' } }`.
 */
export const withSanitizedBody = (multerMiddleware: RequestHandler): RequestHandler =>
  (req: Request, res: Response, next: NextFunction) => {
    multerMiddleware(req, res, (err?: unknown) => {
      if (err) return next(err);
      if (req.body && typeof req.body === 'object') {
        req.body = mongoSanitize.sanitize(req.body, { replaceWith: '_' });
      }
      next();
    });
  };

// Middleware for single file upload
export const uploadSingle = (fieldName: string) => withSanitizedBody(upload.single(fieldName));

// Middleware for multiple files upload
export const uploadMultiple = (fieldName: string, maxCount: number = 5) =>
  withSanitizedBody(upload.array(fieldName, maxCount));
