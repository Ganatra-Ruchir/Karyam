import { Router } from 'express';
import { healthCheck, readinessCheck, livenessCheck } from '../controllers/healthController';
import { protect } from '../middleware/auth.middleware';

const router = Router();

// /health/live and /health/ready are kept open for orchestrator probes (Azure,
// k8s) — they return only a binary status. The richer /health endpoint exposes
// memory %, DB pool, etc., so it requires authentication (SECURITY_AUDIT #24).
router.get('/health', protect, healthCheck);
router.get('/health/ready', readinessCheck);
router.get('/health/live', livenessCheck);

export default router;
