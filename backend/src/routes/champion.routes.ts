import express from 'express';
import { authenticateToken } from '../middleware/auth.middleware';
import { validateObjectId } from '../middleware/validation.middleware';
import {
  nominateChampion,
  getChampions,
  getAnnouncedChampions,
  getAllScores,
  getLeaderboard,
  reviewChampion,
  announceChampion,
} from '../controllers/championController';

const router = express.Router();
router.use(authenticateToken);

// Permission checks (view_champion / manage_champion) are in the controller.
router.get('/announced', getAnnouncedChampions);
router.get('/scores', getAllScores);
// Open to every authenticated user by design — see the controller comment. The
// payload is narrower than /scores for exactly that reason.
router.get('/leaderboard', getLeaderboard);
router.get('/', getChampions);
router.post('/nominate', nominateChampion);
router.patch('/:id/review', validateObjectId(), reviewChampion);
router.patch('/:id/announce', validateObjectId(), announceChampion);

export default router;
