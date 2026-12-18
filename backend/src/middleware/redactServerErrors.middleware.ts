import { Request, Response, NextFunction } from 'express';
import { logger } from '../utils/logger';

/**
 * Production safety net for 5xx bodies written directly by controllers.
 *
 * Many handlers answer `res.status(500).json({ message: error.message, error })`,
 * which hands database and driver internals (cast errors, duplicate-key
 * details, stack-ish messages) to the client. The error middleware already
 * hides these for errors passed to `next()`; this covers the direct writes.
 * Friendly messages pass through; raw error fields never do.
 */
const INTERNAL_MESSAGE = /cast to|e11000|validation failed|mongo|buffering timed out|econn|etimedout|cannot read prop|is not a function|is not defined|undefined|unexpected token|topology|socket hang up|jwt|stack/i;
const RAW_FIELDS = ['error', 'errors', 'stack', 'details', 'err'];

export const redactServerErrors = (req: Request, res: Response, next: NextFunction) => {
  if (process.env.NODE_ENV !== 'production') return next();

  const json = res.json.bind(res);
  res.json = ((body?: unknown) => {
    if (res.statusCode >= 500 && body && typeof body === 'object' && !Array.isArray(body)) {
      const original = body as Record<string, unknown>;
      const redacted: Record<string, unknown> = { ...original };
      let removed = false;
      for (const key of RAW_FIELDS) {
        if (key in redacted) {
          delete redacted[key];
          removed = true;
        }
      }
      if (typeof redacted.message === 'string' && INTERNAL_MESSAGE.test(redacted.message)) {
        redacted.message = 'Something went wrong. Please try again.';
        removed = true;
      }
      if (removed) {
        logger.warn('Redacted internal detail from a 5xx response', {
          requestId: req.requestId,
          path: req.originalUrl,
          message: typeof original.message === 'string' ? original.message : undefined,
        });
        redacted.requestId = req.requestId;
        return json(redacted);
      }
    }
    return json(body);
  }) as Response['json'];
  next();
};
