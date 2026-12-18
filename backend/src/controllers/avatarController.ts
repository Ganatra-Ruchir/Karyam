import { Request, Response } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import User from '../models/User';
import TeamMember from '../models/TeamMember';
import { logger } from '../utils/logger';
import { isRoot, holdsAllPermissions } from '../utils/authorization';

const ALLOWED_AVATAR_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

// Who may act on someone else's avatar: root, or a holder of the permission that
// governs editing that kind of record. Role labels carry no built-in privilege —
// see utils/authorization.ts.

const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_AVATAR_MIME.has(file.mimetype)) {
      cb(null, true);
    } else {
      // Reject SVG and anything non-raster; SVG can carry stored XSS.
      cb(new Error('Only PNG/JPEG/WEBP/GIF images are allowed'));
    }
  },
});

export const uploadMiddleware = upload.single('avatar');

const avatarBucket = () =>
  new mongoose.mongo.GridFSBucket(mongoose.connection.db as any, { bucketName: 'avatars' });

/** The GridFS id behind an `/api/avatars/<id>` URL, or null for anything else. */
const storedAvatarId = (avatarUrl: unknown): mongoose.Types.ObjectId | null => {
  if (typeof avatarUrl !== 'string') return null;
  const match = avatarUrl.match(/^\/api\/avatars\/([0-9a-fA-F]{24})$/);
  return match ? new mongoose.Types.ObjectId(match[1]) : null;
};

/** Best effort: a file that is already gone needs no deleting. */
const deleteAvatarFile = async (fileId: mongoose.Types.ObjectId | null): Promise<void> => {
  if (!fileId) return;
  try {
    await avatarBucket().delete(fileId);
  } catch (error) {
    logger.warn('Could not delete avatar file', { fileId: String(fileId), error: (error as Error)?.message });
  }
};

/**
 * Store an uploaded image, point the record at it with `persist`, then remove
 * the image it replaces. If the record cannot be updated the new file is
 * removed instead, so a failed save leaves no orphan behind.
 */
const storeAvatar = (
  req: Request,
  res: Response,
  filename: string,
  metadata: Record<string, string>,
  previousUrl: unknown,
  persist: (avatarUrl: string) => Promise<void>,
): void => {
  const uploadStream = avatarBucket().openUploadStream(filename, {
    contentType: req.file!.mimetype,
    metadata,
  });

  let responded = false;
  const safeSend = (status: number, body: Record<string, unknown>) => {
    if (responded || res.headersSent) return;
    responded = true;
    res.status(status).json(body);
  };

  uploadStream.on('finish', async () => {
    const newId = uploadStream.id as mongoose.Types.ObjectId;
    const avatarUrl = `/api/avatars/${newId}`;
    try {
      await persist(avatarUrl);
    } catch (err) {
      logger.error('Avatar persist error', { error: (err as Error)?.message });
      await deleteAvatarFile(newId);
      return safeSend(500, { success: false, message: 'Failed to save avatar' });
    }
    const previousId = storedAvatarId(previousUrl);
    if (previousId && !previousId.equals(newId)) await deleteAvatarFile(previousId);
    safeSend(200, { success: true, avatarUrl });
  });

  uploadStream.on('error', (error) => {
    logger.error('Avatar upload error', { error: error.message });
    safeSend(500, { success: false, message: 'Upload failed' });
  });

  uploadStream.end(req.file!.buffer);
};

function getRequesterId(req: Request): string | undefined {
  return (req.user as any)?._id?.toString();
}

/** May the caller act on another *user's* avatar? */
function canManageUsers(req: Request): boolean {
  if (isRoot(req.user)) return true;
  return holdsAllPermissions(req.user, ['update_user']);
}

/** May the caller act on another *team member's* avatar? */
function canManageTeamMembers(req: Request): boolean {
  if (isRoot(req.user)) return true;
  return holdsAllPermissions(req.user, ['update_team_member']);
}

/**
 * The user whose avatar is being changed, or a response already sent. Root is
 * invisible to everyone but root, so a non-root caller gets the same 404 as for
 * an id that does not exist.
 */
const loadTargetUser = async (req: Request, res: Response) => {
  const userId = req.params.id;
  if (!mongoose.isValidObjectId(userId)) {
    res.status(400).json({ success: false, message: 'Invalid user id' });
    return null;
  }
  if (userId !== getRequesterId(req) && !canManageUsers(req)) {
    res.status(403).json({ success: false, message: 'Forbidden' });
    return null;
  }
  const user = await User.findById(userId).select('role avatarUrl').lean();
  if (!user || (user.role === 'root' && !isRoot(req.user))) {
    res.status(404).json({ success: false, message: 'User not found' });
    return null;
  }
  return user;
};

const loadTargetTeamMember = async (req: Request, res: Response) => {
  const teamMemberId = req.params.id;
  if (!mongoose.isValidObjectId(teamMemberId)) {
    res.status(400).json({ success: false, message: 'Invalid team member id' });
    return null;
  }
  const teamMember = await TeamMember.findById(teamMemberId).select('userId avatarUrl').lean();
  if (!teamMember) {
    res.status(404).json({ success: false, message: 'Team member not found' });
    return null;
  }
  if (!canManageTeamMembers(req)) {
    const requesterId = getRequesterId(req);
    if (!teamMember.userId || teamMember.userId.toString() !== requesterId) {
      res.status(403).json({ success: false, message: 'Forbidden' });
      return null;
    }
  }
  return teamMember;
};

export const uploadUserAvatar = async (req: Request, res: Response) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file uploaded' });
    }
    const user = await loadTargetUser(req, res);
    if (!user) return;
    const userId = String(user._id);

    storeAvatar(req, res, `user_${userId}_${Date.now()}`, { userId, type: 'user' }, user.avatarUrl, async (avatarUrl) => {
      await User.updateOne({ _id: user._id }, { $set: { avatarUrl } });
      logger.info(`Avatar uploaded for user ${userId}`);
    });
  } catch (error) {
    logger.error('Upload user avatar error', { error: (error as Error)?.message });
    if (!res.headersSent) res.status(500).json({ success: false, message: 'Upload failed' });
  }
};

export const uploadTeamMemberAvatar = async (req: Request, res: Response) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file uploaded' });
    }
    const teamMember = await loadTargetTeamMember(req, res);
    if (!teamMember) return;
    const teamMemberId = String(teamMember._id);

    storeAvatar(
      req,
      res,
      `team_member_${teamMemberId}_${Date.now()}`,
      { teamMemberId, type: 'teamMember' },
      teamMember.avatarUrl,
      async (avatarUrl) => {
        await TeamMember.updateOne({ _id: teamMember._id }, { $set: { avatarUrl } });
        logger.info(`Avatar uploaded for team member ${teamMemberId}`);
      },
    );
  } catch (error) {
    logger.error('Upload team member avatar error', { error: (error as Error)?.message });
    if (!res.headersSent) res.status(500).json({ success: false, message: 'Upload failed' });
  }
};

export const getAvatar = async (req: Request, res: Response) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid avatar id' });
    }
    const fileId = new mongoose.Types.ObjectId(req.params.id);
    const bucket = avatarBucket();

    const files = await bucket.find({ _id: fileId }).toArray();
    if (!files || files.length === 0) {
      return res.status(404).json({ success: false, message: 'Avatar not found' });
    }

    const contentType = files[0].contentType || 'image/jpeg';
    // Defense in depth: never serve SVG even if one slipped past upload validation.
    if (contentType === 'image/svg+xml') {
      return res.status(415).json({ success: false, message: 'Unsupported media type' });
    }

    res.set('Content-Type', contentType);
    res.set('Cache-Control', 'private, max-age=86400');
    res.set('X-Content-Type-Options', 'nosniff');

    const downloadStream = bucket.openDownloadStream(fileId);
    downloadStream.pipe(res);

    downloadStream.on('error', () => {
      if (!res.headersSent) res.status(404).json({ success: false, message: 'Avatar not found' });
    });
  } catch (error) {
    logger.error('Get avatar error', { error: (error as Error)?.message });
    if (!res.headersSent) res.status(500).json({ success: false, message: 'Could not load avatar' });
  }
};

export const deleteUserAvatar = async (req: Request, res: Response) => {
  try {
    const user = await loadTargetUser(req, res);
    if (!user) return;
    if (!user.avatarUrl) {
      return res.status(404).json({ success: false, message: 'No avatar found' });
    }

    await deleteAvatarFile(storedAvatarId(user.avatarUrl));
    await User.updateOne({ _id: user._id }, { $unset: { avatarUrl: 1 } });

    logger.info(`Avatar deleted for user ${user._id}`);
    res.json({ success: true, message: 'Avatar deleted' });
  } catch (error) {
    logger.error('Delete user avatar error', { error: (error as Error)?.message });
    res.status(500).json({ success: false, message: 'Could not delete avatar' });
  }
};

export const deleteTeamMemberAvatar = async (req: Request, res: Response) => {
  try {
    const teamMember = await loadTargetTeamMember(req, res);
    if (!teamMember) return;
    if (!teamMember.avatarUrl) {
      return res.status(404).json({ success: false, message: 'No avatar found' });
    }

    await deleteAvatarFile(storedAvatarId(teamMember.avatarUrl));
    await TeamMember.updateOne({ _id: teamMember._id }, { $unset: { avatarUrl: 1 } });

    logger.info(`Avatar deleted for team member ${teamMember._id}`);
    res.json({ success: true, message: 'Avatar deleted' });
  } catch (error) {
    logger.error('Delete team member avatar error', { error: (error as Error)?.message });
    res.status(500).json({ success: false, message: 'Could not delete avatar' });
  }
};
