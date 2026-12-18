import express from 'express';
import { handlePushApi } from '../controllers/biometricController';
import { createRateLimiter } from '../middleware/rateLimit.middleware';

/**
 * Endpoints biometric devices call (ZKTeco ADMS push).
 *
 * Mounted in server.ts ahead of the JSON/form body parsers, so the device's
 * plain-text body reaches the parser intact whatever content type the firmware
 * declares, and ahead of the API's session auth: a device has no session. It
 * authenticates with its serial number plus its own push token — see
 * handlePushApi.
 *
 * Firmware that can only be given a server address uses the token-in-path
 * form: /api/biometric/d/<token>/iclock/cdata.
 */
const router = express.Router();

const DEVICE_PATHS = ['/push', '/cdata', '/getrequest', '/devicecmd', '/iclock/cdata', '/iclock/getrequest', '/iclock/devicecmd'];

const perDeviceLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 120,
  keyFn: (req) => `biometric:${typeof req.query.SN === 'string' ? req.query.SN.slice(0, 64) : req.ip}`,
  message: 'Too many requests from this device',
});

const rawText = express.text({ type: () => true, limit: '1mb' });

router.all([...DEVICE_PATHS, ...DEVICE_PATHS.map(p => `/d/:token${p}`)], perDeviceLimiter, rawText, handlePushApi);

export default router;
