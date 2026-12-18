import dns from "dns";
// Local ISP DNS often rejects the SRV queries mongodb+srv:// needs, so dev forces Google DNS.
// Never in production: it would override the platform resolver and break private-network
// hostnames such as *.railway.internal.
if (process.env.NODE_ENV !== "production") {
  dns.setServers(["8.8.8.8", "8.8.4.4"]);
}

import express from "express";
import mongoose from "mongoose";
import cors from "cors";
import dotenv from "dotenv";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import mongoSanitize from "express-mongo-sanitize";
// @ts-ignore — @types/compression not installed; surface-level usage only.
import compression from "compression";
import http from "http";
import path from "path";
import cron from "node-cron";
import { Server as SocketServer } from "socket.io";
import { createClient } from "redis";
import { logger } from "./utils/logger";
import routes from "./routes/index";
import authRoutes from "./routes/auth.routes";
import biometricDeviceRoutes from "./routes/biometricDevice.routes";
import errorMiddleware from "./middleware/error.middleware";
import { activityLogger } from "./middleware/activityLogger.middleware";
import { requestIdMiddleware } from "./middleware/requestId.middleware";
import { redactServerErrors } from "./middleware/redactServerErrors.middleware";
import { initializePermissions } from "./controllers/rbacController";
import { initializeCronJobs, initializeLeaveCronJobs } from "./utils/cronJobs";
import { startDomainJobs } from "./jobs";
import { UPLOADS_ROOT } from "./utils/safeUploadPath";
import { initializeRedis } from "./utils/cache";
import { initializePolicyScheduler } from "./services/policyScheduler";
import { generalLimiter } from "./middleware/rateLimit.middleware";
import { authenticateSocket, socketIdentity } from "./utils/socketAuth";
import { relayTyping } from "./services/messagingRealtime";

dotenv.config();

// ── Startup environment validation ───────────────────────────────────────────
const REQUIRED_ENV = ['PORT', 'MONGO_URI', 'JWT_SECRET', 'CORS_ORIGIN'];
const missing = REQUIRED_ENV.filter(k => !process.env[k]);
if (missing.length) {
  console.error(`❌ Missing required environment variables: ${missing.join(', ')}`);
  process.exit(1);
}

const envProblems: string[] = [];
const nodeEnv = process.env.NODE_ENV;
if (!nodeEnv || !['development', 'production', 'test'].includes(nodeEnv)) {
  // An unset NODE_ENV silently disables CSP/HSTS and enables the dev-localhost CORS allowance.
  envProblems.push('NODE_ENV must be one of: development, production, test');
}
if ((process.env.JWT_SECRET || '').length < 32) {
  envProblems.push('JWT_SECRET must be at least 32 characters');
}
if (!/^\d+$/.test(process.env.PORT || '')) {
  envProblems.push('PORT must be numeric');
}
if (!/^mongodb(\+srv)?:\/\//.test(process.env.MONGO_URI || '')) {
  envProblems.push('MONGO_URI must start with mongodb:// or mongodb+srv://');
}
if ((process.env.CORS_ORIGIN || '').split(',').some(o => o.trim() === '*')) {
  envProblems.push('CORS_ORIGIN must not contain "*" (credentials are enabled)');
}
if (nodeEnv === 'production' && !process.env.REDIS_URL) {
  console.warn('⚠️ REDIS_URL is not set in production: auth/permission caches and rate limits are per-process.');
}
if (envProblems.length) {
  console.error(`❌ Invalid environment configuration:\n - ${envProblems.join('\n - ')}`);
  process.exit(1);
}

const app = express();
const server = http.createServer(app);

// Enable ETag for conditional GET caching (304 Not Modified)
app.set('etag', 'weak');

// Keep-alive tuning — reduces TCP handshake overhead per request
server.keepAliveTimeout = 65000;   // slightly above typical LB idle timeout
server.headersTimeout = 66000;     // must be > keepAliveTimeout

// Trust proxy for secure cookies and proxies
app.set("trust proxy", 1);

// CORS allowlist — strict exact match. Substring/suffix matches were removed because
// (a) `origin.includes('localhost')` matches `evil-localhost.com`, and
// (b) `origin.endsWith('.vercel.app')` allows any attacker-controlled preview deployment.
const corsOrigins = process.env.CORS_ORIGIN?.split(',').map(s => s.trim()).filter(Boolean) || [];
const frontendUrls = process.env.FRONTEND_URL?.split(',').map(s => s.trim()).filter(Boolean) || [];
const explicitAllowed = new Set([...corsOrigins, ...frontendUrls]);

// In development, allow localhost on common ports automatically; never in production.
const isProd = process.env.NODE_ENV === 'production';
const devLocalhostPattern = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

function isOriginAllowed(origin: string): boolean {
  if (explicitAllowed.has(origin) || explicitAllowed.has(origin + '/')) return true;
  if (!isProd && devLocalhostPattern.test(origin)) return true;
  return false;
}

// CORS configuration
const corsOptions = {
  origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
    // Allow same-origin / non-browser requests (no Origin header).
    if (!origin) {
      callback(null, true);
      return;
    }

    if (isOriginAllowed(origin)) {
      callback(null, true);
    } else {
      logger.warn(`❌ CORS blocked origin: ${origin}`);
      callback(null, false);
    }
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With", "Accept"],
  optionsSuccessStatus: 200
};

app.use(cors(corsOptions));
app.options("*", cors(corsOptions));

// Security middleware
app.use(
  helmet({
    contentSecurityPolicy: isProd
      ? {
          useDefaults: true,
          directives: {
            "default-src": ["'self'"],
            "img-src": ["'self'", "data:", "blob:"],
            "script-src": ["'self'"],
            "style-src": ["'self'", "'unsafe-inline'"],
            "connect-src": ["'self'", ...Array.from(explicitAllowed)],
            "frame-ancestors": ["'none'"],
          },
        }
      : false,
    hsts: isProd ? { maxAge: 31536000, includeSubDomains: true, preload: true } : false,
    crossOriginResourcePolicy: { policy: "cross-origin" },
    // COEP intentionally off — would otherwise block the same-origin image proxy used for
    // avatar/policy file serving. Re-enable only if uploads move to a dedicated CDN.
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    frameguard: { action: "deny" },
    noSniff: true,
  })
);

// Biometric devices: authenticated by serial number + device token, and they
// post plain text, so they are routed before the body parsers and the API's
// session auth.
app.use('/api/biometric', biometricDeviceRoutes);

// Body parsing middleware
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "100kb" }));
app.use(cookieParser());

// Strip Mongo operators ($gt, $ne, dotted paths) out of anything that reaches a
// query. Without this, a handler that passes a raw `req.query` value into a
// filter — e.g. `?userId[$ne]=null` — turns an equality lookup into "any
// document". Must run after the body parsers and before any route.
app.use(mongoSanitize({ replaceWith: "_" }));

// Response compression — level 1 gives ~90% of the size savings at much lower CPU cost
app.use(compression({
  level: 1,
  threshold: 1024,
  filter: (req: express.Request, res: express.Response) => {
    if (req.headers['x-no-compression']) return false;
    return compression.filter(req, res);
  }
}));

// Response-time header for monitoring (adds X-Response-Time header)
app.use(requestIdMiddleware);
app.use(redactServerErrors);
app.use((req: express.Request, res: express.Response, next: express.NextFunction) => {
  const start = process.hrtime.bigint();
  const originalEnd = res.end.bind(res);
  (res as any).end = function (...args: any[]) {
    const ms = Number(process.hrtime.bigint() - start) / 1_000_000;
    if (!res.headersSent) {
      res.setHeader('X-Response-Time', `${ms.toFixed(2)}ms`);
    }
    return originalEnd(...args);
  };
  next();
});

// Activity logging middleware (auto-capture)
app.use(activityLogger);

// General rate limiting — 200 req/min per IP across all API routes
app.use('/api', generalLimiter);

// Serve static files.
//
// `nosniff` matters here specifically: everything under /uploads was put there
// by a user, and it is served from the API's own origin. Without it a browser
// may sniff a file's contents and execute something we labelled as a document,
// which turns an attachment into stored cross-site scripting. Uploads are
// accepted by extension and stored with the type that extension implies, so the
// declared type is trustworthy — this stops the browser second-guessing it.
// Sensitive document folders are never served statically: they hold signed
// agreements (salary), reimbursement receipts, certificates, project files and
// message attachments. They are reachable
// only through authenticated, permission-checked API routes.
const PRIVATE_UPLOAD_DIRS = /^\/(documents|receipts|certificates|projects|messages)(\/|$)/i;
app.use('/uploads', (req, res, next) => {
  if (PRIVATE_UPLOAD_DIRS.test(req.path)) return res.status(404).end();
  next();
});
app.use(
  '/uploads',
  cors(corsOptions),
  express.static(UPLOADS_ROOT, {
    setHeaders: (res) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
    },
  }),
);

// Root endpoint (for Azure health probes and browser hits)
app.get("/", (req, res) => {
  res.json({ status: "ok", service: "karyam-backend", timestamp: new Date().toISOString() });
});

// API Routes
app.use("/api", routes);
app.use("/api/auth", authRoutes);

// Error handling middleware
app.use(errorMiddleware);

// Socket.IO setup with optimizations
const io = new SocketServer(server, {
  cors: {
    origin: (origin, callback) => {
      if (!origin || isOriginAllowed(origin)) {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'));
      }
    },
    methods: ["GET", "POST"],
    credentials: true,
  },
  transports: ["websocket", "polling"],
  allowEIO3: true,
  pingTimeout: 60000,
  pingInterval: 25000,
  maxHttpBufferSize: 1e6,
  perMessageDeflate: {
    threshold: 1024
  }
});

// Every socket is authenticated in the handshake (token + live session +
// active account) and joined to its user, session and permission rooms there;
// an unauthenticated client never gets a connection. See utils/socketAuth.ts.
io.use((socket, next) => { void authenticateSocket(socket, next); });

// Presence is only broadcast to authenticated sockets — which is now all of them.
const AUTHENTICATED_ROOM = "authenticated";
let activeConnections = 0;
const MAX_CONNECTIONS = 10000;

io.on("connection", (socket) => {
  activeConnections++;
  // Registered first so every early disconnect below is counted back down.
  socket.once("disconnect", () => { activeConnections--; });

  const identity = socketIdentity(socket);
  if (activeConnections > MAX_CONNECTIONS || !identity) {
    if (identity) logger.warn(`Max connections reached: ${activeConnections}`);
    socket.disconnect(true);
    return;
  }
  const { userId } = identity;
  // Read by socket helpers that predate socket.data (e.g. the typing relay).
  (socket as unknown as { userId: string }).userId = userId;
  socket.join(AUTHENTICATED_ROOM);
  socket.emit("authenticated", { userId });
  logger.info(`Socket connected for user ${userId} (${activeConnections} active)`);

  // Root is a system account and never appears in presence.
  if (identity.role !== 'root') {
    socket.to(AUTHENTICATED_ROOM).emit("userOnline", userId);
  }

  // Older clients still send this after connecting; the handshake has already
  // done the work, so just confirm.
  socket.on("authenticate", () => {
    socket.emit("authenticated", { userId });
  });

  socket.on("ping", (data, callback) => {
    if (typeof callback === "function") {
      callback("pong");
    } else {
      socket.emit("pong", "pong");
    }
  });

  socket.on("disconnect", () => {
    if (identity.role !== 'root') {
      io.to(AUTHENTICATED_ROOM).emit("userOffline", userId);
    }
    logger.info(`Socket disconnected for user ${userId} (${activeConnections} active)`);
  });

  // Typing indicators go to the conversation's other participants only, and
  // only from a participant — see services/messagingRealtime.
  socket.on("typing", (data) => { void relayTyping(io, socket, data, true); });
  socket.on("stopTyping", (data) => { void relayTyping(io, socket, data, false); });
});

// Export for use in other files
export { io };
export default app;

// Initialize socket manager
import { setSocketIO } from "./utils/socketManager";
setSocketIO(io);

// MongoDB connection and server startup
const PORT = process.env.PORT;
const MONGODB_URI = process.env.MONGO_URI!;

mongoose
  .connect(MONGODB_URI, {
    maxPoolSize: 20,          // Increased from 10 — handles more concurrent requests
    minPoolSize: 5,           // Keep warm connections ready
    serverSelectionTimeoutMS: 5000,
    socketTimeoutMS: 45000,
    maxIdleTimeMS: 30000,
    heartbeatFrequencyMS: 10000,
    compressors: 'zlib',      // Compress wire protocol traffic
  })
  .then(async () => {
    logger.info("✅ Connected to MongoDB");
    
    // Initialize Redis (optional - fallback to in-memory if fails)
    if (process.env.REDIS_URL) {
      try {
        const redisClient = createClient({ url: process.env.REDIS_URL });
        redisClient.on('error', (err) => logger.warn('Redis Client Error:', err));
        await redisClient.connect();
        initializeRedis(redisClient);
        logger.info("✅ Connected to Redis");
      } catch (error) {
        logger.warn("⚠️ Redis connection failed, using in-memory cache");
      }
    } else {
      logger.info("ℹ️ Redis not configured, using in-memory cache");
    }
    
    // Initialize default permissions
    // await initializePermissions();
    
    // Scheduled jobs (accruals, carry-forward, reminders) must run on exactly one
    // instance. Set RUN_CRON=false on every additional replica.
    if (process.env.RUN_CRON !== 'false') {
      initializeCronJobs();
      initializeLeaveCronJobs();
      startDomainJobs();
      initializePolicyScheduler();
    } else {
      logger.info("ℹ️ RUN_CRON=false — scheduled jobs disabled on this instance");
    }
    
    server.listen(PORT, () => {
      logger.info(`🚀 Server running on port ${PORT}`);
      logger.info(`👉 Allowed origins: ${JSON.stringify(Array.from(explicitAllowed))}`);
    });
  })
  .catch((error) => {
    logger.error("❌ MongoDB connection error:", error);
    process.exit(1);
  });

// Crash-safe process handlers — log then exit so the process manager can restart cleanly.
// Silently continuing after an unhandled rejection leaves the process in undefined state.
process.on("unhandledRejection", (err: Error) => {
  logger.error("Unhandled Promise Rejection:", err);
  // Give logger a tick to flush, then exit so the orchestrator restarts us.
  setTimeout(() => process.exit(1), 100);
});

process.on("uncaughtException", (err: Error) => {
  logger.error("Uncaught Exception:", err);
  setTimeout(() => process.exit(1), 100);
});

// Graceful shutdown on termination signals.
const stopCronJobs = () => {
  try {
    cron.getTasks().forEach((task) => task.stop());
  } catch (err) {
    logger.warn("Failed to stop cron tasks", { err: (err as Error)?.message });
  }
};

let shuttingDown = false;
const gracefulShutdown = (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`Received ${signal}, shutting down gracefully...`);
  stopCronJobs();
  io.close(); // also closes the underlying HTTP server's socket.io connections
  server.close(() => {
    mongoose.connection.close().finally(() => process.exit(0));
  });
  // Keep-alive connections would otherwise hold server.close() open until the hard exit.
  (server as any).closeIdleConnections?.();
  // Force-exit after 10s if shutdown stalls.
  setTimeout(() => process.exit(1), 10000).unref();
};
process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));
