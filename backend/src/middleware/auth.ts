import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import Hotel, { IFeatureFlags } from '../models/Hotel';
import RefreshToken from '../models/RefreshToken';
import RemoteConfig from '../models/RemoteConfig';
import { getRedisClient } from '../config/redis';
import { logger } from '../utils/logger';
import { openWhilePending, PENDING_SETUP_MESSAGE } from '../utils/setupWhilePending';

export interface AuthRequest extends Request {
  hotelId?: string;
  hotelName?: string;
  role?: string;
  waiterId?: string;
  waiterName?: string;
  cashierId?: string;
  cashierName?: string;
  /** Set only on tokens minted by POST /api/branches/switch for an HQ admin acting in a branch. */
  actingOrgId?: string;
}

const JWT_SECRET = process.env.JWT_SECRET!;

// A token's hotelId must be a plain 24-hex string. Anything else (e.g. an object
// smuggled in via operator injection at login) would turn {hotelId: req.hotelId}
// filters into cross-tenant queries.
export const isHotelIdString = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v);

// ── Per-hotel status cache ────────────────────────────────────────────────────
// Short TTL (45 s) so suspensions / plan changes take effect quickly.
// Primary store: Redis (shared across instances). Falls back to in-process Map
// when REDIS_URL is not configured (single-instance or dev environments).
interface StatusEntry {
  status: string;
  expiresAt: number;
  hotelName: string;
  expiredOn: string | null;
  subscriptionType: string;
  features?: Partial<IFeatureFlags>;
}

const _localCache = new Map<string, StatusEntry>();

// In-process L1 in front of Redis. Every authenticated request resolves hotel
// status, and Redis is a ~250 ms round-trip from the API region, so reading it
// per request added that to every call. Other instances see invalidations
// within LOCAL_TTL_MS; the instance that invalidates sees them immediately.
const LOCAL_TTL_MS = 15_000;
const _l1 = new Map<string, { entry: StatusEntry; until: number }>();

function l1Get(hotelId: string): StatusEntry | null {
  const hit = _l1.get(hotelId);
  if (!hit) return null;
  if (hit.until <= Date.now()) { _l1.delete(hotelId); return null; }
  return hit.entry;
}

function l1Set(hotelId: string, entry: StatusEntry): void {
  const now = Date.now();
  if (_l1.size > 5_000) {
    for (const [k, v] of _l1) { if (v.until <= now) _l1.delete(k); }
  }
  _l1.set(hotelId, { entry, until: Math.min(entry.expiresAt, now + LOCAL_TTL_MS) });
}
const STATUS_TTL_MS = 45_000;
const STATUS_TTL_S  = 45;
const CACHE_PREFIX  = 'hotel:status:';

export async function getCachedStatus(hotelId: string): Promise<StatusEntry | null> {
  const local = l1Get(hotelId);
  if (local) return local;

  const redis = getRedisClient();
  if (redis) {
    try {
      const raw = await redis.get(CACHE_PREFIX + hotelId);
      if (raw) {
        const entry = JSON.parse(raw) as StatusEntry;
        l1Set(hotelId, entry);
        return entry;
      }
      return null;
    } catch { /* Redis error — fall through to in-memory */ }
  }
  const now = Date.now();
  const cached = _localCache.get(hotelId);
  return cached && cached.expiresAt > now ? cached : null;
}

async function setCachedStatus(hotelId: string, entry: StatusEntry): Promise<void> {
  l1Set(hotelId, entry);
  const redis = getRedisClient();
  if (redis) {
    try {
      await redis.set(CACHE_PREFIX + hotelId, JSON.stringify(entry), 'EX', STATUS_TTL_S);
      return;
    } catch { /* Redis error — fall through to in-memory */ }
  }
  // Prune stale entries to prevent unbounded Map growth
  const now2 = Date.now();
  for (const [k, v] of _localCache) { if (v.expiresAt <= now2) _localCache.delete(k); }
  _localCache.set(hotelId, entry);
}

export async function resolveHotelStatus(hotelId: string): Promise<StatusEntry> {
  const cached = await getCachedStatus(hotelId);
  if (cached) return cached;

  const now = Date.now();
  const hotel = await Hotel.findById(hotelId)
    .select('status trialEndDate subscriptionType subscriptionEndDate hotelName features')
    .lean();

  if (!hotel) {
    const entry: StatusEntry = { status: 'not_found', expiresAt: now + STATUS_TTL_MS, hotelName: '', expiredOn: null, subscriptionType: 'trial' };
    await setCachedStatus(hotelId, entry);
    return entry;
  }

  const h = hotel as any;
  let status: string = h.status;
  let expiredOn: string | null = null;

  // Auto-expire: trial past its end date
  if (status === 'trial') {
    const end = h.subscriptionEndDate || h.trialEndDate;
    if (end && new Date(end) < new Date()) {
      status = 'expired';
      expiredOn = new Date(end).toISOString();
      Hotel.findByIdAndUpdate(hotelId, { status: 'expired' }).catch(err =>
        logger.error('auth: failed to persist expired status', { hotelId, err: String(err) }),
      );
    }
  }

  // Auto-expire: active subscription past its end date
  if (status === 'active') {
    const end = h.subscriptionEndDate || h.planExpiryDate;
    if (end && new Date(end) < new Date()) {
      status = 'expired';
      expiredOn = new Date(end).toISOString();
      Hotel.findByIdAndUpdate(hotelId, { status: 'expired' }).catch(err =>
        logger.error('auth: failed to persist expired status', { hotelId, err: String(err) }),
      );
    }
  }

  // Record expiredOn for trial/active without auto-expire (already expired status)
  if (status === 'expired' && !expiredOn) {
    const end = h.subscriptionEndDate || h.trialEndDate || h.planExpiryDate;
    expiredOn = end ? new Date(end).toISOString() : null;
  }

  const entry: StatusEntry = {
    status,
    expiresAt: now + STATUS_TTL_MS,
    hotelName: h.hotelName || '',
    expiredOn,
    subscriptionType: h.subscriptionType || 'trial',
    features: h.features || {},
  };

  await setCachedStatus(hotelId, entry);
  return entry;
}

// Call this after any super-admin action that changes hotel status so the
// new status takes effect immediately rather than waiting for TTL expiry.
export const invalidateStatusCache = async (hotelId: string): Promise<void> => {
  _localCache.delete(hotelId);
  _l1.delete(hotelId);
  const redis = getRedisClient();
  if (redis) {
    try { await redis.del(CACHE_PREFIX + hotelId); } catch { /* ignore */ }
  }
};

// ── Global maintenance-mode cache ─────────────────────────────────────────────
// Mirrors per-hotel status cache but keyed globally (no hotelId).
// Fail-open: if DB is unreachable we never block valid hotel access.
const MAINT_REDIS_KEY = 'global:maintenance';
let _maintLocalCache: { active: boolean; message: string; expiresAt: number } | null = null;

async function resolveMaintenanceMode(): Promise<{ active: boolean; message: string }> {
  if (_maintLocalCache && Date.now() < _maintLocalCache.expiresAt) {
    return { active: _maintLocalCache.active, message: _maintLocalCache.message };
  }
  const redis = getRedisClient();
  if (redis) {
    try {
      const raw = await redis.get(MAINT_REDIS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { active: boolean; message: string };
        _maintLocalCache = { ...parsed, expiresAt: Date.now() + STATUS_TTL_MS };
        return parsed;
      }
    } catch { /* fall through to DB */ }
  }
  try {
    const rc = await RemoteConfig.findOne().select('maintenanceMode maintenanceMessage').lean();
    const result = {
      active:  (rc as any)?.maintenanceMode  ?? false,
      message: (rc as any)?.maintenanceMessage ?? '',
    };
    _maintLocalCache = { ...result, expiresAt: Date.now() + STATUS_TTL_MS };
    if (redis) {
      redis.setex(MAINT_REDIS_KEY, STATUS_TTL_S, JSON.stringify(result)).catch(() => {});
    }
    return result;
  } catch {
    return { active: false, message: '' };
  }
}

export function invalidateMaintenanceCache(): void {
  _maintLocalCache = null;
  const redis = getRedisClient();
  if (redis) redis.del(MAINT_REDIS_KEY).catch(() => {});
}

// ── Auth middleware ───────────────────────────────────────────────────────────
export const authMiddleware = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ message: 'Authentication required. Please login.' });
    return;
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as {
      hotelId: string; hotelName?: string; role?: string;
      waiterId?: string; waiterName?: string;
      cashierId?: string; cashierName?: string;
      actingOrgId?: string;
    };
    // Every handler scopes queries by req.hotelId. A token carrying anything
    // other than a 24-hex id (e.g. an operator object) must never get this far.
    if (typeof decoded.hotelId !== 'string' || !/^[a-f\d]{24}$/i.test(decoded.hotelId)) {
      res.status(401).json({ message: 'Invalid token' });
      return;
    }
    req.hotelId     = decoded.hotelId;
    req.hotelName   = decoded.hotelName;
    req.role        = decoded.role;
    req.waiterId    = decoded.waiterId;
    req.waiterName  = decoded.waiterName;
    req.cashierId   = decoded.cashierId;
    req.cashierName = decoded.cashierName;
    req.actingOrgId = isHotelIdString(decoded.actingOrgId) ? decoded.actingOrgId : undefined;

    // Check current hotel status — a live JWT is not enough
    let entry: StatusEntry;
    try {
      entry = await resolveHotelStatus(decoded.hotelId);
    } catch {
      res.status(503).json({ message: 'Service temporarily unavailable. Please try again.' });
      return;
    }

    const { status, hotelName, expiredOn, subscriptionType } = entry;

    switch (status) {
      case 'not_found':
        res.status(401).json({ message: 'Hotel account not found. Please contact support.' });
        return;

      case 'pending':
        // The owner may set up the hotel before approval — the setup pages only, and only with
        // the hotel admin's own login (see utils/setupWhilePending.ts).
        if (decoded.role === 'admin' && openWhilePending(req.method, req.originalUrl || '')) break;
        logger.warn('[AUTH] 403 HOTEL_PENDING_APPROVAL', { hotelId: decoded.hotelId, path: (req as any).path });
        res.status(403).json({
          code: 'HOTEL_PENDING_APPROVAL',
          message: decoded.role === 'admin' ? PENDING_SETUP_MESSAGE : 'Your registration is under review. Please wait for approval.',
        });
        return;

      case 'rejected':
        logger.warn('[AUTH] 403 HOTEL_REJECTED', { hotelId: decoded.hotelId, path: (req as any).path });
        res.status(403).json({
          code: 'HOTEL_REJECTED',
          message: 'Your registration was rejected. Please contact support or resubmit.',
        });
        return;

      case 'suspended':
        logger.warn('[AUTH] 403 HOTEL_SUSPENDED', { hotelId: decoded.hotelId, path: (req as any).path, hotelName });
        res.status(403).json({
          code: 'HOTEL_SUSPENDED',
          message: 'Your account has been suspended. Please contact support.',
          hotelName,
        });
        return;

      case 'expired': {
        const isTrial = subscriptionType === 'trial' || !subscriptionType;
        logger.warn('[AUTH] 403 ' + (isTrial ? 'TRIAL_EXPIRED' : 'PLAN_EXPIRED'), { hotelId: decoded.hotelId, path: (req as any).path, expiredOn, subscriptionType });
        res.status(403).json({
          code: isTrial ? 'TRIAL_EXPIRED' : 'PLAN_EXPIRED',
          message: isTrial
            ? 'Your free trial has ended. Please subscribe to continue.'
            : 'Your subscription has expired. Please renew to continue.',
          hotelName,
          expiredOn,
          subscriptionType,
        });
        return;
      }
    }

    // trial and active — check maintenance mode before allowing
    try {
      const maint = await resolveMaintenanceMode();
      if (maint.active) {
        res.status(503).json({
          code: 'MAINTENANCE_MODE',
          message: maint.message || 'The system is currently under maintenance. Please try again later.',
        });
        return;
      }
    } catch { /* fail open — never block valid hotel access on maintenance cache error */ }

    next();
  } catch {
    res.status(401).json({ message: 'Invalid or expired session. Please login again.' });
  }
};

// ── JWT-only middleware (no status gate) ─────────────────────────────────────
// Use ONLY for SaaS billing endpoints that expired/trial hotels must reach.
// Does NOT check hotel.status — the route handler is responsible for any
// additional access control beyond identity. The one exception: a hotel still waiting for
// approval (its owner may be signed in to set up, see utils/setupWhilePending.ts) cannot use
// billing until it is approved.
export const requireHotelJwt = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({ message: 'Authentication required.' });
    return;
  }
  const token = authHeader.split(' ')[1];
  let decoded: { hotelId: string; hotelName?: string; role?: string };
  try {
    decoded = jwt.verify(token, JWT_SECRET) as typeof decoded;
  } catch {
    res.status(401).json({ message: 'Invalid or expired session. Please login again.' });
    return;
  }
  if (!isHotelIdString(decoded.hotelId)) {
    res.status(401).json({ message: 'Invalid or expired session. Please login again.' });
    return;
  }
  req.hotelId   = decoded.hotelId;
  req.hotelName = decoded.hotelName;
  req.role      = decoded.role;
  let pending = false;
  try {
    pending = (await resolveHotelStatus(decoded.hotelId)).status === 'pending';
  } catch { /* status lookup failed: billing keeps working as before */ }
  if (pending) {
    res.status(403).json({ code: 'HOTEL_PENDING_APPROVAL', message: PENDING_SETUP_MESSAGE });
    return;
  }
  next();
};

// ── Role guard middleware ─────────────────────────────────────────────────────
export const requireAdmin = (req: AuthRequest, res: Response, next: NextFunction): void => {
  if (req.role !== 'admin') {
    res.status(403).json({ message: 'Access denied. Admin only.' });
    return;
  }
  next();
};

export const requireKitchenOrAdmin = (req: AuthRequest, res: Response, next: NextFunction): void => {
  if (req.role !== 'kitchen' && req.role !== 'admin') {
    res.status(403).json({ message: 'Access denied.' });
    return;
  }
  next();
};

export const requireWaiterOrAdmin = (req: AuthRequest, res: Response, next: NextFunction): void => {
  if (req.role !== 'waiter' && req.role !== 'admin') {
    res.status(403).json({ message: 'Access denied.' });
    return;
  }
  next();
};

export const requireCashierOrAdmin = (req: AuthRequest, res: Response, next: NextFunction): void => {
  if (req.role !== 'cashier' && req.role !== 'admin') {
    res.status(403).json({ message: 'Access denied.' });
    return;
  }
  next();
};

// Waiter, cashier, or admin can create/manage orders — kitchen is read-only for orders
export const requireWaiterOrCashierOrAdmin = (req: AuthRequest, res: Response, next: NextFunction): void => {
  if (req.role !== 'waiter' && req.role !== 'cashier' && req.role !== 'admin') {
    res.status(403).json({ message: 'Access denied.' });
    return;
  }
  next();
};

export const generateToken = (hotelId: string, hotelName: string, actingOrgId?: string): string => {
  // H-03: 15-minute access token; clients must use the refresh token to obtain new tokens silently.
  // actingOrgId marks an HQ admin acting inside one of its branches (see utils/orgAuth.ts).
  return jwt.sign(
    { hotelId, hotelName, role: 'admin', ...(actingOrgId ? { actingOrgId } : {}) },
    JWT_SECRET, { expiresIn: '15m' },
  );
};

export const generateKitchenToken = (hotelId: string): string => {
  return jwt.sign({ hotelId, role: 'kitchen' }, JWT_SECRET, { expiresIn: '12h' });
};

export const generateWaiterToken = (hotelId: string, waiterId: string, waiterName: string): string => {
  return jwt.sign({ hotelId, role: 'waiter', waiterId, waiterName }, JWT_SECRET, { expiresIn: '12h' });
};

export const generateCashierToken = (hotelId: string, cashierId: string, cashierName: string): string => {
  return jwt.sign({ hotelId, role: 'cashier', cashierId, cashierName }, JWT_SECRET, { expiresIn: '12h' });
};

// Returns the SHA-256 hex digest of a refresh token.
// Only the digest is stored; the raw token is returned to the client once.
export const hashRefreshToken = (token: string): string =>
  crypto.createHash('sha256').update(token).digest('hex');

// familyId groups all tokens from one login session for H-9 family invalidation.
// Pass an existing familyId during rotation; omit (or pass undefined) on new login.
export const generateRefreshToken = async (hotelId: string, familyId?: string, actingOrgId?: string | null): Promise<{ token: string; familyId: string }> => {
  const token = crypto.randomUUID();
  const family = familyId ?? crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  await RefreshToken.create({ token: hashRefreshToken(token), hotelId, familyId: family, expiresAt, actingOrgId: actingOrgId || null });
  return { token, familyId: family };
};
