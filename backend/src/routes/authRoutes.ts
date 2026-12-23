import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { makeRateLimiter } from '../utils/rateLimiter';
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
  name: 'auth:refresh',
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
  name: 'auth:logout',
  windowMs: 15 * 60 * 1000,
  max: 30,
  skip: () => process.env.NODE_ENV === 'test',
  message: { message: 'Too many logout requests. Please try again later.' },
});

// Admin login — strict: 10 attempts / 15 min per IP (protects full account access)
const loginLimiter = makeRateLimiter({
  name: 'auth:login:ip',
  windowMs: 15 * 60 * 1000,
  max: 10,
  skip: () => process.env.NODE_ENV === 'test',
  message: { message: 'Too many login attempts. Please try again after 15 minutes.' },
});

// Admin login — second limit per ACCOUNT (normalised userId), shared across IPs and
// instances, so distributed guessing against one owner account is capped too.
// Windowed (15 min), never permanent, so a targeted lockout clears by itself.
const loginAccountLimiter = makeRateLimiter({
  name: 'auth:login:account',
  windowMs: 15 * 60 * 1000,
  max: 20,
  skip: () => process.env.NODE_ENV === 'test',
  keyGenerator: (req) => {
    const id = typeof req.body?.userId === 'string' ? req.body.userId.trim().toLowerCase() : '';
    return id ? `acct:${id}` : `ip:${req.ip || 'unknown'}`;
  },
  validate: { keyGeneratorIpFallback: false },
  message: { message: 'Too many login attempts. Please try again after 15 minutes.' },
});

// Constant bcrypt work for unknown accounts so response time does not reveal
// whether a User ID exists.
const DUMMY_HASH = bcrypt.hashSync('dinepos-dummy-password', 10);

// Staff PIN login — keyed by hotelId:employeeCode (not by IP) so tablets that
// share a restaurant's public IP never burn each other's counter.
// Kitchen route has no employeeCode so it keys by hotelId alone.
const staffPinLimiter = makeRateLimiter({
  name: 'auth:pin:account',
  windowMs: 15 * 60 * 1000,
  max: 30,
  skip: () => process.env.NODE_ENV === 'test',
  keyGenerator: (req) => {
    const { hotelId, employeeCode } = req.body || {};
    // Normalise exactly like the lookups do (lower-case id, trimmed upper-case
    // code) so " W01" / "w01" / "W01 " can't each get a fresh attempt budget.
    const hid  = String(hotelId ?? '').trim().toLowerCase();
    const code = String(employeeCode ?? '').trim().toUpperCase();
    if (hid && code) return `pin:${hid}:${code}`;
    if (hid) return `pin:${hid}`;
    return req.ip || 'unknown';
  },
  validate: { keyGeneratorIpFallback: false },
  message: { message: 'Too many PIN attempts. Please wait a moment and try again.' },
});

// Second, coarser limit per IP so rotating employee codes cannot dodge the
// per-account counter. Generous because a restaurant's tablets share one IP.
const staffPinIpLimiter = makeRateLimiter({
  name: 'auth:pin:ip',
  windowMs: 15 * 60 * 1000,
  max: 150,
  skip: () => process.env.NODE_ENV === 'test',
  message: { message: 'Too many PIN attempts. Please wait a moment and try again.' },
});

// Validates and canonicalises staff-login input BEFORE the rate limiter, so
// the limiter key cannot be varied (case, whitespace, extra fields) and no
// non-string value (e.g. {"$ne": null}) ever reaches a query or a JWT.
const normalizeStaffLogin = (needsEmployeeCode: boolean) =>
  (req: Request, res: Response, next: () => void) => {
    const { hotelId, employeeCode, pin } = req.body || {};
    const pinStr = typeof pin === 'number' ? String(pin) : pin;
    if (typeof hotelId !== 'string' || !/^[a-f0-9]{24}$/i.test(hotelId.trim()) ||
        typeof pinStr !== 'string' || !pinStr.trim() ||
        (needsEmployeeCode && (typeof employeeCode !== 'string' || !employeeCode.trim()))) {
      return res.status(400).json({
        message: needsEmployeeCode ? 'Hotel ID, employee code and PIN required' : 'Hotel ID and PIN required',
      });
    }
    req.body = {
      hotelId: hotelId.trim().toLowerCase(),
      pin:     pinStr.trim(),
      ...(needsEmployeeCode ? { employeeCode: employeeCode.trim().toUpperCase() } : {}),
    };
    return next();
  };

const STAFF_LOGIN_FAILED = 'Incorrect employee code or PIN';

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
router.post('/login', loginLimiter, loginAccountLimiter, async (req: Request, res: Response) => {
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
      await bcrypt.compare(password, DUMMY_HASH);
      return res.status(401).json({ message: 'Invalid User ID or Password' });
    }

    // Password FIRST: account status (pending / suspended / expired, hotelId) is
    // only revealed to someone who knows the password — no account enumeration.
    const isMatch = await bcrypt.compare(password, hotel.adminPasswordHash);
    if (!isMatch) {
      logAuditRaw({ hotelId: hotel._id.toString(), action: 'login.failure', targetType: 'hotel', targetId: hotel._id.toString(), metadata: { userId, reason: 'wrong_password' }, ip: req.ip });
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
      { revokedAt: new Date() },
      { new: false },
    );

    if (!record) {
      // Token not found OR already revoked — check if it belongs to a known family.
      // If it does, this is a replay of a previously rotated token: potential theft.
      // H-9: Revoke the entire family so both the attacker and the victim must re-login.
      const stolen = await RefreshToken.findOne({ token: tokenHash });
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
      Promise.resolve(generateToken(record.hotelId.toString(), (hotel as any).hotelName, record.actingOrgId?.toString())),
      generateRefreshToken(record.hotelId.toString(), record.familyId, record.actingOrgId?.toString()),
    ]);

    return res.json({ token: newToken, refreshToken: newRefreshToken });
  } catch (error) {
    return sendError(res, 500, 'Server error during token refresh', error);
  }
});

// POST /api/auth/kitchen — validate kitchen PIN, return short-lived kitchen JWT
router.post('/kitchen', normalizeStaffLogin(false), staffPinIpLimiter, staffPinLimiter, async (req: Request, res: Response) => {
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
router.post('/waiter', normalizeStaffLogin(true), staffPinIpLimiter, staffPinLimiter, async (req: Request, res: Response) => {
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
    if (!waiter) {
      return res.status(401).json({ message: STAFF_LOGIN_FAILED });
    }
    if (!waiter.isActive) {
      return res.status(403).json({ message: 'Your account is inactive. Contact admin.' });
    }
    if (!await bcrypt.compare(pin.toString().trim(), (waiter as any).pin)) {
      logAuditRaw({ hotelId, action: 'waiter.login.failure', targetType: 'waiter', targetId: String((waiter as any)._id), metadata: { employeeCode, reason: 'wrong_pin' }, ip: req.ip });
      return res.status(401).json({ message: STAFF_LOGIN_FAILED });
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
router.post('/cashier', normalizeStaffLogin(true), staffPinIpLimiter, staffPinLimiter, async (req: Request, res: Response) => {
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
    if (!cashier) {
      return res.status(401).json({ message: STAFF_LOGIN_FAILED });
    }
    if (!cashier.isActive) {
      return res.status(403).json({ message: 'Your account is inactive. Contact admin.' });
    }
    if (!await bcrypt.compare(pin.toString().trim(), (cashier as any).pin)) {
      logAuditRaw({ hotelId, action: 'cashier.login.failure', targetType: 'cashier', targetId: String((cashier as any)._id), metadata: { employeeCode, reason: 'wrong_pin' }, ip: req.ip });
      return res.status(401).json({ message: STAFF_LOGIN_FAILED });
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
    await RefreshToken.findOneAndUpdate(
      { token: hashRefreshToken(refreshToken), revokedAt: null },
      { revokedAt: new Date() }
    ).catch(() => {}); // fire-and-forget, non-critical
  }
  return res.json({ ok: true });
});

export default router;
