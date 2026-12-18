import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import {
  documentUploadMiddleware,
  uploadDocument,
  getTeamMemberDocuments,
  downloadDocument,
  verifyDocument,
  deleteDocument
} from '../controllers/teamMemberDocumentController';
import { protect } from '../middleware/auth.middleware';

const router = Router();

router.use(protect);

// Wrap the multer middleware so file-size limits and fileFilter rejections
// surface as 4xx with a descriptive message instead of a generic 500.
const handleDocumentUpload = (req: Request, res: Response, next: NextFunction) => {
  documentUploadMiddleware(req, res, (err: any) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      const message = err.code === 'LIMIT_FILE_SIZE'
        ? 'Document must be 10MB or smaller'
        : `Upload error: ${err.message}`;
      return res.status(status).json({ message });
    }
    // Custom fileFilter Error (unsupported mime type)
    return res.status(415).json({ message: err.message || 'Unsupported file type' });
  });
};

// Every handler decides access itself: the member may work with their own
// paperwork, anyone else needs the document permission for the action
// (view_documents to list or download, upload_documents / update_team_member
// to upload, approve_documents / update_team_member to verify,
// delete_documents / delete_team_member to delete). view_team_members alone
// no longer opens identity documents.
router.post('/upload', handleDocumentUpload, uploadDocument);
router.get('/team-member/:teamMemberId', getTeamMemberDocuments);
// Static segment — must precede '/:id' or 'file' is read as a document id.
router.get('/file/:fileId/download', downloadDocument);
router.patch('/:id/verify', verifyDocument);
router.delete('/:id', deleteDocument);

export default router;
