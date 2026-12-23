import { Router, Request, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import { makeRateLimiter } from '../utils/rateLimiter';
import { createPinAttemptStore, failClosedPinGuard } from '../utils/pinAttemptStore';
import { ipKeyGenerator } from 'express-rate-limit';
import Hotel from '../models/Hotel';
import RefreshToken from '../models/RefreshToken';
import Settings from '../models/Settings';
import { generateToken, generateRefreshToken, generateKitchenToken, generateWaiterToken, generateCashierToken, hashRefreshToken, authMiddleware, type AuthRequest } from '../middleware/auth';
import mongoose from 'mongoose';
import { filePasswordResetTicket } from '../utils/passwordResetTicket';
import Waiter from '../models/Waiter';
import Cashier from '../models/Cashier';
import { logAuditRaw } from '../utils/audit';
import { sendError } from '../utils/sendError';
import { findHotelForLogin } from '../utils/ownerLogin';
import { prepareHotelForSetup } from '../services/bootstrapHotel';

// Token refresh — 20 requests / 15 min per IP (prevents refresh-token brute-force)
const refreshLimiter = makeRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  skip: () => process.env.NODE_ENV === 'test',
  message: { message: 'Too many token refresh requests. Please try again after 15 minutes.' },
});

// M-15: Logout without a rate limit is a free revocation oracle.
// An attacker can enumerate valid refresh-token hashes by sending
// crafted tokens and observing different timing side-channels.
// 30 requests / 15 min per IP is generous for legitimate use.
const logoutLimiter = makeRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  skip: () => process.env.NODE_ENV === 'test',
  message: { message: 'Too many logout requests. Please try again later.' },
});

// Admin login — strict: 10 attempts / 15 min per IP (protects full account access)
const loginLimiter = makeRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skip: () => process.env.NODE_ENV === 'test',
  message: { message: 'Too many login attempts. Please try again after 15 minutes.' },
});

// Staff PIN login: only wrong-credential (401) responses count.
// Keys use the same normalized values as the login lookup, so input variants
// cannot get a fresh counter. Kitchen ignores employeeCode entirely.
const countOnlyWrongCredentials = {
  skipSuccessfulRequests: true,
  requestWasSuccessful: (_req: Request, res: Response) => res.statusCode !== 401,
};

const staffPinLimiter = makeRateLimiter({
  store: createPinAttemptStore('rl:staff-pin:'),
  windowMs: 15 * 60 * 1000,
  max: 5,
  ...countOnlyWrongCredentials,
  skip: () => process.env.NODE_ENV === 'test',
  keyGenerator: (req) => {
    const { hotelId, employeeCode } = req.body || {};
    if (!hotelId) return `pin-ip:${ipKeyGenerator(req.ip || 'unknown')}`;
    const hotel = String(hotelId).toLowerCase();
    const route = String(req.route?.path || '');
    if (route === '/kitchen') return `pin:${hotel}:kitchen`;
    return `pin:${hotel}:${route}:${String(employeeCode ?? '').trim().toUpperCase()}`;
  },
  validate: { keyGeneratorIpFallback: false },
  message: { message: 'Too many incorrect attempts. Please try again after 15 minutes.' },
});

// Limits one source guessing across many employee codes or hotels.
const staffPinIpLimiter = makeRateLimiter({
  store: createPinAttemptStore('rl:staff-pin-ip:'),
  windowMs: 15 * 60 * 1000,
  max: 30,
  ...countOnlyWrongCredentials,
  skip: () => process.env.NODE_ENV === 'test',
  keyGenerator: (req) => `pin-source:${ipKeyGenerator(req.ip || 'unknown')}`,
  message: { message: 'Too many incorrect attempts. Please try again after 15 minutes.' },
});

// Non-canonical hotelId values must not reach the limiter or database casting.
const requireValidHotelId = (req: Request, res: Response, next: NextFunction) => {
  const { hotelId } = req.body || {};
  if (hotelId && (typeof hotelId !== 'string' || !/^[a-f\d]{24}$/i.test(hotelId))) {
    return res.status(400).json({ message: 'Invalid Hotel ID or credentials' });
  }
  return next();
};
const staffLoginGuards = [
  requireValidHotelId,
  failClosedPinGuard(staffPinIpLimiter),
  failClosedPinGuard(staffPinLimiter),
];

// Unknown codes cost the same bcrypt work as real ones (staff PINs use cost 12).
const DUMMY_PIN_HASH = bcrypt.hash('unused-staff-pin-placeholder', 12);

const router = Router();

// Staff PIN logins take hotelId / employeeCode / pin straight from the body.
// Anything but plain strings (e.g. {"$ne": …}) must be rejected before it
// reaches a query or gets signed into a JWT.
const OBJECT_ID_RE = /^[a-f\d]{24}$/i;
function badStaffLogin(hotelId: unknown, ...strings: unknown[]): boolean {
  if (typeof hotelId !== 'string' || !OBJECT_ID_RE.test(hotelId)) return true;
  return strings.some(s => typeof s !== 'string' && typeof s !== 'number');
}

// Shared hotel status guard — mirrors the checks in the admin login route so all
// login endpoints return consistent 403 responses for non-operable accounts.
// Returns a Response if the hotel is blocked, null if the caller should proceed.
async function checkHotelStatus(
  res: Response,
  hotelId: string,
): Promise<{ blocked: boolean }> {
  const hotel = await Hotel.findById(hotelId)
    .select('status subscriptionType trialEndDate')
    .lean<{ status: string; subscriptionType?: string; trialEndDate?: Date | null; _id: unknown }>();

  if (!hotel) {
    res.status(401).json({ message: 'Invalid Hotel ID or credentials' });
    return { blocked: true };
  }
  if (hotel.status === 'pending') {
    res.status(403).json({ message: 'Your registration is still pending approval.' });
    return { blocked: true };
  }
  if (hotel.status === 'suspended') {
    res.status(403).json({ message: 'Your account has been suspended. Contact support.' });
    return { blocked: true };
  }
  if (hotel.status === 'rejected') {
    res.status(403).json({ message: 'Your registration was rejected. Please resubmit.' });
    return { blocked: true };
  }
  if (hotel.status === 'trial' && hotel.trialEndDate && hotel.trialEndDate < new Date()) {
    await Hotel.findByIdAndUpdate(hotelId, { status: 'expired' });
    res.status(403).json({
      code: 'TRIAL_EXPIRED',
      message: 'Your free trial has ended. Please contact support to activate your subscription.',
      hotelId,
    });
    return { blocked: true };
  }
  if (hotel.status === 'expired') {
    const isTrial = hotel.subscriptionType === 'trial' || !hotel.subscriptionType;
    res.status(403).json({
      code: isTrial ? 'TRIAL_EXPIRED' : 'PLAN_EXPIRED',
      message: isTrial
        ? 'Your free trial has ended. Please contact support to activate your subscription.'
        : 'Your subscription has expired. Please renew to continue.',
      hotelId,
    });
    return { blocked: true };
  }
  return { blocked: false };
}

// Returns days remaining in trial (negative if expired)
const trialDaysRemaining = (trialEndDate: Date | null): number => {
  if (!trialEndDate) return 0;
  return Math.ceil((trialEndDate.getTime() - Date.now()) / 86400000);
};

// POST /api/auth/login
router.post('/login', loginLimiter, async (req: Request, res: Response) => {
  const { userId, password } = req.body;
  if (!userId || !password || typeof userId !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ message: 'User ID and password required' });
  }

  try {
    // "Admin ID or email" — see findHotelForLogin for how each is matched.
    const lookup = await findHotelForLogin(userId);
    if (lookup.kind === 'email-shared') {
      return res.status(401).json({ message: 'This email is used by more than one hotel. Please log in with your Admin ID.' });
    }
    const hotel = lookup.kind === 'found' ? lookup.hotel : null;
    // Owner chose a login on the form but is not approved yet. With the right password:
    //  - pending: let them in to set up their hotel while they wait (owner, 21 Dec 2026). Until
    //    approval the server only opens the setup pages to them (see setupWhilePending).
    //  - rejected: say so instead of "invalid".
    // A wrong password still gets the usual answer.
    if (hotel && !hotel.adminPasswordHash && hotel.requestedPasswordHash
        && (hotel.status === 'pending' || hotel.status === 'rejected')
        && await bcrypt.compare(password, hotel.requestedPasswordHash)) {
      if (hotel.status === 'rejected') {
        return res.status(403).json({ message: 'Your registration was rejected. Please resubmit.' });
      }
      const hotelId = hotel._id.toString();
      try {
        await prepareHotelForSetup(hotelId, { hotelName: hotel.hotelName, phone: hotel.phone });
      } catch (err) {
        return sendError(res, 503, 'Could not get your hotel ready. Please try again in a minute.', err);
      }
      const [token, { token: refreshToken }] = await Promise.all([
        Promise.resolve(generateToken(hotelId, hotel.hotelName)),
        generateRefreshToken(hotelId),
      ]);
      logAuditRaw({ hotelId, action: 'login.success', targetType: 'hotel', targetId: hotelId, metadata: { userId, beforeApproval: true }, ip: req.ip });
      return res.json({
        success: true,
        token,
        refreshToken,
        hotelId: hotel._id,
        hotelName: hotel.hotelName,
        status: 'pending',
        trialDaysRemaining: null,
        trialEndDate: null,
        subscriptionPlan: hotel.subscriptionPlan,
        features: hotel.features,
        isHeadquarters: false,
        parentHotelId:  null,
        branchCode:     '',
        branchName:     hotel.hotelName,
        maxBranches:    1,
      });
    }
    if (!hotel || !hotel.adminPasswordHash) {
      return res.status(401).json({ message: 'Invalid User ID or Password' });
    }

    if (hotel.status === 'pending') {
      return res.status(403).json({ message: 'Your registration is still pending approval.' });
    }
    if (hotel.status === 'suspended') {
      return res.status(403).json({ message: 'Your account has been suspended. Contact support.' });
    }
    if (hotel.status === 'rejected') {
      return res.status(403).json({ message: 'Your registration was rejected. Please resubmit.' });
    }

    // Auto-expire trial if trialEndDate has passed
    if (hotel.status === 'trial' && hotel.trialEndDate && hotel.trialEndDate < new Date()) {
      await Hotel.findByIdAndUpdate(hotel._id, { status: 'expired' });
      return res.status(403).json({
        code: 'TRIAL_EXPIRED',
        message: 'Your free trial has ended. Please contact support to activate your subscription.',
        hotelId: hotel._id,
      });
    }
    if (hotel.status === 'expired') {
      const isTrial = hotel.subscriptionType === 'trial' || !hotel.subscriptionType;
      return res.status(403).json({
        code: isTrial ? 'TRIAL_EXPIRED' : 'PLAN_EXPIRED',
        message: isTrial
          ? 'Your free trial has ended. Please contact support to activate your subscription.'
          : 'Your subscription has expired. Please renew to continue.',
        hotelId: hotel._id,
      });
    }

    const isMatch = await bcrypt.compare(password, hotel.adminPasswordHash);
    if (!isMatch) {
      logAuditRaw({ hotelId: hotel._id.toString(), action: 'login.failure', targetType: 'hotel', targetId: hotel._id.toString(), metadata: { userId, reason: 'wrong_password' }, ip: req.ip });
      return res.status(401).json({ message: 'Invalid User ID or Password' });
    }

    const [token, { token: refreshToken }] = await Promise.all([
      Promise.resolve(generateToken(hotel._id.toString(), hotel.hotelName)),
      generateRefreshToken(hotel._id.toString()), // new login → new familyId generated inside
    ]);

    // Compute trial info for the mobile app
    const daysRemaining = hotel.status === 'trial' ? trialDaysRemaining(hotel.trialEndDate) : null;

    logAuditRaw({ hotelId: hotel._id.toString(), action: 'login.success', targetType: 'hotel', targetId: hotel._id.toString(), metadata: { userId }, ip: req.ip });
    return res.json({
      success: true,
      token,
      refreshToken,
      hotelId: hotel._id,
      hotelName: hotel.hotelName,
      status: hotel.status,
      trialDaysRemaining: daysRemaining,
      trialEndDate: hotel.trialEndDate,
      subscriptionPlan: hotel.subscriptionPlan,
      features: hotel.features,
      // Multi-branch fields — present for all hotels; null/false = standalone
      isHeadquarters: hotel.isHeadquarters ?? false,
      parentHotelId:  hotel.parentHotelId  ?? null,
      branchCode:     hotel.branchCode     ?? '',
      branchName:     hotel.branchName     || hotel.hotelName,
      maxBranches:    hotel.maxBranches    ?? 1,
    });
  } catch (error) {
    return sendError(res, 500, 'Server error during login', error);
  }
});

// POST /api/auth/refresh — exchange a valid refresh token for new token pair
// Grace window for a rotated refresh token being presented again. On a slow/cold server the
// phone can time out after the server already rotated the token: the phone never got the new
// token and retries with the old one. Within this window that is treated as a lost response,
// not theft — but only while the family still has a live token (a logout revokes the whole
// family, so a logged-out session can never be revived through this path).
const REFRESH_GRACE_MS = 2 * 60 * 1000;

router.post('/refresh', refreshLimiter, async (req: Request, res: Response) => {
  const { refreshToken } = req.body;
  if (!refreshToken || typeof refreshToken !== 'string') {
    return res.status(400).json({ message: 'Refresh token required' });
  }

  try {
    const tokenHash = hashRefreshToken(refreshToken);

    // H-05: atomic revocation — findOneAndUpdate prevents two concurrent requests
    // from both passing the revokedAt:null check and each issuing a new token pair.
    // Attempt to atomically revoke the token if it is still valid.
    const record = await RefreshToken.findOneAndUpdate(
      { token: tokenHash, revokedAt: null },
      { revokedAt: new Date(), rotatedAt: new Date() },
      { new: false },
    );

    if (!record) {
      const prior = await RefreshToken.findOne({ token: tokenHash });
      const now = Date.now();
      if (
        prior?.familyId && prior.rotatedAt &&
        now - new Date(prior.rotatedAt).getTime() < REFRESH_GRACE_MS &&
        prior.expiresAt > new Date()
      ) {
        // Retire the successor the phone never received, then issue a fresh pair in the same family.
        // No rotatedAt here: the retired successor was never delivered, so if it ever shows up
        // it is treated as theft (family revoked), not as another lost response.
        const retired = await RefreshToken.updateMany(
          { familyId: prior.familyId, revokedAt: null },
          { revokedAt: new Date() },
        );
        if (retired.modifiedCount > 0) {
          const hotelG = await Hotel.findById(prior.hotelId).select('hotelName status').lean();
          if (!hotelG || !['active', 'trial', 'pending'].includes((hotelG as any).status)) {
            return res.status(403).json({ message: 'Account not active' });
          }
          const [tokenG, { token: refreshG }] = await Promise.all([
            Promise.resolve(generateToken(prior.hotelId.toString(), (hotelG as any).hotelName)),
            generateRefreshToken(prior.hotelId.toString(), prior.familyId),
          ]);
          logAuditRaw({ hotelId: prior.hotelId.toString(), action: 'auth.refresh.grace', targetType: 'session', metadata: { familyId: prior.familyId }, ip: req.ip });
          return res.json({ token: tokenG, refreshToken: refreshG });
        }
      }

      // Token not found OR already revoked — check if it belongs to a known family.
      // If it does, this is a replay of a previously rotated token: potential theft.
      // H-9: Revoke the entire family so both the attacker and the victim must re-login.
      const stolen = prior;
      if (stolen?.familyId) {
        await RefreshToken.updateMany(
          { familyId: stolen.familyId, revokedAt: null },
          { revokedAt: new Date() },
        );
      }
      return res.status(401).json({ message: 'Invalid or revoked refresh token' });
    }

    if (record.expiresAt < new Date()) {
      return res.status(401).json({ message: 'Refresh token expired. Please login again.' });
    }

    const hotel = await Hotel.findById(record.hotelId).select('hotelName status').lean();
    // pending: an owner setting up before approval (only setup pages open to them, see auth.ts)
    if (!hotel || !['active', 'trial', 'pending'].includes((hotel as any).status)) {
      return res.status(403).json({ message: 'Account not active' });
    }

    // H-9: Rotate within the same family so the family can be revoked atomically.
    const [newToken, { token: newRefreshToken }] = await Promise.all([
      Promise.resolve(generateToken(record.hotelId.toString(), (hotel as any).hotelName)),
      generateRefreshToken(record.hotelId.toString(), record.familyId),
    ]);

    return res.json({ token: newToken, refreshToken: newRefreshToken });
  } catch (error) {
    return sendError(res, 500, 'Server error during token refresh', error);
  }
});

// POST /api/auth/kitchen — validate kitchen PIN, return short-lived kitchen JWT
router.post('/kitchen', staffLoginGuards, async (req: Request, res: Response) => {
  const { hotelId, pin } = req.body;
  if (!hotelId || !pin) {
    return res.status(400).json({ message: 'Hotel ID and PIN required' });
  }
  if (badStaffLogin(hotelId, pin)) {
    return res.status(400).json({ message: 'Invalid Hotel ID or PIN' });
  }
  try {
    const { blocked } = await checkHotelStatus(res, hotelId);
    if (blocked) return;
    const settings = await Settings.findOne({ hotelId }).select('kitchenPin').lean();
    if (!settings || !(settings as any).kitchenPin) {
      return res.status(403).json({ message: 'Kitchen PIN not set. Ask admin to configure it in Settings.' });
    }
    if (!await bcrypt.compare(pin.toString().trim(), (settings as any).kitchenPin)) {
      logAuditRaw({ hotelId, action: 'kitchen.login.failure', targetType: 'kitchen', metadata: { reason: 'wrong_pin' }, ip: req.ip });
      return res.status(401).json({ message: 'Incorrect PIN' });
    }
    logAuditRaw({ hotelId, action: 'kitchen.login.success', targetType: 'kitchen', ip: req.ip });
    return res.json({ token: generateKitchenToken(hotelId) });
  } catch (error) {
    return sendError(res, 500, 'Server error', error);
  }
});

// POST /api/auth/waiter — login with hotelId + employeeCode + PIN
router.post('/waiter', staffLoginGuards, async (req: Request, res: Response) => {
  const { hotelId, employeeCode, pin } = req.body;
  if (!hotelId || !employeeCode || !pin) {
    return res.status(400).json({ message: 'Hotel ID, employee code and PIN required' });
  }
  if (badStaffLogin(hotelId, employeeCode, pin)) {
    return res.status(400).json({ message: 'Invalid Hotel ID, employee code or PIN' });
  }
  try {
    const { blocked } = await checkHotelStatus(res, hotelId);
    if (blocked) return;
    const waiter = await Waiter.findOne({
      hotelId,
      employeeCode: employeeCode.toString().trim().toUpperCase(),
    }).lean();
    const waiterPinOk = await bcrypt.compare(pin.toString().trim(), (waiter as any)?.pin ?? await DUMMY_PIN_HASH);
    if (!waiter || !waiterPinOk) {
      if (waiter) logAuditRaw({ hotelId, action: 'waiter.login.failure', targetType: 'waiter', targetId: String((waiter as any)._id), metadata: { employeeCode, reason: 'wrong_pin' }, ip: req.ip });
      return res.status(401).json({ message: 'Invalid employee code or PIN' });
    }
    if (!waiter.isActive) {
      return res.status(403).json({ message: 'Your account is inactive. Contact admin.' });
    }
    logAuditRaw({ hotelId, action: 'waiter.login.success', targetType: 'waiter', targetId: String((waiter as any)._id), metadata: { employeeCode }, ip: req.ip });
    const token = generateWaiterToken(hotelId, String((waiter as any)._id), waiter.name);
    return res.json({
      token,
      waiter: {
        _id:          (waiter as any)._id,
        name:         waiter.name,
        employeeCode: waiter.employeeCode,
        mobile:       waiter.mobile,
      },
    });
  } catch (error) {
    return sendError(res, 500, 'Server error', error);
  }
});

// POST /api/auth/cashier — login with hotelId + employeeCode + PIN
router.post('/cashier', staffLoginGuards, async (req: Request, res: Response) => {
  const { hotelId, employeeCode, pin } = req.body;
  if (!hotelId || !employeeCode || !pin) {
    return res.status(400).json({ message: 'Hotel ID, employee code and PIN required' });
  }
  if (badStaffLogin(hotelId, employeeCode, pin)) {
    return res.status(400).json({ message: 'Invalid Hotel ID, employee code or PIN' });
  }
  try {
    const { blocked } = await checkHotelStatus(res, hotelId);
    if (blocked) return;
    const cashier = await Cashier.findOne({
      hotelId,
      employeeCode: employeeCode.toString().trim().toUpperCase(),
    }).lean();
    const cashierPinOk = await bcrypt.compare(pin.toString().trim(), (cashier as any)?.pin ?? await DUMMY_PIN_HASH);
    if (!cashier || !cashierPinOk) {
      if (cashier) logAuditRaw({ hotelId, action: 'cashier.login.failure', targetType: 'cashier', targetId: String((cashier as any)._id), metadata: { employeeCode, reason: 'wrong_pin' }, ip: req.ip });
      return res.status(401).json({ message: 'Invalid employee code or PIN' });
    }
    if (!cashier.isActive) {
      return res.status(403).json({ message: 'Your account is inactive. Contact admin.' });
    }
    logAuditRaw({ hotelId, action: 'cashier.login.success', targetType: 'cashier', targetId: String((cashier as any)._id), metadata: { employeeCode }, ip: req.ip });
    const token = generateCashierToken(hotelId, String((cashier as any)._id), cashier.name);
    return res.json({
      token,
      cashier: {
        _id:          (cashier as any)._id,
        name:         cashier.name,
        employeeCode: cashier.employeeCode,
        mobile:       cashier.mobile,
      },
    });
  } catch (error) {
    return sendError(res, 500, 'Server error', error);
  }
});

// ── Forgot password → request to Super Admin ──────────────────────────────────
// Public. Files a high-priority "Password reset request" support ticket for the
// matching hotel (by Hotel/Admin ID or registered mobile) so Super Admin can
// reset it. Always answers the same way — never reveals whether a hotel exists.

const forgotLimiter = makeRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  skip: () => process.env.NODE_ENV === 'test',
  message: { message: 'Too many requests. Please try again after 15 minutes.' },
});

const FORGOT_REPLY = 'Request sent to DinePOS support. We will contact you on your registered mobile number with a new password.';

router.post('/forgot-password', forgotLimiter, async (req: Request, res: Response) => {
  const raw = typeof req.body?.identifier === 'string' ? req.body.identifier.trim().slice(0, 60) : '';
  if (!raw) return res.status(400).json({ message: 'Enter your Admin ID, email or registered mobile number' });
  try {
    const digits = raw.replace(/\D/g, '');
    const mobile = digits.length >= 10 ? digits.slice(-10) : '';
    type Found = { _id: mongoose.Types.ObjectId; hotelName: string; phone: string; status: string };
    let hotel: Found | null = mobile && digits.length === raw.replace(/[\s+()-]/g, '').length
      ? await Hotel.findOne({ $or: [{ adminId: raw }, { phone: { $regex: `${mobile}$` } }] })
        .select('hotelName phone status').lean<Found | null>()
      : null;
    // Otherwise find it the way sign-in does: Admin ID, email, or the login an owner chose while
    // still waiting for approval. (Before, only the Admin ID worked here, so an owner who typed
    // their email or chosen login got "Request sent" but no request reached Super Admin.)
    if (!hotel) {
      const lookup = await findHotelForLogin(raw);
      if (lookup.kind === 'found') hotel = lookup.hotel as Found;
    }

    if (hotel && hotel.status !== 'rejected') {
      await filePasswordResetTicket(hotel, `The hotel used "Forgot password" on the login page (entered: ${raw}).`);
      logAuditRaw({ hotelId: String(hotel._id), action: 'password.reset_requested', targetType: 'hotel', targetId: String(hotel._id), ip: req.ip });
    }
    return res.json({ message: FORGOT_REPLY });
  } catch (error) {
    return sendError(res, 500, 'Server error', error);
  }
});

// ── Change password (hotel admin, signed in) ─────────────────────────────────

router.post('/change-password', loginLimiter, authMiddleware, async (req: AuthRequest, res: Response) => {
  if (req.role !== 'admin') return res.status(403).json({ message: 'Only the hotel admin can change the password.' });
  const { currentPassword, newPassword } = req.body ?? {};
  if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
    return res.status(400).json({ message: 'Current and new password are required' });
  }
  if (newPassword.length < 8 || !/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
    return res.status(400).json({ message: 'New password must be at least 8 characters with letters and numbers' });
  }
  if (newPassword === currentPassword) {
    return res.status(400).json({ message: 'New password must be different from the current one' });
  }
  try {
    const hotel = await Hotel.findById(req.hotelId).select('adminPasswordHash');
    if (!hotel || !hotel.adminPasswordHash) return res.status(404).json({ message: 'Hotel not found' });
    if (!await bcrypt.compare(currentPassword, hotel.adminPasswordHash)) {
      logAuditRaw({ hotelId: String(hotel._id), action: 'password.change_failed', targetType: 'hotel', targetId: String(hotel._id), ip: req.ip });
      return res.status(400).json({ message: 'Current password is wrong' });
    }
    hotel.adminPasswordHash = await bcrypt.hash(newPassword, 12);
    await hotel.save();
    logAuditRaw({ hotelId: String(hotel._id), action: 'password.changed', targetType: 'hotel', targetId: String(hotel._id), ip: req.ip });
    return res.json({ message: 'Password changed' });
  } catch (error) {
    return sendError(res, 500, 'Server error', error);
  }
});

// POST /api/auth/logout — revoke the refresh token server-side
router.post('/logout', logoutLimiter, async (req: Request, res: Response) => {
  const { refreshToken } = req.body;
  if (refreshToken && typeof refreshToken === 'string') {
    // Revoke the whole login session (family), so an older rotated token can't be used either.
    try {
      const rec = await RefreshToken.findOne({ token: hashRefreshToken(refreshToken) }).select('familyId').lean();
      if (rec?.familyId) {
        await RefreshToken.updateMany({ familyId: rec.familyId, revokedAt: null }, { revokedAt: new Date() });
      }
    } catch { /* non-critical */ }
  }
  return res.json({ ok: true });
});

export default router;
