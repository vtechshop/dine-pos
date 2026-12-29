import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import compression from 'compression';
import morgan from 'morgan';
import dotenv from 'dotenv';
import path from 'path';
import { createServer } from 'http';
import { randomUUID } from 'crypto';
import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { makeRateLimiter } from './utils/rateLimiter';
import { setIo } from './utils/ioRegistry';
import { menuSync, registerMenuRoom } from './utils/menuSync';
import connectDB from './config/database';
import { connectRedis, getRedisClient, closeRedis, redisHealthCheck, registerSubClient } from './config/redis';
import { connectPinLimiterRedis, closePinLimiterRedis } from './utils/pinAttemptStore';
import { logger } from './utils/logger';
import ChatMessage from './models/ChatMessage';
import PrinterDevice from './models/PrinterDevice';
import PrintJob from './models/PrintJob';
import { flushablePrintJobsFilter } from './utils/printFlush';
import Settings from './models/Settings';

// Route imports
import categoryRoutes from './routes/categoryRoutes';
import productRoutes from './routes/productRoutes';
import kitchenStationRoutes from './routes/kitchenStationRoutes';
import orderRoutes from './routes/orderRoutes';
import settingsRoutes from './routes/settingsRoutes';
import seedRoutes from './routes/seedRoutes';
import menuRoutes from './routes/menuRoutes';
import chatRoutes from './routes/chatRoutes';
import authRoutes from './routes/authRoutes';
import hotelRoutes from './routes/hotelRoutes';
import verifyRoutes from './routes/verifyRoutes';
import superAdminRoutes from './routes/superAdminRoutes';
import ticketRoutes from './routes/ticketRoutes';
import uploadRoutes from './routes/uploadRoutes';
import tableRoutes from './routes/tableRoutes';
import reservationRoutes from './routes/reservationRoutes';
import searchRoutes from './routes/searchRoutes';
import { sanitizeRequest } from './utils/sanitizeRequest';
import waitlistRoutes from './routes/waitlistRoutes';
import publicReservationRoutes from './routes/publicReservationRoutes';
import expenseRoutes from './routes/expenseRoutes';
import wasteRoutes from './routes/wasteRoutes';
import aggregatorRoutes from './routes/aggregatorRoutes';
import ingredientRoutes from './routes/ingredientRoutes';
import reportRoutes from './routes/reportRoutes';
import remoteConfigRoutes from './routes/remoteConfigRoutes';
import deviceRoutes from './routes/deviceRoutes';
import notificationRoutes from './routes/notificationRoutes';
import waiterRoutes from './routes/waiterRoutes';
import cashierRoutes from './routes/cashierRoutes';
import auditRoutes from './routes/auditRoutes';
import sessionRoutes from './routes/sessionRoutes';
import qrRoutes from './routes/qrRoutes';
import loyaltyRoutes  from './routes/loyaltyRoutes';
import campaignRoutes from './routes/campaignRoutes';
import messagingProviderRoutes from './routes/messagingProviderRoutes';
import messagingWebhookRoutes from './routes/messagingWebhookRoutes';
import whatsappSettingsRoutes from './routes/whatsappSettingsRoutes';
import whatsappReceiptRoutes  from './routes/whatsappReceiptRoutes';
import printRoutes from './routes/printRoutes';
import inquiryRoutes from './routes/inquiryRoutes';
import modifierRoutes from './routes/modifierRoutes';
import vendorRoutes from './routes/vendorRoutes';
import purchaseOrderRoutes from './routes/purchaseOrderRoutes';
import grnRoutes from './routes/grnRoutes';
import vendorPaymentRoutes from './routes/vendorPaymentRoutes';
import vendorLedgerRoutes from './routes/vendorLedgerRoutes';
import vendorReturnRoutes from './routes/vendorReturnRoutes';
import financeRoutes from './routes/financeRoutes';
import inventoryIntelligenceRoutes from './routes/inventoryIntelligenceRoutes';
import couponRoutes from './routes/couponRoutes';
import giftVoucherRoutes from './routes/giftVoucherRoutes';
import walletRoutes from './routes/walletRoutes';
import purchaseInvoiceRoutes from './routes/purchaseInvoiceRoutes';
import paymentRoutes from './routes/paymentRoutes';
import paymentGatewayConfigRoutes from './routes/paymentGatewayConfigRoutes';
import paymentWebhookRoutes from './routes/paymentWebhookRoutes';
import publicPaymentRoutes from './routes/publicPaymentRoutes';
import aiMenuRoutes from './routes/aiMenuRoutes';
import aiMetricsRoutes from './routes/aiMetricsRoutes';
import aiReportRoutes from './routes/aiReportRoutes';
import aiAlertsRoutes from './routes/aiAlertsRoutes';
import aiForecastRoutes from './routes/aiForecastRoutes';
import aiChatRoutes from './routes/aiChatRoutes';
import aiOcrRoutes from './routes/aiOcrRoutes';
import aiAnalyticsRoutes from './routes/aiAnalyticsRoutes';
import morningBriefRoutes from './routes/morningBriefRoutes';
import shiftRoutes from './routes/shiftRoutes';
import tallyRoutes from './routes/tallyRoutes';
import tallyConnectorRoutes from './routes/tallyConnectorRoutes';
import heldBillRoutes from './routes/heldBillRoutes';
import branchRoutes from './routes/branchRoutes';
import catalogRoutes from './routes/catalogRoutes';
import orgCustomerRoutes from './routes/orgCustomerRoutes';
import categoryConfigRoutes from './routes/categoryConfigRoutes';
import { startScheduler, stopScheduler } from './services/scheduler';
import { startOcrWorker, stopOcrWorker } from './workers/ocrWorker';
import { RazorpayGateway } from './services/payment/providers/RazorpayGateway';
import GatewayFactory from './services/payment/GatewayFactory';
import razorpayOAuthRoutes from './routes/razorpayOAuthRoutes';
import razorpayPartnerWebhookRoutes from './routes/razorpayPartnerWebhookRoutes';
import saasBillingRoutes from './routes/saasBillingRoutes';
import saasBillingWebhookRoutes from './routes/saasBillingWebhookRoutes';
import * as Sentry from '@sentry/node';
import helmet from 'helmet';
import { waiterRoom, waiterIdFromToken } from './utils/waiterRoom';

dotenv.config();

// ── Register payment gateway SDKs ─────────────────────────────────────────────
GatewayFactory.register('razorpay', RazorpayGateway);

// TODO: Set SENTRY_DSN in production environment (e.g., via Render environment variables)
if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV || 'development',
  });
}

// ── Validate required env vars at startup ─────────────────────────────────────
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET === 'hotelbillingpos_secret_key_change_in_production') {
  logger.error('FATAL: JWT_SECRET is not set or is using the default insecure value. Set a strong secret in .env');
  process.exit(1);
}

const SUPER_ADMIN_PASS = process.env.SUPER_ADMIN_PASS;
if (!SUPER_ADMIN_PASS) {
  logger.error('FATAL: SUPER_ADMIN_PASS is not set. Add it to your .env file.');
  process.exit(1);
}

if (!process.env.SUPER_ADMIN_ID) {
  logger.error('FATAL: SUPER_ADMIN_ID is not set. Add it to your .env file.');
  process.exit(1);
}

if (!process.env.MONGODB_URI) {
  logger.error('FATAL: MONGODB_URI is not set. Add it to your .env file.');
  process.exit(1);
}
if (
  process.env.NODE_ENV !== 'production' &&
  process.env.MONGODB_URI.includes('.mongodb.net')
) {
  logger.error(
    'FATAL: MONGODB_URI points to a production Atlas cluster (*.mongodb.net) ' +
    'but NODE_ENV is not "production". Set NODE_ENV=production or switch MONGODB_URI ' +
    'to a local/dev cluster to prevent dev traffic from hitting production data.',
  );
  process.exit(1);
}

// In non-production environments fall back to JWT_SECRET so CI doesn't need a
// separate GitHub secret. Production requires its own distinct value.
const SUPER_ADMIN_JWT_SECRET =
  process.env.SUPER_ADMIN_JWT_SECRET ||
  (process.env.NODE_ENV !== 'production' ? process.env.JWT_SECRET : undefined);
const SA_JWT_KNOWN_BAD = [
  'secret', 'superadmin', 'superadminsecret', 'admin', 'changeme',
  'hotelbillingpos_super_admin_secret', 'sa_secret',
];
if (
  !SUPER_ADMIN_JWT_SECRET ||
  SUPER_ADMIN_JWT_SECRET.length < 32 ||
  SA_JWT_KNOWN_BAD.includes(SUPER_ADMIN_JWT_SECRET.toLowerCase())
) {
  logger.error(
    'FATAL: SUPER_ADMIN_JWT_SECRET is not set, is shorter than 32 characters, or is using a known-insecure value. ' +
    'Generate a strong secret (e.g. openssl rand -hex 32) and set it in your .env file.',
  );
  process.exit(1);
}

if (!process.env.NODE_ENV) {
  logger.warn('NODE_ENV is not set — running in development mode');
}

const PAYMENT_ENC_KEY = process.env.PAYMENT_ENCRYPTION_KEY;
if (PAYMENT_ENC_KEY !== undefined && PAYMENT_ENC_KEY.length !== 64) {
  logger.error('FATAL: PAYMENT_ENCRYPTION_KEY must be exactly 64 hex characters (32 bytes). Generate with: openssl rand -hex 32');
  process.exit(1);
}
if (process.env.NODE_ENV === 'production' && !PAYMENT_ENC_KEY) {
  logger.error('FATAL: PAYMENT_ENCRYPTION_KEY is not set in production. All payment gateway operations will fail at runtime. Generate with: openssl rand -hex 32');
  process.exit(1);
}

if (process.env.NODE_ENV === 'production' && !process.env.ALLOWED_ORIGINS?.trim()) {
  logger.error('FATAL: ALLOWED_ORIGINS must be set in production. Add comma-separated list of allowed origins to your environment.');
  process.exit(1);
}

const app = express();
app.set('trust proxy', 1); // H-01: trust Render/nginx hop so req.ip is the real client IP
app.set('etag', false);    // Disable automatic ETag — React Native fetchAPI doesn't handle 304
const httpServer = createServer(app);
const PORT = process.env.PORT || 5000;

// ── Security headers ──────────────────────────────────────────────────────────
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc:             ["'self'"],
        scriptSrc:              ["'self'"],
        // unsafe-inline: the /bill/:orderId route emits an inline <style> block
        styleSrc:               ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc:                ["'self'", 'https://fonts.gstatic.com'],
        // res.cloudinary.com: product images uploaded via Cloudinary
        imgSrc:                 ["'self'", 'data:', 'blob:', 'https://res.cloudinary.com'],
        // L-8: restrict WebSocket CSP to the configured origin in production.
        // Set SOCKET_ORIGIN=wss://dine-pos.onrender.com in the production environment.
        // Omit it in dev to retain the permissive ws:/wss: fallback.
        connectSrc: process.env.SOCKET_ORIGIN
          ? ["'self'", process.env.SOCKET_ORIGIN]
          : ["'self'", 'wss:', 'ws:'],
        objectSrc:              ["'none'"],
        frameAncestors:         ["'none'"],
        upgradeInsecureRequests: [],
      },
    },
  }),
);

// ── CORS — restrict to known origins ─────────────────────────────────────────
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '').split(',').map(o => o.trim()).filter(Boolean);

// Public QR menu routes: open to any browser origin (customers scan from any device)
app.use('/api/public', cors({ origin: '*' }));

// All other routes: restrict to allowedOrigins (or allow all if not configured)
app.use(cors({
  origin: (origin, cb) => {
    // Allow requests with no origin (mobile apps, Postman, server-to-server)
    if (!origin) return cb(null, true);
    // If ALLOWED_ORIGINS not configured, allow all
    if (allowedOrigins.length === 0) return cb(null, true);
    if (allowedOrigins.includes(origin)) return cb(null, true);
    cb(new Error(`CORS: origin ${origin} not allowed`));
  },
  credentials: true,
}));

// Socket.io setup — same origin allowlist as HTTP CORS
const io = new Server(httpServer, {
  cors: {
    origin: (origin, cb) => {
      // Allow requests with no origin (mobile apps, native clients)
      if (!origin) return cb(null, true);
      // If ALLOWED_ORIGINS not configured, allow all (matches HTTP CORS behaviour)
      if (allowedOrigins.length === 0) return cb(null, true);
      if (allowedOrigins.includes(origin)) return cb(null, true);
      cb(new Error(`Socket.io CORS: origin ${origin} not allowed`));
    },
    methods: ['GET', 'POST'],
    credentials: true,
  },
  maxHttpBufferSize: 1e4, // 10KB max message size
  transports: ['websocket'],
});
setIo(io); // L-2: break circular inquiryRoutes ↔ server dependency

// Log every incoming HTTP→WebSocket upgrade request.
// Fires BEFORE Socket.IO processes the connection — proves whether the upgrade
// reaches Node.js at all. Zero entries here with io() firing on the client
// means the connection is blocked before the Node.js process.
httpServer.on('upgrade', (req) => {
  logger.info('[HTTP_UPGRADE] WebSocket upgrade request received', {
    url:                 req.url,
    upgrade:             req.headers['upgrade']              ?? 'none',
    connection:          req.headers['connection']           ?? 'none',
    secWebSocketVersion: req.headers['sec-websocket-version'] ?? 'none',
    origin:              req.headers['origin']               ?? 'none',
    userAgent:           req.headers['user-agent']           ?? 'none',
  });
});

app.use(compression()); // gzip responses — reduces JSON payload by ~85%
app.use(express.json({
  limit: '1mb',
  verify: (req, _res, buf, encoding) => {
    const url = (req as express.Request).url ?? '';
    // Preserve raw body for all webhook endpoints that need signature verification.
    if (
      url.startsWith('/api/aggregator') ||
      url.startsWith('/api/payment-webhooks/') ||
      url.startsWith('/api/razorpay/partner-webhook') ||
      url.startsWith('/api/messaging-webhooks/') ||
      url.startsWith('/api/saas/webhook')
    ) {
      (req as any).rawBody = buf.toString((encoding as BufferEncoding) || 'utf8');
    }
  },
}));

// Strip "$"-operator keys from body/query/params (NoSQL injection guard).
// Webhook signatures are checked against rawBody above, so they're unaffected.
app.use(sanitizeRequest);

// Attach a UUID to every request for log correlation; echo it back to callers
app.use((req, res, next) => {
  (req as any).requestId = (req.headers['x-request-id'] as string) || randomUUID();
  res.setHeader('X-Request-ID', (req as any).requestId);
  next();
});

morgan.token('reqid', (req: any) => req.requestId || '-');
app.use(morgan(':method :url :status :res[content-length] - :response-time ms reqid=:reqid', {
  stream: { write: (msg) => logger.info(msg.trimEnd()) },
}));

// Serve customer digital menu — redirect to React QR SPA when QR_APP_URL is set,
// otherwise serve the legacy vanilla JS PWA from public/menu/.
if (!process.env.QR_APP_URL) {
  app.use('/menu', express.static(path.join(__dirname, '../public/menu')));
}

// Serve uploaded product images
app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

// ── Rate limiting ─────────────────────────────────────────────────────────────
// All limits are per IP. A restaurant's tablets share one public IP, so
// per-IP limits effectively protect per-hotel without needing the auth middleware
// to run before the limiter.
const _rl = (max: number, windowMs: number) => makeRateLimiter({
  windowMs,
  max,
  skip: () => process.env.NODE_ENV === 'test',
  handler: (_req, res) => res.status(429).json({ message: 'Too many requests. Please slow down.' }),
});

// Same limits, counted in-process — for the busy everyday routes, where a Redis
// round-trip per request (~250 ms from this region) slowed every screen.
const _rlLocal = (max: number, windowMs: number) => makeRateLimiter({
  windowMs,
  max,
  distributed: false,
  skip: () => process.env.NODE_ENV === 'test',
  handler: (_req, res) => res.status(429).json({ message: 'Too many requests. Please slow down.' }),
});

// POST /api/orders — 120/min (2 orders/sec burst, generous for any restaurant)
app.use('/api/orders', _rlLocal(120, 60_000));
// Sync endpoints called by every device on cache refresh — 60/min per IP
app.use('/api/products',    _rlLocal(60, 60_000));
app.use('/api/categories',  _rlLocal(60, 60_000));
app.use('/api/settings',    _rlLocal(60, 60_000));
// Device heartbeat — expected every 5 min per device; 12/min handles 6 devices with headroom
app.use('/api/devices/heartbeat', _rlLocal(12, 60_000));
// Public remote-config — 30/min per IP; prevents crash-loop hammering
app.use('/api/remote-config', _rlLocal(30, 60_000));
// Session + guest writes — 60/min per IP (generous for any table-service flow)
app.use('/api/sessions', _rlLocal(60, 60_000));
// Super admin panel — 60 req/min per IP (tighter than general API; login has its own 10/15-min limiter inside the route)
app.use('/api/superadmin', _rl(60, 60_000));

logger.info(process.env.NODE_ENV === 'test' ? 'Rate limiter skipped (NODE_ENV=test)' : 'Rate limiter enabled');

// Saves on these routes refresh the customer menus open at that hotel
app.use(['/api/products', '/api/categories', '/api/modifiers', '/api/settings', '/api/ai-menu'], menuSync);

// Routes
app.use('/api/auth', authRoutes);
// Rate-limit public hotel-status lookups — unauthenticated endpoints that could
// be used to enumerate registered phone numbers or discover suspension reasons.
app.use('/api/hotels/status',       _rl(10, 60_000));
app.use('/api/hotels/reset-status', _rl(10, 60_000));
app.use('/api/hotels', hotelRoutes);
app.use('/api/verify', verifyRoutes);
app.use('/api/superadmin', superAdminRoutes);
app.use('/api/tickets', ticketRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/products', productRoutes);
app.use('/api/kitchen-stations', kitchenStationRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/uploads', uploadRoutes);
if (process.env.NODE_ENV !== 'production') {
  app.use('/api/seed', seedRoutes);
}
app.use('/api/public/qr',       qrRoutes);       // mount before /api/public so paths are matched first
app.use('/api/public/payments', publicPaymentRoutes); // public Razorpay endpoints for QR ordering
app.use('/api/public',          menuRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/tables', tableRoutes);
app.use('/api/reservations', reservationRoutes);
app.use('/api/search', searchRoutes);
app.use('/api/waitlist', waitlistRoutes);
app.use('/api/public/reservations', publicReservationRoutes);
app.use('/api/expenses', expenseRoutes);
app.use('/api/waste', wasteRoutes);
app.use('/api/aggregator', aggregatorRoutes);
app.use('/api/ingredients', ingredientRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/remote-config', remoteConfigRoutes);
app.use('/api/devices', deviceRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/waiters', waiterRoutes);
app.use('/api/cashiers', cashierRoutes);
app.use('/api/shifts', shiftRoutes);
app.use('/api/held-bills', heldBillRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/sessions', sessionRoutes);
app.use('/api/loyalty',              loyaltyRoutes);
app.use('/api/campaigns',                    campaignRoutes);
app.use('/api/messaging-providers',          messagingProviderRoutes);
app.use('/api/messaging-webhooks',           messagingWebhookRoutes);
app.use('/api/settings/whatsapp-receipts',   whatsappSettingsRoutes);
app.use('/api/whatsapp-receipts',            whatsappReceiptRoutes);
// Tally Direct Sync — admin config + sync history + manual retry
app.use('/api/integrations/tally',           tallyRoutes);
// Tally Bridge Connector polling API — authenticated via hotel-scoped connector token
app.use('/api/integrations/tally/connector', tallyConnectorRoutes);
// Multi-Branch — HQ admin manages branch Hotels under their organization
app.use('/api/branches',                     branchRoutes);
// Multi-Branch Sprint 3 — Shared product catalog + branch pricing configuration
app.use('/api/catalog',                      catalogRoutes);
// Multi-Branch Sprint 4 — Org customer identity + category visibility config
app.use('/api/org-customers',                orgCustomerRoutes);
app.use('/api/category-config',              categoryConfigRoutes);
app.use('/api/print-jobs', printRoutes);
app.use('/api/inquiries', inquiryRoutes);
app.use('/api/modifiers', _rlLocal(60, 60_000));
app.use('/api/modifiers', modifierRoutes);
app.use('/api/vendors',           vendorRoutes);
app.use('/api/purchase-orders',   purchaseOrderRoutes);
app.use('/api/grn',               grnRoutes);
app.use('/api/vendor-payments',   vendorPaymentRoutes);
app.use('/api/vendor-ledger',     vendorLedgerRoutes);
app.use('/api/vendor-returns',    vendorReturnRoutes);
app.use('/api/finance',                    financeRoutes);
app.use('/api/inventory-intelligence',     inventoryIntelligenceRoutes);
app.use('/api/coupons',           couponRoutes);
app.use('/api/gift-vouchers',     giftVoucherRoutes);
app.use('/api/wallet',            walletRoutes);
app.use('/api/purchase-invoices', purchaseInvoiceRoutes);
app.use('/api/payments',                   paymentRoutes);
app.use('/api/payment-gateway-configs',    paymentGatewayConfigRoutes);
app.use('/api/payment-webhooks',           paymentWebhookRoutes);
// Razorpay Technology Partner OAuth — connect / callback / status / disconnect
app.use('/api/razorpay/oauth',             razorpayOAuthRoutes);
// Razorpay partner-level webhook — account.app.authorization_revoked (no auth, signature-verified)
app.use('/api/razorpay/partner-webhook',   razorpayPartnerWebhookRoutes);
// DinePOS SaaS billing webhook — MUST be mounted before /api/saas so the webhook
// path is not intercepted by saasBillingRoutes' requireHotelJwt middleware.
app.use('/api/saas/webhook',               saasBillingWebhookRoutes);
// DinePOS SaaS billing — hotel subscription management (JWT-only, no status gate)
app.use('/api/saas',                       saasBillingRoutes);
// AI Menu Import — rate-limited to 10 req/min (Gemini calls are expensive)
app.use('/api/ai-menu', _rl(10, 60_000));
app.use('/api/ai-menu', aiMenuRoutes);
// AI BI metrics — today's hot cache + daily snapshots + job registry
app.use('/api/ai', aiMetricsRoutes);
// AI BI Phase 2 — daily report (Gemini narrative, cached) + executive dashboard
app.use('/api/ai/report', _rl(20, 60_000)); // Gemini calls are expensive — 20 req/min
app.use('/api/ai', aiReportRoutes);
// AI BI Phase 3 — smart alerts + recommendation engine (Gemini insight cached)
app.use('/api/ai/recommendations', _rl(20, 60_000)); // Gemini insight endpoint
app.use('/api/ai', aiAlertsRoutes);
// AI BI Phase 4 — statistical forecast + inventory prediction (Gemini brief cached)
app.use('/api/ai/forecast', _rl(20, 60_000)); // Gemini narrative endpoint
app.use('/api/ai', aiForecastRoutes);
// AI BI Phase 5 — AI business assistant chat (Gemini, context-grounded)
// 30 req/min: conversational flow needs more headroom than one-shot report endpoints
app.use('/api/ai/chat', _rl(30, 60_000));
app.use('/api/ai', aiChatRoutes);
// AI BI Phase 6 — Supplier invoice OCR + purchase import pipeline
// 10 uploads/min per IP (OCR is expensive + async; upload just queues the job)
app.use('/api/ai/ocr/upload', _rl(10, 60_000));
app.use('/api/ai', aiOcrRoutes);
// AI BI Phase 7 — Fraud & anomaly detection, staff analytics, kitchen analytics
// 20 req/min (compute-heavy aggregations + optional Gemini narrative)
app.use('/api/ai/analytics', _rl(20, 60_000));
app.use('/api/ai', aiAnalyticsRoutes);
// AI BI Phase 8 — Morning Brief (pre-generated, admin only)
app.use('/api/ai/morning-brief', _rl(30, 60_000));
app.use('/api/ai', morningBriefRoutes);

// Liveness probe — returns 200 immediately if the process is alive.
// Load balancers and orchestrators use this; it must never check DB/Redis
// (a slow dependency must not mark the process dead and trigger a restart loop).
app.get('/api/health/live', (_req, res) => {
  res.json({ status: 'OK', uptime: +process.uptime().toFixed(1) });
});

// Readiness probe — returns 200 only when all required dependencies are healthy.
// Traffic should not be routed to a pod/instance that fails this check.
app.get('/api/health/ready', async (_req, res) => {
  const mongoState  = mongoose.connection.readyState;
  const mongoLabel  = ['disconnected', 'connected', 'connecting', 'disconnecting'][mongoState] ?? 'unknown';
  const redisStatus = await redisHealthCheck();
  const ready       = mongoState === 1;
  res.status(ready ? 200 : 503).json({
    status:  ready ? 'OK' : 'DEGRADED',
    mongodb: mongoLabel,
    redis:   redisStatus,
  });
});

// Full health — covers memory, uptime, version, connected Socket.IO clients
app.get('/api/health', async (_req, res) => {
  const mem         = process.memoryUsage();
  const toMB        = (b: number) => +(b / 1024 / 1024).toFixed(1);
  const mongoState  = mongoose.connection.readyState;
  const mongoLabel  = ['disconnected', 'connected', 'connecting', 'disconnecting'][mongoState] ?? 'unknown';
  const redisStatus = await redisHealthCheck();
  const socketClients = io.engine.clientsCount;

  res.status(mongoState === 1 ? 200 : 503).json({
    status:      mongoState === 1 ? 'OK' : 'DEGRADED',
    mongodb:     mongoLabel,
    redis:       redisStatus,
    uptime:      +process.uptime().toFixed(1),
    memory: {
      heapUsedMB:  toMB(mem.heapUsed),
      heapTotalMB: toMB(mem.heapTotal),
      rssMB:       toMB(mem.rss),
    },
    socketClients,
    version:     process.env.npm_package_version || '1.0.0',
    nodeVersion: process.version,
    environment: process.env.NODE_ENV || 'development',
    timestamp:   new Date().toISOString(),
  });
});

const escHtml = (s: unknown): string =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#x27;');

// Public bill view (customer scans QR to see their bill)
app.get('/bill/:orderId', async (_req, res) => {
  try {
    // P0-6: Validate ObjectId format before DB query to prevent 500 on malformed IDs
    if (!mongoose.isValidObjectId(_req.params.orderId)) {
      return res.status(404).send('<h2>Bill not found</h2>');
    }
    const Order = (await import('./models/Order')).default;
    // Select only the fields needed for the public bill — no PII beyond customer name
    const order = await Order.findById(_req.params.orderId)
      .select('orderNumber items subtotal taxTotal grandTotal discountAmount tableNumber customerName createdAt status')
      .lean();
    if (!order) return res.status(404).send('<h2>Bill not found</h2>');
    const cur = '₹';
    const rows = (order.items as any[]).map((i: any) =>
      `<tr><td>${escHtml(i.productName)}</td><td style="text-align:center">${escHtml(i.quantity)}</td><td style="text-align:right">${cur}${Number(i.total).toFixed(0)}</td></tr>`
    ).join('');
    res.send(`<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Bill - ${escHtml(order.orderNumber)}</title>
<style>body{font-family:Arial,sans-serif;max-width:420px;margin:20px auto;padding:0 16px;background:#FFF6EE}
h2{color:#E8380D;text-align:center;margin-bottom:4px}.sub{text-align:center;color:#7A4F3A;font-size:14px;margin-bottom:16px}
table{width:100%;border-collapse:collapse;margin-bottom:12px}th{background:#E8380D;color:white;padding:8px;font-size:14px}
td{padding:8px 6px;border-bottom:1px solid #F0D9C8;font-size:14px}.total{font-size:18px;font-weight:800;color:#E8380D;text-align:right;padding:10px 6px}
.token{background:#E8380D;color:white;border-radius:12px;padding:14px;text-align:center;margin-top:16px}
.token-num{font-size:48px;font-weight:900;line-height:1}.thank{color:#7A4F3A;text-align:center;margin-top:12px;font-size:13px}</style></head>
<body><h2>🍽 Dine POS</h2>
<div class="sub">${escHtml(order.orderNumber)} · ${new Date(order.createdAt).toLocaleString('en-IN')}</div>
<table><thead><tr><th>Item</th><th>Qty</th><th>Amount</th></tr></thead><tbody>${rows}</tbody></table>
<div style="text-align:right;color:#7A4F3A;font-size:14px;padding:4px 6px">Subtotal: ${cur}${order.subtotal.toFixed(0)}</div>
<div style="text-align:right;color:#7A4F3A;font-size:14px;padding:4px 6px">Tax: ${cur}${order.taxTotal.toFixed(0)}</div>
<div class="total">Total: ${cur}${order.grandTotal.toFixed(0)}</div>
${order.tableNumber ? `<div style="text-align:center;color:#7A4F3A;font-size:14px;margin-top:8px">Table: ${escHtml(order.tableNumber)}</div>` : ''}
${(order as any).customerName ? `<div style="text-align:center;color:#7A4F3A;font-size:14px">Name: ${escHtml((order as any).customerName)}</div>` : ''}
<div class="thank">Thank you for dining with us! 🙏</div></body></html>`);
  } catch { res.status(500).send('<h2>Error loading bill</h2>'); }
});

// Privacy policy page
app.get('/privacy-policy', (_req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Privacy Policy – Dine POS</title>
  <style>
    body { font-family: Arial, sans-serif; max-width: 800px; margin: 40px auto; padding: 0 20px; color: #333; line-height: 1.7; }
    h1 { color: #E8380D; }
    h2 { color: #1C0800; margin-top: 30px; }
    p, li { font-size: 16px; }
  </style>
</head>
<body>
  <h1>Privacy Policy for Dine POS</h1>
  <p><strong>Last updated: May 2026</strong></p>
  <h2>Introduction</h2>
  <p>Dine POS ("we", "our", or "us") is a Point of Sale application designed for restaurants and hotels. This privacy policy explains how we handle information.</p>
  <h2>Information We Collect</h2>
  <ul>
    <li><strong>Camera:</strong> Used only for scanning product images. No images are stored on external servers.</li>
    <li><strong>Storage:</strong> Used to save app data locally on your device.</li>
    <li><strong>Internet:</strong> Used to connect to your hotel's backend server for order management.</li>
  </ul>
  <h2>How We Use Information</h2>
  <ul>
    <li>All data (orders, products, settings) is stored on your own private server.</li>
    <li>We do not collect, share, or sell any personal data to third parties.</li>
    <li>No analytics or tracking SDKs are used.</li>
  </ul>
  <h2>Data Storage</h2>
  <p>All data is stored on the hotel's own MongoDB database. We have no access to your business data.</p>
  <h2>Contact Us</h2>
  <p>If you have any questions about this Privacy Policy, contact us at: <strong>ledvtech@gmail.com</strong></p>
  <h2>Changes to This Policy</h2>
  <p>We may update this policy. Changes will be posted on this page.</p>
</body>
</html>`);
});

// /menu redirect → React QR SPA, or SPA catch-all for legacy PWA
if (process.env.QR_APP_URL) {
  const qrAppUrl = process.env.QR_APP_URL;
  app.get(['/menu', '/menu/*'], (req, res) => {
    const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    res.redirect(301, `${qrAppUrl}/${qs}`);
  });
} else {
  app.get('/menu/*', (_req, res) => {
    res.sendFile(path.join(__dirname, '../public/menu/index.html'));
  });
}

// ── Global 404 handler ────────────────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({ success: false, message: 'Route not found' });
});

// ── Global error handler ──────────────────────────────────────────────────────
if (process.env.SENTRY_DSN) {
  Sentry.setupExpressErrorHandler(app);
}
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  // Mongoose ValidationError and CastError are always client faults → 400
  let status = typeof err.status === 'number' ? err.status : (typeof err.statusCode === 'number' ? err.statusCode : 500);
  if (err.name === 'ValidationError' || err.name === 'CastError') status = 400;
  logger.error('Unhandled error', { status, err: err?.message, stack: err?.stack });
  const isClientError = status >= 400 && status < 500;
  res.status(status).json({
    success: false,
    message: isClientError ? (err.message || 'Bad request') : 'Internal server error',
  });
});

// ─── Socket.io authentication middleware ─────────────────────────────────────
// Admin/staff app passes JWT in handshake.auth.token.
// Customer-facing QR menu connects without a token — allowed but unauthenticated.
// H-05: a token that IS provided but is expired or invalid is rejected outright;
//        the client must refresh the access token before reconnecting.
io.use((socket, next) => {
  const token = socket.handshake.auth?.token as string | undefined;

  logger.info('[SOCKET] Auth: middleware entered', {
    socketId:     socket.id,
    ip:           socket.handshake.address,
    tokenPresent: !!token,
    tokenLength:  token?.length ?? 0,
    transport:    socket.conn.transport.name,
  });

  if (!token) {
    logger.info('[SOCKET] Auth: no token — unauthenticated connection allowed', { socketId: socket.id });
    return next();
  }

  // Try Super Admin JWT first
  try {
    const saPayload = jwt.verify(token, process.env.SUPER_ADMIN_JWT_SECRET!) as { role?: string };
    if (saPayload?.role === 'superadmin') {
      socket.data.role = 'superadmin';
      socket.data.authenticated = true;
      logger.info('[SOCKET] Auth: ACCEPTED superadmin', { socketId: socket.id });
      return next();
    }
  } catch { /* not a SA token — try hotel JWT below */ }

  // Hotel JWT
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as { hotelId: string; role?: string; waiterId?: string };
    if (typeof decoded.hotelId !== 'string' || !/^[a-f\d]{24}$/i.test(decoded.hotelId)) {
      throw new Error('token hotelId is not an ObjectId');
    }
    socket.data.hotelId = decoded.hotelId;
    socket.data.authenticated = true;
    socket.data.waiterId = waiterIdFromToken(decoded);
    logger.info('[SOCKET] Auth: ACCEPTED hotel JWT', {
      socketId:       socket.id,
      jwtDecodeOk:    true,
      hotelId:        decoded.hotelId,
      role:           decoded.role || 'admin',
    });
    next();
  } catch (err: any) {
    logger.warn('[SOCKET] Auth: REJECTED — token invalid or expired', {
      socketId:     socket.id,
      ip:           socket.handshake.address,
      tokenPresent: !!token,
      reason:       err?.message,
    });
    return next(new Error('Socket authentication failed: token expired or invalid'));
  }
});

// ─── Socket.io ────────────────────────────────────────────────────────────────
io.on('connection', (socket) => {
  logger.info('[SOCKET] CONNECTED', {
    socketId:      socket.id,
    transport:     socket.conn.transport.name,
    authenticated: !!socket.data.authenticated,
    hotelId:       socket.data.hotelId || 'none',
    role:          socket.data.role || 'none',
    ip:            socket.handshake.address,
  });

  // Auto-join authenticated sockets to their rooms immediately
  if (socket.data.authenticated && socket.data.role === 'superadmin') {
    socket.join('superadmin');
    logger.info('[SOCKET] SA auto-joined superadmin room', { socketId: socket.id });
  } else if (socket.data.authenticated && socket.data.hotelId) {
    socket.join(`hotel_${socket.data.hotelId}`);
    socket.join(`admin_${socket.data.hotelId}`);
    // A waiter's own room: "food ready" for the orders they placed comes only here.
    if (socket.data.waiterId) socket.join(waiterRoom(socket.data.hotelId, socket.data.waiterId));
    const _autoRoomSize = io.sockets.adapter.rooms.get(`hotel_${socket.data.hotelId}`)?.size ?? 0;
    logger.info('[SOCKET] Auto-joined hotel room', {
      socketId:      socket.id,
      room:          `hotel_${socket.data.hotelId}`,
      clientsInRoom: _autoRoomSize,
    });
  }

  registerMenuRoom(socket);

  // join_hotel: admin app calls this on connect (backward-compat + customer fallback)
  socket.on('join_hotel', (hotelId: string) => {
    const _room = `hotel_${hotelId}`;
    const _clientsBefore = io.sockets.adapter.rooms.get(_room)?.size ?? 0;

    logger.info('[SOCKET] JOIN_HOTEL RECEIVED', {
      socketId:       socket.id,
      hotelId,
      authenticated:  !!socket.data.authenticated,
      jwtHotelId:     socket.data.hotelId || 'none',
      ip:             socket.handshake.address,
      room:           _room,
      clientsBefore:  _clientsBefore,
    });

    if (typeof hotelId !== 'string' || !hotelId) {
      logger.warn('[SOCKET] join_hotel IGNORED — hotelId invalid', { socketId: socket.id, hotelId });
      return;
    }

    if (socket.data.authenticated) {
      if (socket.data.hotelId !== hotelId) {
        logger.warn('[SOCKET] join_hotel REJECTED — hotelId mismatch', {
          socketId: socket.id,
          claimed:  hotelId,
          jwt:      socket.data.hotelId,
        });
        return;
      }
      socket.join(`hotel_${hotelId}`);
      socket.join(`admin_${hotelId}`);
    } else {
      // P0-3: Validate hotelId is a real ObjectId before allowing anonymous room join
      if (!mongoose.isValidObjectId(hotelId)) {
        logger.warn('[SOCKET] join_hotel REJECTED — invalid hotelId format (unauthenticated)', { socketId: socket.id });
        socket.emit('error', 'Invalid hotel ID');
        return;
      }
      // Unauthenticated: customer QR flow — join public hotel room only, never admin room
      socket.data.hotelId = hotelId;
      socket.join(`hotel_${hotelId}`);
    }

    const _clientsAfter  = io.sockets.adapter.rooms.get(_room)?.size ?? 0;
    const _socketIds     = Array.from(io.sockets.adapter.rooms.get(_room) ?? []);
    logger.info('[SOCKET] JOINED ROOM', {
      socketId:      socket.id,
      room:          _room,
      authenticated: !!socket.data.authenticated,
      clientsBefore: _clientsBefore,
      clientsAfter:  _clientsAfter,
      socketIds:     _socketIds,
    });
  });

  // join: customer table room (e.g. socket.emit('join', '5'))
  // H-04: hotel_, admin_, and superadmin rooms are managed server-side only.
  // H-05: table rooms are scoped per-hotel to prevent cross-tenant chat leaks.
  //       Client sends the bare tableNumber; the server prefixes it with the
  //       hotel identity so table "5" at Hotel A and Hotel B are separate rooms.
  socket.on('join', (tableNumber: string) => {
    if (typeof tableNumber !== 'string' || !tableNumber) return;
    // Block attempts to join any managed room by name
    if (
      tableNumber.startsWith('admin_') ||
      tableNumber.startsWith('hotel_') ||
      tableNumber === 'superadmin'
    ) return; // H-04 / H-05
    // Scope the table room to the hotel so tenants cannot see each other's chat
    const hotelId = socket.data.hotelId;
    const scopedRoom = hotelId
      ? `hotel_${hotelId}_table_${tableNumber}`
      : `public_table_${tableNumber}`;
    socket.join(scopedRoom);
  });

  // Per-connection message counter — prevents a single socket from flooding the DB
  let _msgCount = 0;
  let _msgWindowEnd = 0;
  const MSG_LIMIT = 20;
  const MSG_WINDOW_MS = 60_000;

  // Customer sends message from the table-side PWA
  socket.on('customer_message', async (data: { hotelId: string; tableNumber: string; message: string }) => {
    const nowMs = Date.now();
    if (nowMs > _msgWindowEnd) { _msgCount = 0; _msgWindowEnd = nowMs + MSG_WINDOW_MS; }
    if (++_msgCount > MSG_LIMIT) return;
    try {
      if (!data?.hotelId || !data?.tableNumber || !data?.message) return;
      // C-01: prevent authenticated sockets from injecting into a foreign hotel
      if (socket.data.hotelId && socket.data.hotelId !== data.hotelId) return;
      const resolvedHotelId = socket.data.hotelId ?? data.hotelId;
      const msg = await ChatMessage.create({
        hotelId: resolvedHotelId,
        tableNumber: data.tableNumber,
        sender: 'customer',
        message: String(data.message).substring(0, 500),
      });
      // H-05: emit to the hotel-scoped table room to prevent cross-tenant leaks
      const tableRoom = `hotel_${resolvedHotelId}_table_${data.tableNumber}`;
      io.to(tableRoom).to(`admin_${resolvedHotelId}`).emit('new_message', msg);
    } catch (err) {
      logger.error('Socket customer_message error', { err: String(err) });
    }
  });

  // Admin replies to a table
  socket.on('admin_message', async (data: { hotelId: string; tableNumber: string; message: string }) => {
    try {
      if (!socket.data.authenticated) return; // only authenticated admin sockets may send admin messages
      if (!data?.hotelId || !data?.tableNumber || !data?.message) return;
      // Prevent cross-hotel spoofing: authenticated socket must match claimed hotelId
      if (socket.data.hotelId !== data.hotelId) return;
      const msg = await ChatMessage.create({
        hotelId: data.hotelId,
        tableNumber: data.tableNumber,
        sender: 'admin',
        message: String(data.message).substring(0, 500),
        read: true,
      });
      const adminTableRoom = `hotel_${data.hotelId}_table_${data.tableNumber}`;
      io.to(adminTableRoom).to(`admin_${data.hotelId}`).emit('new_message', msg);
    } catch (err) {
      logger.error('Socket admin_message error', { err: String(err) });
    }
  });

  // register_printer: printer device registers itself after login.
  // Upserts the PrinterDevice record so dispatches go only to this socket.
  // Registration counts as the first heartbeat — lastHeartbeat is set here.
  socket.on('register_printer', async (data: { deviceId?: string; printerRole?: string; printerName?: string }) => {
    try {
      const hotelId = socket.data.hotelId;
      if (!hotelId || !socket.data.authenticated) return;
      if (!data?.deviceId || !['kitchen', 'cashier'].includes(data.printerRole || '')) return;

      const now = new Date();
      await PrinterDevice.findOneAndUpdate(
        { hotelId: new mongoose.Types.ObjectId(hotelId), printerRole: data.printerRole },
        {
          $set: {
            deviceId:      String(data.deviceId).slice(0, 100),
            printerName:   data.printerName ? String(data.printerName).slice(0, 100) : null,
            socketId:      socket.id,
            connectedAt:   now,
            lastSeen:      now,
            lastHeartbeat: now,
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
      logger.info('Printer registered', {
        hotelId,
        printerRole:  data.printerRole,
        printerName:  data.printerName,
        socketId:     socket.id,
        deviceId:     data.deviceId,
      });

      // F-06: flush any pending print jobs that were created while this printer
      // was offline. Only jobs from the last 24 hours; oldest first so KOTs print
      // in the order they were originally queued.
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const pendingJobs = await PrintJob.find(
        flushablePrintJobsFilter(hotelId, data.printerRole as 'kitchen' | 'cashier', since),
      ).sort({ createdAt: 1 }).lean();

      if (pendingJobs.length > 0) {
        let flushed = 0;
        for (const job of pendingJobs) {
          // Atomic per-job claim: prevents duplicate dispatch when two concurrent
          // register_printer events race to flush the same pending jobs.
          const claimed = await PrintJob.findOneAndUpdate(
            { _id: job._id, status: { $in: ['pending', 'failed'] }, attemptCount: { $lt: 3 } },
            { $set: { status: 'sent', sentAt: new Date() }, $inc: { attemptCount: 1 } },
            { new: false },
          );
          if (!claimed) continue; // already claimed by a concurrent registration
          logger.info('[PRINT_JOB_DISPATCH]', {
            source:        'register_printer_flush',
            socketId:      socket.id,
            hotelId,
            jobId:         String(job._id),
            jobType:       job.jobType,
            printerTarget: job.printerTarget,
            printerMode:   job.printerMode,
          });
          socket.emit('print_job', {
            jobId:          String(job._id),
            jobType:        job.jobType,
            printerTarget:  job.printerTarget,
            printerAddress: job.printerAddress,
            printerMode:    job.printerMode,
            payload:        job.payload,
          });
          flushed++;
        }
        if (flushed > 0) {
          logger.info('Flushed pending print jobs on printer reconnect', {
            hotelId,
            printerRole: data.printerRole,
            count:       flushed,
          });
        }
      }
    } catch (err) {
      logger.error('register_printer error', { err: String(err) });
    }
  });

  // printer_heartbeat: mobile sends every 30 s to confirm the device is alive.
  // Dispatch checks lastHeartbeat age; jobs stay pending if > 60 s stale.
  socket.on('printer_heartbeat', async () => {
    try {
      const now = new Date();
      await PrinterDevice.findOneAndUpdate(
        { socketId: socket.id },
        { $set: { lastHeartbeat: now, lastSeen: now } },
      );
    } catch { /* non-critical */ }
  });

  socket.on('disconnect', async (reason) => {
    logger.info('[SOCKET] Disconnected', { socketId: socket.id, reason });
    // Clear printer registration so pending-dispatch knows the device is offline
    try {
      await PrinterDevice.findOneAndUpdate(
        { socketId: socket.id },
        { $set: { socketId: null } },
      );
    } catch { /* non-critical */ }
  });

  socket.on('error', (err) => {
    logger.error('Socket error', { err: String(err) });
  });
});

// Export io for use in routes if needed
export { io };

// ── Process-level crash guards ────────────────────────────────────────────────
process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled Promise Rejection', { reason: String(reason) });
});

process.on('uncaughtException', (err) => {
  logger.error('Uncaught Exception', { err: String(err) });
  setTimeout(() => process.exit(1), 1000);
});

// ── Graceful shutdown (Render/Docker SIGTERM) ─────────────────────────────────
const shutdown = () => {
  logger.info('Graceful shutdown initiated');

  // Stop accepting new connections; in-flight requests drain normally
  httpServer.close(async () => {
    try {
      // 1. Close Socket.IO (gracefully disconnects all clients)
      await new Promise<void>(resolve => io.close(() => resolve()));
      // 2. Stop background schedulers (before Redis closes)
      stopScheduler();
      stopOcrWorker();
      // 3. Close Redis
      await closeRedis();
      await closePinLimiterRedis();
      // 3. Close MongoDB
      await mongoose.connection.close();
      logger.info('Shutdown complete');
    } catch (e) {
      logger.error('Error during shutdown', { err: String(e) });
    }
    process.exit(0);
  });

  // Force exit after 30s if graceful close hangs
  setTimeout(() => {
    logger.error('Force shutdown after 30s timeout');
    process.exit(1);
  }, 30000);
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

// Connect to MongoDB + Redis, then start server
(async () => {
  try {
    await connectDB();

    await connectRedis();
    connectPinLimiterRedis();

    // Attach Redis adapter to Socket.IO if Redis is available.
    // duplicate() inherits lazyConnect:true from the parent, so we must
    // explicitly connect the sub-client before the adapter can subscribe.
    const redisClient = getRedisClient();
    if (redisClient) {
      const pubClient = redisClient;
      const subClient = pubClient.duplicate();
      await subClient.connect(); // required: duplicate() starts disconnected
      io.adapter(createAdapter(pubClient, subClient));
      registerSubClient(subClient); // hand off to redis.ts for graceful shutdown
      logger.info('Socket.IO using Redis adapter (pub/sub both connected)');
    } else {
      logger.info('Socket.IO using in-memory adapter (set REDIS_URL to enable clustering)');
    }

    // Start background jobs (requires Redis to be available first)
    startScheduler();
    startOcrWorker();

    httpServer.listen(Number(PORT), '0.0.0.0', () => {
      logger.info(`Server running on http://localhost:${PORT}`);
      logger.info(`API Base: http://localhost:${PORT}/api`);
      logger.info(`Customer Menu: http://localhost:${PORT}/menu`);
      logger.info('Chat: Socket.io ready');
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const _sioVer: string = (require('socket.io/package.json') as { version: string }).version;
      logger.info('====================================');
      logger.info('[SOCKET-DIAG] BUILD ACTIVE', {
        buildTimestamp:  new Date().toISOString(),
        commitSha:       process.env.RENDER_GIT_COMMIT || 'local-dev',
        socketIOVersion: _sioVer,
        transports:      ['websocket'],
      });
      logger.info('====================================');
    });
  } catch (err) {
    logger.error('Failed to start server', { err: String(err) });
    process.exit(1);
  }
})();

export default app;
