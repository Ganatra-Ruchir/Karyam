import { Request, Response, NextFunction } from 'express';

interface RateLimitEntry {
  count: number;
  resetTime: number;
}

const store: Record<string, RateLimitEntry> = {};

// Clean up expired entries every 5 minutes
const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const key of Object.keys(store)) {
    if (store[key].resetTime < now) delete store[key];
  }
}, 5 * 60 * 1000);
cleanupTimer.unref();

let limiterCount = 0;

export const createRateLimiter = (options: {
  windowMs: number;
  max: number;
  message?: string;
  keyBy?: 'ip' | 'user' | 'ip+path' | 'ip+email';
  /** Custom key; takes precedence over keyBy. */
  keyFn?: (req: Request) => string;
  /**
   * Count only requests that end in an error status. For sign-in style
   * endpoints: people who get their password right never use up the budget,
   * so a shared office address is not locked out by its own successful logins.
   */
  countFailuresOnly?: boolean;
}) => {
  // Each limiter keeps its own counters. Sharing keys across limiters made the
  // general per-IP limiter's traffic count against the login limiter.
  const namespace = `L${++limiterCount}`;

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    let key: string;

    switch (options.keyFn ? 'custom' : options.keyBy ?? 'ip+path') {
      case 'custom':
        key = `custom:${options.keyFn!(req)}`;
        break;
      case 'ip':
        key = req.ip || 'unknown';
        break;
      case 'user':
        key = req.user?._id?.toString() || req.ip || 'unknown';
        break;
      case 'ip+email': {
        // Per-account throttle so one IP cannot grind a single account, and a
        // shared NAT cannot lock out everyone else's account.
        const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 254) : '';
        key = `email:${email || 'none'}:${req.ip}`;
        break;
      }
      case 'ip+path':
      default:
        key = `${req.ip}:${req.path}`;
    }
    key = `${namespace}:${key}`;

    const refuse = () => {
      const retryAfter = Math.ceil((store[key].resetTime - now) / 1000);
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({
        success: false,
        message: options.message || 'Too many requests, please try again later.',
        retryAfter,
      });
    };

    if (options.countFailuresOnly) {
      if (store[key] && store[key].resetTime >= now && store[key].count >= options.max) return refuse();
      res.on('finish', () => {
        if (res.statusCode < 400 || res.statusCode === 429) return;
        const at = Date.now();
        if (!store[key] || store[key].resetTime < at) {
          store[key] = { count: 1, resetTime: at + options.windowMs };
        } else {
          store[key].count++;
        }
      });
      return next();
    }

    if (!store[key] || store[key].resetTime < now) {
      store[key] = { count: 1, resetTime: now + options.windowMs };
      return next();
    }

    store[key].count++;

    if (store[key].count > options.max) return refuse();

    next();
  };
};

// ── Pre-built limiters ────────────────────────────────────────────────────────

/** Signup / initial setup: 10 requests per 15 minutes per IP */
export const authLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyBy: 'ip',
  message: 'Too many attempts. Please wait 15 minutes before trying again.',
});

/**
 * Login, per IP: failures only, and generous, because a whole office signs in
 * from one address. Per-account protection is the lockout in loginLockout.ts.
 */
export const loginIpLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 50,
  keyBy: 'ip',
  countFailuresOnly: true,
  message: 'Too many failed sign-in attempts from this network. Please wait 15 minutes.',
});

/** Login: 10 failed attempts per 15 minutes per (email, IP) */
export const loginAccountLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyBy: 'ip+email',
  countFailuresOnly: true,
  message: 'Too many failed attempts for this account. Please wait 15 minutes.',
});

/** Sign-in code entry and resend: 20 failures per 15 minutes per IP */
export const loginCodeLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyBy: 'ip',
  countFailuresOnly: true,
  message: 'Too many sign-in code attempts. Please wait 15 minutes.',
});

/** Forgot password: 5 requests per hour per (email, IP), 20 per hour per IP */
export const passwordResetRequestLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 5,
  keyBy: 'ip+email',
  message: 'Too many reset requests. Please wait an hour before trying again.',
});
export const passwordResetIpLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 20,
  keyBy: 'ip',
  message: 'Too many reset requests from this network. Please wait an hour.',
});

/** OTP send/verify: 5 per 10 minutes per user (falls back to IP) */
export const otpLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 5,
  keyBy: 'user',
  message: 'Too many OTP attempts. Please wait before trying again.',
});

/** Task creation: 20 per minute per user */
export const taskCreationLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 20,
  keyBy: 'user',
  message: 'Too many tasks created. Please wait before creating more.',
});

/** Comment posting: 30 per minute per user */
export const commentLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 30,
  keyBy: 'user',
  message: 'Too many comments. Please wait before adding more.',
});

/** General API: 600 requests per minute per IP (keyed on IP alone so varying the path cannot reset it) */
export const generalLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 600,
  keyBy: 'ip',
  message: 'Too many requests. Please slow down.',
});
