import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import {
  uploadMiddleware,
  uploadUserAvatar,
  uploadTeamMemberAvatar,
  getAvatar,
  deleteUserAvatar,
  deleteTeamMemberAvatar
} from '../controllers/avatarController';
import { protect } from '../middleware/auth.middleware';

const router = Router();

// Wrap the multer middleware so file-size limits and fileFilter rejections
// surface as 4xx with a descriptive message instead of a generic 500.
const handleAvatarUpload = (req: Request, res: Response, next: NextFunction) => {
  uploadMiddleware(req, res, (err: any) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      const message = err.code === 'LIMIT_FILE_SIZE'
        ? 'Avatar must be 5MB or smaller'
        : `Upload error: ${err.message}`;
      return res.status(status).json({ success: false, message });
    }
    // Custom fileFilter Error (unsupported mime type)
    return res.status(415).json({ success: false, message: err.message || 'Unsupported file type' });
  });
};

router.get('/:id', protect, getAvatar);
router.post('/user/:id', protect, handleAvatarUpload, uploadUserAvatar);
router.post('/team-member/:id', protect, handleAvatarUpload, uploadTeamMemberAvatar);
router.delete('/user/:id', protect, deleteUserAvatar);
router.delete('/team-member/:id', protect, deleteTeamMemberAvatar);

export default router;
