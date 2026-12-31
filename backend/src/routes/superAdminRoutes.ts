import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { timingSafeEqual } from 'crypto';
import { makeRateLimiter } from '../utils/rateLimiter';
import jwt from 'jsonwebtoken';
import os from 'os';
import mongoose from 'mongoose';
import Hotel from '../models/Hotel';
import Settings from '../models/Settings';
import Table from '../models/Table';
import Category from '../models/Category';
import Product from '../models/Product';
import Order from '../models/Order';
import TableSession from '../models/TableSession';
import Device from '../models/Device';
import Ticket from '../models/Ticket';
import { RESET_TICKET_SUBJECT } from '../utils/passwordResetTicket';
import Subscription from '../models/Subscription';
import RefreshToken from '../models/RefreshToken';
import Notification from '../models/Notification';
import RemoteConfig from '../models/RemoteConfig';
import Lead from '../models/Lead';
import Inquiry from '../models/Inquiry';
import SADevice from '../models/SADevice';
import { redisHealthCheck } from '../config/redis';
import { generateAdminId, generatePassword } from '../utils/credentialGenerator';
import { bootstrapNewHotel } from '../services/bootstrapHotel';
import { deleteBlockedReason, deleteHotelData } from '../services/deleteHotel';
import { sendError } from '../utils/sendError';
import { getPriceForPlan, getDeviceLimitForPlan } from '../utils/planLimits';
import { getStandardPricing, setStandardPrice } from '../services/saasPricing';
import { logAuditRaw } from '../utils/audit';
import { logger } from '../utils/logger';
import { invalidateStatusCache, invalidateMaintenanceCache } from '../middleware/auth';
import {
  createRazorpayPlan,
  updateSubscriptionPlan,
} from '../services/razorpaySubscriptionService';
import { io } from '../server';
import { Expo } from 'expo-server-sdk';


if (!process.env.SUPER_ADMIN_JWT_SECRET || process.env.SUPER_ADMIN_JWT_SECRET.length < 32) {
  throw new Error('[FATAL] SUPER_ADMIN_JWT_SECRET must be set and at least 32 characters long');
}

import saAggregatorRoutes from './saAggregatorRoutes';
import { PAID_ORDER, SALE_VALUE } from '../utils/paidOrder';
import { todayRange, dayStartOf, dayEndOf, startOfBusinessMonth, todayBusinessDate, startOfBusinessDay, toBusinessDate, DEFAULT_TZ } from '../utils/businessDate';
const router = Router();

const isValidId = (id: string) => mongoose.Types.ObjectId.isValid(id);

const adminLoginLimiter = makeRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skip: () => process.env.NODE_ENV === 'test',
  message: { message: 'Too many login attempts. Please try again after 15 minutes.' },
});

const safeEqual = (a: string, b: string): boolean => {
  try {
    return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
  } catch {
    return false;
  }
};

const SUPER_ADMIN_JWT_SECRET = process.env.SUPER_ADMIN_JWT_SECRET!;

const superAdminAuth = (req: Request, res: Response, next: Function) => {
  // JWT Bearer token (web dashboard / SA app flow)
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    try {
      const payload = jwt.verify(authHeader.slice(7), SUPER_ADMIN_JWT_SECRET) as any;
      if (payload?.role === 'superadmin') return next();
    } catch { /* invalid or expired token */ }
  }
  // Direct credential headers — OFF by default in production; enabled via env flag
  const credHeaderEnabled =
    process.env.NODE_ENV !== 'production' ||
    process.env.ENABLE_SUPERADMIN_CREDENTIAL_HEADER_AUTH === 'true';
  if (credHeaderEnabled) {
    const saId   = req.headers['x-super-admin-id']   as string | undefined;
    const saPass = req.headers['x-super-admin-pass'] as string | undefined;
    if (
      saId && saPass &&
      safeEqual(saId,   process.env.SUPER_ADMIN_ID!)   &&
      safeEqual(saPass, process.env.SUPER_ADMIN_PASS!)
    ) {
      return next();
    }
  }
  return res.status(401).json({ message: 'Unauthorized' });
};

// ── Auth ──────────────────────────────────────────────────────────────────────

router.post('/login', adminLoginLimiter, (req: Request, res: Response) => {
  const { userId, password } = req.body;
  const adminId   = process.env.SUPER_ADMIN_ID!;
  const adminPass = process.env.SUPER_ADMIN_PASS!;
  if (!userId || !password) return res.status(400).json({ message: 'Credentials required' });
  if (safeEqual(String(userId), adminId) && safeEqual(String(password), adminPass)) {
    const token = jwt.sign({ role: 'superadmin' }, SUPER_ADMIN_JWT_SECRET, { expiresIn: '4h' });
    logAuditRaw({ hotelId: 'superadmin', actorRole: 'superadmin', action: 'superadmin.login.success', targetType: 'auth', targetId: 'superadmin', ip: req.ip });
    return res.json({ success: true, role: 'superadmin', token });
  }
  logAuditRaw({ hotelId: 'superadmin', actorRole: 'superadmin', action: 'superadmin.login.failure', targetType: 'auth', targetId: 'superadmin', metadata: { userId: String(userId || '') }, ip: req.ip });
  return res.status(401).json({ message: 'Invalid super admin credentials' });
});

// ── Hotels ────────────────────────────────────────────────────────────────────

router.get('/hotels', superAdminAuth, async (req: Request, res: Response) => {
  try {
    const { status, search } = req.query;
    const page  = Math.max(1, parseInt(req.query.page  as string) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 50));

    const filter: any = {};
    if (status && status !== 'all') filter.status = status;
    // Phase 5 · Batch 7 (P4-SA-10): the box promises name / owner / phone search, so match any part
    // of them (the $text index only found whole words and the full phone). The term is escaped and
    // capped; the hotel collection is small and the query keeps its 10 s limit.
    const term = String(search ?? '').trim().slice(0, 60);
    if (term) {
      const rx = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const or: any[] = [{ hotelName: rx }, { ownerName: rx }, { phone: rx }, { adminId: rx }, { fssaiNumber: rx }];
      const digits = term.replace(/\D/g, '');
      if (digits.length >= 3 && digits !== term) or.push({ phone: new RegExp(digits) });
      filter.$or = or;
    }

    const [hotels, total] = await Promise.all([
      Hotel.find(filter)
        .select('-adminPasswordHash')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .maxTimeMS(10_000),
      Hotel.countDocuments(filter).maxTimeMS(10_000),
    ]);

    return res.json({ hotels, total, page, limit, pages: Math.ceil(total / limit) || 1 });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

router.get('/hotels/:id', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid hotel ID' });
    const hotel = await Hotel.findById(req.params.id).select('-adminPasswordHash');
    if (!hotel) return res.status(404).json({ message: 'Hotel not found' });
    return res.json(hotel);
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// What the owner has set up so far (owner, 22 Dec 2026: "approve aagurathuku munadiyu aanathuku
// apramu show panu" — show it before and after approval). Read-only. The details and legal numbers
// are the ones the owner typed in their own Settings; the bank account shows only its last 4 digits.
router.get('/hotels/:id/setup', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid hotel ID' });
    const hotelId = new mongoose.Types.ObjectId(req.params.id);
    const [hotel, s, tables, categories, items, orders] = await Promise.all([
      Hotel.findById(hotelId).select('features.tables features.payment features.kiosk').lean() as Promise<{ features?: { tables?: boolean; payment?: boolean; kiosk?: boolean } } | null>,
      Settings.findOne({ hotelId })
        .select('hotelName phone address gstNumber fssaiNumber panNumber bankName bankAccountHolder bankAccountNumber bankIfscCode')
        .lean() as unknown as Promise<Record<string, string | undefined> | null>,
      Table.countDocuments({ hotelId }),
      Category.countDocuments({ hotelId, isActive: true, isDeleted: false }),
      Product.countDocuments({ hotelId, isDeleted: false }),
      Order.countDocuments({ hotelId }),
    ]);
    if (!hotel) return res.status(404).json({ message: 'Hotel not found' });
    const v = (k: string) => String(s?.[k] ?? '').trim();
    const account = v('bankAccountNumber').replace(/\s+/g, '');
    return res.json({
      details: { hotelName: v('hotelName'), phone: v('phone'), address: v('address') },
      legal: {
        gstNumber: v('gstNumber'), fssaiNumber: v('fssaiNumber'), panNumber: v('panNumber'),
        bankName: v('bankName'), bankAccountHolder: v('bankAccountHolder'),
        bankAccountLast4: account ? account.slice(-4) : '', bankIfscCode: v('bankIfscCode'),
      },
      features: { tables: hotel.features?.tables !== false, payment: hotel.features?.payment === true, kiosk: hotel.features?.kiosk === true },
      counts: { tables, categories, items, orders },
    });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

router.put('/hotels/:id/approve', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid hotel ID' });

    const { trialDays = 14, features } = req.body;
    const days = Math.max(1, Math.min(365, parseInt(trialDays) || 14));

    // The owner may have chosen a login on the registration form. Use it if the ID is still free;
    // their password is never known here (only its hash), so nothing is shown for it.
    const requested = await Hotel.findById(req.params.id)
      .select('requestedAdminId +requestedPasswordHash features.payment features.kiosk').lean() as { requestedAdminId?: string; requestedPasswordHash?: string; features?: { payment?: boolean; kiosk?: boolean } } | null;
    const ownerLogin = requested?.requestedAdminId && requested.requestedPasswordHash
      && !(await Hotel.exists({ adminId: new RegExp(`^${requested.requestedAdminId.replace(/[^a-z0-9]/gi, '')}$`, 'i'), _id: { $ne: req.params.id } }))
      ? { adminId: requested.requestedAdminId, hash: requested.requestedPasswordHash }
      : null;

    // Owner, 21 Dec 2026: FSSAI is a must before approval; GST is optional (owner, 22 Dec 2026:
    // "gst is not mandatory" — not every restaurant is GST-registered), and so is PAN (owner,
    // 28 Dec 2026: "pan card for new hotel not mandatory"). Bank details
    // are a must only when the hotel will take online payments: Payment Processing or Kiosk on, as
    // this approval sets them (owner, 22 Dec 2026). An owner who chose a
    // login can sign in before approval and add them (Settings → Legal), so wait for them.
    // (Older registrations without a chosen login cannot sign in before approval: not held up.)
    if (requested?.requestedAdminId && requested.requestedPasswordHash) {
      const legal = await Settings.findOne({ hotelId: req.params.id })
        .select('fssaiNumber bankName bankAccountHolder bankAccountNumber bankIfscCode').lean() as unknown as Record<string, string | undefined> | null;
      const missing: string[] = ([['FSSAI', legal?.fssaiNumber]] as const)
        .filter(([, v]) => !String(v ?? '').trim()).map(([k]) => k);
      const willBe = (k: 'payment' | 'kiosk') =>
        features && typeof features === 'object' && features[k] !== undefined ? Boolean(features[k]) : requested.features?.[k] === true;
      const bankNeeded = willBe('payment') || willBe('kiosk');
      if (bankNeeded && ['bankName', 'bankAccountHolder', 'bankAccountNumber', 'bankIfscCode'].some(k => !String(legal?.[k] ?? '').trim())) {
        missing.push('Bank details');
      }
      if (missing.length) {
        return res.status(409).json({
          code: 'LEGAL_DETAILS_MISSING',
          missing,
          message: `The owner has not added the legal details yet (${missing.join(', ')}). They can sign in with their chosen login and fill them in Settings → Legal; approve after that.`
            + (missing.includes('Bank details') ? ' Bank details are needed because Payment Processing or Kiosk is on for this hotel.' : ''),
        });
      }
    }

    // Generate credentials FIRST (before DB write) to avoid partial-write on retry
    let adminId = ownerLogin?.adminId ?? '';
    for (let attempt = 0; !adminId && attempt < 10; attempt++) {
      const candidate = generateAdminId();
      const taken = await Hotel.findOne({ adminId: candidate, _id: { $ne: req.params.id } });
      if (!taken) { adminId = candidate; break; }
    }
    if (!adminId) return res.status(500).json({ message: 'Could not generate unique Admin ID' });

    const plainPassword = ownerLogin ? '' : generatePassword();
    const adminPasswordHash = ownerLogin ? ownerLogin.hash : await bcrypt.hash(plainPassword, 12);

    const trialStartDate = new Date();
    const trialEndDate = new Date();
    trialEndDate.setDate(trialEndDate.getDate() + days);

    const featureUpdate: Record<string, boolean | string> = {};
    const allowedBoolFeatures = [
      'payment', 'reservations', 'customerChat', 'qrOrdering', 'expenses', 'reports',
      'tables', 'ingredients', 'waste', 'aggregator',
      'tableSessions', 'customerDatabase', 'loyaltyProgram', 'birthdayOffers',
      'whatsappNotifications', 'smsNotifications', 'digitalReceipts',
      'customerOrderHistory', 'marketingCampaigns',
      'shift', 'kiosk', 'ai',
    ];
    if (features && typeof features === 'object') {
      for (const key of allowedBoolFeatures) {
        if (features[key] !== undefined) featureUpdate[`features.${key}`] = Boolean(features[key]);
      }
      if (['disabled', 'name_only', 'name_mobile'].includes(features.customerIdentification)) {
        featureUpdate['features.customerIdentification'] = features.customerIdentification;
      }
    }

    // Atomic status check: only approve if currently pending or rejected
    const hotel = await Hotel.findOneAndUpdate(
      { _id: req.params.id, status: { $in: ['pending', 'rejected'] } },
      {
        $set: {
          adminId,
          adminPasswordHash,
          status: 'trial',
          bootstrapStatus: 'pending',
          approvedAt: trialStartDate,
          trialStartDate,
          trialEndDate,
          subscriptionType: 'trial',
          subscriptionStartDate: trialStartDate,
          subscriptionEndDate: trialEndDate,
          rejectionReason: '',
          resetRequested: false,
          resetFulfilledAt: null,
          requestedAdminId: '',
          requestedPasswordHash: '',
          ...featureUpdate,
        },
      },
      { new: true }
    ).select('-adminPasswordHash');

    if (!hotel) {
      // Determine why: 404 vs 409
      const existingHotel = await Hotel.findById(req.params.id).select('status').lean();
      if (!existingHotel) return res.status(404).json({ message: 'Hotel not found' });
      if (existingHotel.status === 'trial' || existingHotel.status === 'active') {
        return res.status(409).json({ message: 'Hotel already approved. Use credential reset if credentials are lost.' });
      }
      return res.status(409).json({ message: `Cannot approve hotel in status: ${existingHotel.status}` });
    }

    await invalidateStatusCache(req.params.id);

    // Bootstrap with retry (up to 3 attempts)
    let bootstrapResult: { kitchenPin: string } = { kitchenPin: '' };
    let bootstrapFailed = false;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        bootstrapResult = await bootstrapNewHotel(hotel._id as any, { hotelName: hotel.hotelName, phone: hotel.phone });
        break;
      } catch (err) {
        if (attempt === 3) {
          bootstrapFailed = true;
          console.error(`[SA][CRITICAL] bootstrapNewHotel failed after 3 attempts for hotel ${hotel._id}:`, err);
        }
      }
    }
    // Persist bootstrap outcome — allows safe retry without re-approving
    await Hotel.findByIdAndUpdate(hotel._id, {
      $set: { bootstrapStatus: bootstrapFailed ? 'failed' : 'completed' },
    });

    const kitchenPin = bootstrapResult.kitchenPin;
    // password is '' when the owner chose it; passwordSetByOwner tells the screens to say so.
    const passwordSetByOwner = Boolean(ownerLogin);
    const credentials = { adminId, password: plainPassword, kitchenPin, passwordSetByOwner };

    const emailPayload = {
      to: hotel.email,
      subject: `Welcome to Dine POS — Your Account is Approved!`,
      hotelName: hotel.hotelName,
      ownerName: hotel.ownerName,
      adminId,
      password: plainPassword,
      kitchenPin,
      trialEndDate: trialEndDate.toLocaleDateString('en-IN'),
      loginUrl: 'https://app.dinepos.in',
    };

    const whatsappPayload = {
      phone: hotel.phone,
      message:
        `Hi ${hotel.ownerName}! 🎉\n` +
        `Your *Dine POS* account for *${hotel.hotelName}* is approved!\n\n` +
        `*Admin ID:* ${adminId}\n` +
        (passwordSetByOwner
          ? `*Password:* the one you chose when you registered\n`
          : `*Password:* ${plainPassword}\n`) +
        `*Kitchen PIN:* ${kitchenPin}\n\n` +
        `Trial active until: ${trialEndDate.toLocaleDateString('en-IN')}\n` +
        `Download the app and login to get started.`,
    };

    logAuditRaw({ hotelId: req.params.id, actorRole: 'superadmin', action: 'hotel.approved', targetType: 'hotel', targetId: req.params.id, metadata: { trialDays: days, adminId, passwordSetByOwner }, ip: req.ip });
    return res.json({
      message: `${hotel.hotelName} approved — ${days}-day trial started`,
      hotel,
      credentials,
      adminId,
      whatsappPayload,
      ...(bootstrapFailed ? { bootstrapWarning: 'Default setup could not complete. Please retry via admin tools.' } : {}),
    });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// Bootstrap retry — safe to call without re-approving; credentials are NOT regenerated.
// bootstrapNewHotel uses $setOnInsert, so it is idempotent for Settings.
// The returned kitchenPin is only valid if Settings did not previously exist —
// if Settings already existed, $setOnInsert is a no-op and the old pin hash is unchanged.
router.post('/hotels/:id/bootstrap', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid hotel ID' });

    const hotel = await Hotel.findById(req.params.id).select('-adminPasswordHash').lean() as any;
    if (!hotel) return res.status(404).json({ message: 'Hotel not found' });
    if (!hotel.adminId) return res.status(400).json({ message: 'Hotel has not been approved yet (no adminId)' });

    // Check whether Settings already exist (bootstrapNewHotel uses $setOnInsert — if yes,
    // no data is written and the returned kitchenPin is a fresh random that was never stored)
    const Settings = (await import('../models/Settings')).default;
    // (Settings made while the owner set up before approval have no kitchen PIN yet: not complete.)
    const settingsExist = await Settings.exists({ hotelId: hotel._id, kitchenPin: { $nin: ['', null] } });

    if (settingsExist) {
      // Settings are present — bootstrap is functionally complete.
      // Mark it so and return guidance: the kitchenPin from initial approval must be used;
      // if lost, use the normal credential reset flow.
      await Hotel.findByIdAndUpdate(req.params.id, { $set: { bootstrapStatus: 'completed' } });
      logAuditRaw({ hotelId: req.params.id, actorRole: 'superadmin', action: 'hotel.bootstrap_retry', targetType: 'hotel', targetId: req.params.id, metadata: { alreadyBootstrapped: true }, ip: req.ip });
      return res.status(409).json({
        message: 'Settings already exist for this hotel — bootstrap is already complete.',
        note: 'The kitchenPin was delivered during initial approval. If it was lost, use the credential reset flow.',
      });
    }

    // Settings do not exist — run bootstrap. The returned kitchenPin IS the one stored.
    await Hotel.findByIdAndUpdate(req.params.id, { $set: { bootstrapStatus: 'pending' } });

    let kitchenPin = '';
    try {
      const result = await bootstrapNewHotel(hotel._id, { hotelName: hotel.hotelName, phone: hotel.phone });
      kitchenPin = result.kitchenPin;
    } catch (err) {
      await Hotel.findByIdAndUpdate(req.params.id, { $set: { bootstrapStatus: 'failed' } });
      console.error(`[SA][CRITICAL] Bootstrap retry failed for hotel ${hotel._id}:`, err);
      return res.status(500).json({ message: 'Bootstrap failed. Please try again.' });
    }

    await Hotel.findByIdAndUpdate(req.params.id, { $set: { bootstrapStatus: 'completed' } });
    logAuditRaw({ hotelId: req.params.id, actorRole: 'superadmin', action: 'hotel.bootstrap_retry', targetType: 'hotel', targetId: req.params.id, ip: req.ip });
    return res.json({ message: 'Bootstrap completed', kitchenPin });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

router.put('/hotels/:id/reject', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid hotel ID' });
    const { reason } = req.body;
    if (!reason) return res.status(400).json({ message: 'Rejection reason required' });
    const preCheck = await Hotel.findById(req.params.id).select('status').lean();
    if (!preCheck) return res.status(404).json({ message: 'Hotel not found' });
    if (preCheck.status === 'rejected') return res.status(409).json({ message: 'Hotel is already rejected' });
    const hotel = await Hotel.findByIdAndUpdate(
      req.params.id,
      { status: 'rejected', rejectionReason: reason },
      { new: true }
    ).select('-adminPasswordHash');
    if (!hotel) return res.status(404).json({ message: 'Hotel not found' });
    await invalidateStatusCache(req.params.id);
    logAuditRaw({ hotelId: req.params.id, actorRole: 'superadmin', action: 'hotel.rejected', targetType: 'hotel', targetId: req.params.id, metadata: { reason }, ip: req.ip });
    return res.json({ message: `${hotel.hotelName} rejected`, hotel });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// POST /superadmin/hotels/:id/reset-password — new admin password for a hotel
// that forgot theirs. Shown once to Super Admin; every signed-in session of the
// hotel admin is ended (refresh tokens revoked; access tokens expire in 15 min).
// Open "Password reset request" tickets for the hotel are answered and resolved.
router.post('/hotels/:id/reset-password', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid hotel ID' });
    const hotel = await Hotel.findById(req.params.id).select('hotelName adminId status requestedAdminId');
    if (!hotel) return res.status(404).json({ message: 'Hotel not found' });
    // Not approved yet, but the owner chose a login and can already sign in to set up: reset the
    // password they chose (it becomes their password at approval).
    const pendingLogin = !hotel.adminId && hotel.status === 'pending' && (hotel as any).requestedAdminId
      ? String((hotel as any).requestedAdminId) : '';
    if (!hotel.adminId && !pendingLogin) return res.status(409).json({ message: 'This hotel has no login yet — approve it first.' });

    const password = generatePassword();
    if (pendingLogin) (hotel as any).requestedPasswordHash = await bcrypt.hash(password, 12);
    else hotel.adminPasswordHash = await bcrypt.hash(password, 12);
    (hotel as any).resetRequested   = false;      // older app reset flow reads these
    (hotel as any).resetFulfilledAt = new Date();
    await hotel.save();

    await RefreshToken.updateMany({ hotelId: hotel._id, revokedAt: null }, { revokedAt: new Date() })
      .catch(err => logger.error('reset-password: failed to revoke sessions', { hotelId: req.params.id, err: String(err) }));
    await Ticket.updateMany(
      { hotelId: hotel._id, subject: RESET_TICKET_SUBJECT, status: { $in: ['open', 'in-progress'] } },
      {
        $push: { replies: { message: 'Your password has been reset. We will share the new password on your registered mobile number. You can change it later in Settings → Change password.', by: 'superadmin' } },
        $set:  { status: 'resolved' },
      },
    ).catch(() => {});

    logAuditRaw({ hotelId: req.params.id, actorRole: 'superadmin', action: 'hotel.password_reset', targetType: 'hotel', targetId: req.params.id, ip: req.ip });
    return res.json({ hotelName: hotel.hotelName, adminId: hotel.adminId || pendingLogin, password });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

router.put('/hotels/:id/suspend', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid hotel ID' });
    const preCheck = await Hotel.findById(req.params.id).select('status').lean();
    if (!preCheck) return res.status(404).json({ message: 'Hotel not found' });
    if (preCheck.status === 'suspended') return res.status(409).json({ message: 'Hotel is already suspended' });
    const hotel = await Hotel.findByIdAndUpdate(
      req.params.id, { status: 'suspended' }, { new: true }
    ).select('-adminPasswordHash');
    if (!hotel) return res.status(404).json({ message: 'Hotel not found' });
    await invalidateStatusCache(req.params.id);
    // Revoke all active sessions so the device is locked out immediately
    await Promise.all([
      RefreshToken.updateMany({ hotelId: req.params.id, revokedAt: null }, { revokedAt: new Date() }),
      Device.updateMany({ hotelId: req.params.id }, { isActive: false, isOnline: false }),
    ]).catch(err =>
      logger.error('suspend: failed to revoke tokens/devices', { hotelId: req.params.id, err: String(err) }),
    );
    logAuditRaw({ hotelId: req.params.id, actorRole: 'superadmin', action: 'hotel.suspended', targetType: 'hotel', targetId: req.params.id, ip: req.ip });
    return res.json({ message: `${hotel.hotelName} suspended`, hotel });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// DELETE /superadmin/hotels/:id  { confirmName } — for good: the hotel and everything stored for it.
// Refused for a paying hotel and for a head office that still has branches (services/deleteHotel.ts).
router.delete('/hotels/:id', superAdminAuth, async (req: Request, res: Response) => {
  try {
    const id = req.params.id;
    if (!isValidId(id)) return res.status(400).json({ message: 'Invalid hotel ID' });
    const hotel = await Hotel.findById(id).select('hotelName ownerName phone status rzpSubscriptionStatus').lean();
    if (!hotel) return res.status(404).json({ message: 'Hotel not found' });
    const branches = await Hotel.countDocuments({ parentHotelId: hotel._id });
    const blocked = deleteBlockedReason(hotel, branches, req.body?.confirmName);
    if (blocked) return res.status(blocked.status).json({ message: blocked.message });

    // Lock it first, so its phones and tablets add nothing new while the data is being removed.
    await Hotel.updateOne({ _id: hotel._id }, { $set: { status: 'suspended' } });
    await invalidateStatusCache(id);
    const removed = await deleteHotelData(id);
    await Hotel.deleteOne({ _id: hotel._id });
    await invalidateStatusCache(id);

    logAuditRaw({
      hotelId: id, actorRole: 'superadmin', action: 'hotel.deleted', targetType: 'hotel', targetId: id,
      metadata: { hotelName: hotel.hotelName, ownerName: hotel.ownerName, phone: hotel.phone, previousStatus: hotel.status, recordsRemoved: removed }, ip: req.ip,
    });
    return res.json({ message: `${hotel.hotelName} deleted` });
  } catch (error) { return sendError(res, 500, 'Could not finish deleting this hotel. Please try again.', error); }
});

router.put('/hotels/:id/activate', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid hotel ID' });
    const preCheck = await Hotel.findById(req.params.id).select('status adminId subscriptionType trialEndDate').lean();
    if (!preCheck) return res.status(404).json({ message: 'Hotel not found' });
    if (!preCheck.adminId) return res.status(409).json({ message: 'Hotel has no credentials. Approve it first.' });
    if (preCheck.status === 'active') return res.status(409).json({ message: 'Hotel is already active' });
    // Phase 5 · Batch 7 (P4-SA-04) + main: a hotel on a trial goes back to its trial ("active" means a
    // paid plan), so trial reminders and the Trial list keep working. A trial that has already ended
    // cannot be re-activated as a trial (it would expire at once) and is not turned into a paid hotel
    // either: Super Admin extends the trial or chooses a plan.
    const onTrial = (preCheck as any).subscriptionType === 'trial';
    if (onTrial && !((preCheck as any).trialEndDate && new Date((preCheck as any).trialEndDate) > new Date())) {
      return res.status(409).json({ code: 'TRIAL_ENDED', message: 'This hotel\'s trial has ended. Extend the trial or choose a plan to restore access.' });
    }
    const restored = onTrial ? 'trial' : 'active';
    if (preCheck.status === restored) return res.status(409).json({ message: `Hotel is already ${restored}` });
    const hotel = await Hotel.findByIdAndUpdate(
      req.params.id, { status: restored }, { new: true }
    ).select('-adminPasswordHash');
    if (!hotel) return res.status(404).json({ message: 'Hotel not found' });
    await invalidateStatusCache(req.params.id);
    logAuditRaw({ hotelId: req.params.id, actorRole: 'superadmin', action: 'hotel.activated', targetType: 'hotel', targetId: req.params.id, ip: req.ip });
    return res.json({ message: `${hotel.hotelName} activated`, hotel });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

router.put('/hotels/:id/expire', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid hotel ID' });
    const preCheck = await Hotel.findById(req.params.id).select('status').lean();
    if (!preCheck) return res.status(404).json({ message: 'Hotel not found' });
    if (preCheck.status === 'expired') return res.status(409).json({ message: 'Hotel is already expired' });
    const hotel = await Hotel.findByIdAndUpdate(
      req.params.id, { status: 'expired' }, { new: true }
    ).select('-adminPasswordHash');
    if (!hotel) return res.status(404).json({ message: 'Hotel not found' });
    await invalidateStatusCache(req.params.id);
    logAuditRaw({ hotelId: req.params.id, actorRole: 'superadmin', action: 'hotel.expired', targetType: 'hotel', targetId: req.params.id, ip: req.ip });
    return res.json({ message: `${hotel.hotelName} marked as expired`, hotel });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

router.put('/hotels/:id/credentials', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid hotel ID' });
    const { adminId, password } = req.body;
    if (!adminId || !password) return res.status(400).json({ message: 'adminId and password are required' });
    if (adminId.length < 4)    return res.status(400).json({ message: 'adminId must be at least 4 characters' });
    if (password.length < 6)   return res.status(400).json({ message: 'Password must be at least 6 characters' });

    const conflicting = await Hotel.findOne({ adminId: adminId.trim(), _id: { $ne: req.params.id } });
    if (conflicting) return res.status(409).json({ message: 'This Admin ID is already taken by another hotel' });

    const currentHotel = await Hotel.findById(req.params.id).select('status adminId').lean();
    if (!currentHotel) return res.status(404).json({ message: 'Hotel not found' });
    const statusUpdate: Record<string, any> = currentHotel.status === 'pending' ? { status: 'active', approvedAt: new Date() } : {};

    const adminPasswordHash = await bcrypt.hash(password, 10);
    const hotel = await Hotel.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          adminId: adminId.trim(),
          adminPasswordHash,
          ...statusUpdate,
          rejectionReason: '',
          resetRequested: false,
          resetFulfilledAt: new Date(),
        },
      },
      { new: true }
    ).select('-adminPasswordHash');
    if (!hotel) return res.status(404).json({ message: 'Hotel not found' });
    await invalidateStatusCache(req.params.id);
    logAuditRaw({ hotelId: req.params.id, actorRole: 'superadmin', action: 'hotel.credentials_updated', targetType: 'hotel', targetId: req.params.id, metadata: { adminId: hotel.adminId }, ip: req.ip });
    return res.json({ message: `${hotel.hotelName} approved and credentials set`, hotel });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

const ALLOWED_PREMIUM_PLANS = ['free', 'pro', 'enterprise', 'trial'];

router.put('/hotels/:id/premium', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid hotel ID' });
    const { isPremium, premiumPlan, premiumExpiry, trialDays } = req.body;
    if (isPremium && premiumPlan && !ALLOWED_PREMIUM_PLANS.includes(String(premiumPlan))) {
      return res.status(400).json({ message: `Invalid premiumPlan. Allowed: ${ALLOWED_PREMIUM_PLANS.join(', ')}` });
    }
    const update: any = {
      isPremium: !!isPremium,
      premiumPlan: isPremium ? (premiumPlan || 'pro') : 'free',
      premiumExpiry: isPremium && premiumExpiry ? new Date(premiumExpiry) : null,
    };
    if (trialDays && trialDays > 0) {
      const trial = new Date();
      trial.setDate(trial.getDate() + trialDays);
      update.trialEndsAt = trial;
      update.isPremium = true;
      update.premiumPlan = 'trial';
    }
    const hotel = await Hotel.findByIdAndUpdate(req.params.id, update, { new: true }).select('-adminPasswordHash');
    if (!hotel) return res.status(404).json({ message: 'Hotel not found' });
    await invalidateStatusCache(req.params.id);
    logAuditRaw({ hotelId: req.params.id, actorRole: 'superadmin', action: 'hotel.premium_updated', targetType: 'hotel', targetId: req.params.id, metadata: { isPremium: !!isPremium, premiumPlan: update.premiumPlan }, ip: req.ip });
    return res.json({ message: `${hotel.hotelName} plan updated`, hotel });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// PUT /api/superadmin/hotels/:id/trial — start or reset trial
router.put('/hotels/:id/trial', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid hotel ID' });
    const days = Math.max(1, Math.min(365, parseInt(req.body.trialDays || req.body.days) || 14));

    const trialStartDate = new Date();
    const trialEndDate   = new Date();
    trialEndDate.setDate(trialEndDate.getDate() + days);

    const preCheck = await Hotel.findById(req.params.id).select('adminId').lean();
    if (!preCheck) return res.status(404).json({ message: 'Hotel not found' });
    if (!preCheck.adminId) return res.status(400).json({ message: 'Hotel has no credentials. Use Approve to onboard this hotel.' });

    const hotel = await Hotel.findByIdAndUpdate(
      req.params.id,
      {
        status:               'trial',
        trialStartDate,
        trialEndDate,
        subscriptionType:     'trial',
        subscriptionStartDate: trialStartDate,
        subscriptionEndDate:  trialEndDate,
        approvedAt:           trialStartDate,
        rejectionReason:      '',
      },
      { new: true }
    ).select('-adminPasswordHash');
    if (!hotel) return res.status(404).json({ message: 'Hotel not found' });
    await invalidateStatusCache(req.params.id);
    logAuditRaw({ hotelId: req.params.id, actorRole: 'superadmin', action: 'hotel.trial_started', targetType: 'hotel', targetId: req.params.id, metadata: { days, trialEndDate: trialEndDate.toISOString() }, ip: req.ip });
    return res.json({
      message: `${hotel.hotelName} trial started for ${days} days (until ${trialEndDate.toLocaleDateString('en-IN')})`,
      hotel,
    });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// PUT /api/superadmin/hotels/:id/extend-trial — add days to current trial end
router.put('/hotels/:id/extend-trial', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid hotel ID' });
    const addDays = Math.max(1, Math.min(365, parseInt(req.body.days) || 7));

    const hotel = await Hotel.findById(req.params.id);
    if (!hotel) return res.status(404).json({ message: 'Hotel not found' });

    const base = hotel.subscriptionEndDate && hotel.subscriptionEndDate > new Date()
      ? hotel.subscriptionEndDate
      : (hotel.trialEndDate && hotel.trialEndDate > new Date() ? hotel.trialEndDate : new Date());

    const newEnd = new Date(base);
    newEnd.setDate(newEnd.getDate() + addDays);

    const updated = await Hotel.findByIdAndUpdate(
      req.params.id,
      {
        trialEndDate:       newEnd,
        subscriptionEndDate: newEnd,
        status:             'trial',
        subscriptionType:   'trial',
      },
      { new: true }
    ).select('-adminPasswordHash');
    if (!updated) return res.status(404).json({ message: 'Hotel not found' });
    await invalidateStatusCache(req.params.id);
    logAuditRaw({ hotelId: req.params.id, actorRole: 'superadmin', action: 'hotel.trial_extended', targetType: 'hotel', targetId: req.params.id, metadata: { addDays, newEnd: newEnd.toISOString() }, ip: req.ip });
    return res.json({
      message: `Trial extended by ${addDays} days (until ${newEnd.toLocaleDateString('en-IN')})`,
      hotel: updated,
    });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// PUT /api/superadmin/hotels/:id/plan — convert to paid subscription
router.put('/hotels/:id/plan', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid hotel ID' });
    const { plan, durationDays } = req.body;
    const validPlans = ['starter', 'professional', 'enterprise'];
    if (!validPlans.includes(plan)) return res.status(400).json({ message: 'plan must be starter, professional, or enterprise' });
    const days = Math.max(1, Math.min(730, parseInt(durationDays) || 30));

    const subscriptionStartDate = new Date();
    const subscriptionEndDate   = new Date();
    subscriptionEndDate.setDate(subscriptionEndDate.getDate() + days);

    const hotel = await Hotel.findByIdAndUpdate(
      req.params.id,
      {
        status:               'active',
        subscriptionType:     plan,
        subscriptionStartDate,
        subscriptionEndDate,
        subscriptionPlan:     plan,
        planStartDate:        subscriptionStartDate,
        planExpiryDate:       subscriptionEndDate,
        rejectionReason:      '',
      },
      { new: true }
    ).select('-adminPasswordHash');
    if (!hotel) return res.status(404).json({ message: 'Hotel not found' });
    await invalidateStatusCache(req.params.id);
    logAuditRaw({ hotelId: req.params.id, actorRole: 'superadmin', action: 'hotel.plan_updated', targetType: 'hotel', targetId: req.params.id, metadata: { plan, days, subscriptionEndDate: subscriptionEndDate.toISOString() }, ip: req.ip });
    return res.json({
      message: `${hotel.hotelName} converted to ${plan} plan (${days} days, until ${subscriptionEndDate.toLocaleDateString('en-IN')})`,
      hotel,
    });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// PUT /api/superadmin/hotels/:id/features — update feature flags
router.put('/hotels/:id/features', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid hotel ID' });
    // Boolean flags — set directly
    const boolFlags = [
      'payment', 'reservations', 'customerChat', 'qrOrdering', 'expenses', 'reports',
      'tables', 'ingredients', 'waste', 'aggregator',
      // v1.1 flags
      'tableSessions', 'customerDatabase', 'loyaltyProgram', 'birthdayOffers',
      'whatsappNotifications', 'smsNotifications', 'digitalReceipts',
      'customerOrderHistory', 'marketingCampaigns',
      // v1.2 flags
      'shift', 'kiosk', 'ai',
      // Phase 5 · Batch 7 (P4-SA-06): module flags that nothing could switch before
      'supplyChain', 'tally', 'multiBranch',
    ];
    // String-enum flags — validate allowed values
    const enumFlags: Record<string, string[]> = {
      customerIdentification: ['disabled', 'name_only', 'name_mobile'],
    };

    const update: any = {};
    for (const key of boolFlags) {
      if (req.body[key] !== undefined) {
        update[`features.${key}`] = Boolean(req.body[key]);
      }
    }
    for (const [key, allowed] of Object.entries(enumFlags)) {
      if (req.body[key] !== undefined) {
        if (!allowed.includes(req.body[key])) {
          return res.status(400).json({ message: `Invalid value for ${key}. Allowed: ${allowed.join(', ')}` });
        }
        update[`features.${key}`] = req.body[key];
      }
    }

    if (Object.keys(update).length === 0) return res.status(400).json({ message: 'No valid feature flags provided' });

    const hotel = await Hotel.findByIdAndUpdate(req.params.id, { $set: update }, { new: true }).select('-adminPasswordHash');
    if (!hotel) return res.status(404).json({ message: 'Hotel not found' });
    await invalidateStatusCache(req.params.id);
    logAuditRaw({ action: 'superadmin.hotel.features_updated', actorRole: 'superadmin', hotelId: req.params.id, targetType: 'hotel', targetId: req.params.id, metadata: update });
    return res.json({ message: 'Feature flags updated', features: hotel.features });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// ── SaaS Billing — Super Admin endpoints ─────────────────────────────────────

// GET /api/superadmin/saas/subscriptions — list all hotel subscriptions with SaaS billing info
router.get('/saas/subscriptions', superAdminAuth, async (req: Request, res: Response) => {
  try {
    const page  = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 25));
    const skip  = (page - 1) * limit;
    const statusFilter = req.query.status as string | undefined;
    const filter: any = {};
    if (statusFilter) filter.status = statusFilter;

    const [hotels, total] = await Promise.all([
      Hotel.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .select('hotelName ownerName phone city status subscriptionType subscriptionPlan subscriptionEndDate saasAnnualPrice rzpSubscriptionId rzpSubscriptionStatus rzpNextBillingAt printerEntitlementGranted printerEntitlementFulfilledAt printerEntitlementSkipped')
        .lean(),
      Hotel.countDocuments(filter),
    ]);

    return res.json({
      hotels,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// GET /api/superadmin/saas/printer-queue — hotels with granted but unfulfilled printer entitlement
router.get('/saas/printer-queue', superAdminAuth, async (_req: Request, res: Response) => {
  try {
    const hotels = await Hotel.find({
      printerEntitlementGranted:     true,
      printerEntitlementFulfilledAt: null,
      printerEntitlementSkipped:     false,
    })
      .select('hotelName ownerName phone city address printerEntitlementGranted printerEntitlementFulfilledAt subscriptionStartDate')
      .sort({ subscriptionStartDate: 1 })
      .lean();

    return res.json({ printerQueue: hotels, count: hotels.length });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// GET /api/superadmin/saas/standard-price — the yearly price new hotels subscribe at
router.get('/saas/standard-price', superAdminAuth, async (_req: Request, res: Response) => {
  try {
    const { annualPrice, source } = await getStandardPricing();
    return res.json({ annualPrice, source });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// PUT /api/superadmin/saas/standard-price — set it. Creates a Razorpay plan for the
// new price; new subscriptions use it. Existing subscribers keep their current price.
router.put('/saas/standard-price', superAdminAuth, async (req: Request, res: Response) => {
  try {
    const priceNum = Number(req.body?.price);
    if (typeof req.body?.price !== 'number' || !Number.isInteger(priceNum) || priceNum < 1000 || priceNum > 1_000_000) {
      return res.status(400).json({ message: 'price must be a whole number between 1000 and 1000000 (INR)' });
    }
    const before = await getStandardPricing();
    let result;
    try {
      result = await setStandardPrice(priceNum);
    } catch (e) {
      logger.error('[SA] Failed to create Razorpay plan for standard price', { price: priceNum, err: String(e) });
      return res.status(502).json({ message: 'Could not create the plan on Razorpay. Nothing was changed — please try again.' });
    }
    // Hotel audit log needs a hotel; this is a platform setting, so it goes to the server log.
    logger.info('[SA] standard SaaS price set', {
      previous: before.annualPrice, price: priceNum, planId: result.planId, planCreated: result.created,
    });
    return res.json({
      message: `Standard price set to ₹${priceNum.toLocaleString('en-IN')}/year. New subscriptions use it from now; existing subscribers keep their current price.`,
      annualPrice: priceNum,
      source: 'superadmin',
    });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// PUT /api/superadmin/hotels/:id/saas-price — set/clear custom annual price per hotel
// Setting a price: creates a Razorpay Plan for this price (if not already on same price),
//   stores plan_id and price on hotel, and if the hotel has an active sub, updates it for next cycle.
// Clearing (price: null): removes custom price, hotel reverts to the standard price next renewal.
router.put('/hotels/:id/saas-price', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid hotel ID' });

    const hotel = await Hotel.findById(req.params.id)
      .select('saasAnnualPrice rzpCustomPlanId rzpSubscriptionId rzpSubscriptionStatus hotelName');
    if (!hotel) return res.status(404).json({ message: 'Hotel not found' });

    const { price } = req.body; // null to clear; number (INR) to set

    if (price === null || price === undefined) {
      // Clear custom price — revert to standard plan next renewal
      const wasCustom = !!hotel.saasAnnualPrice;
      const standard  = await getStandardPricing();
      await Hotel.findByIdAndUpdate(req.params.id, {
        saasAnnualPrice:   null,
        rzpCustomPlanId:   '',
      });
      // Update active subscription to standard plan for next cycle
      if (wasCustom && hotel.rzpSubscriptionId && hotel.rzpSubscriptionStatus === 'active') {
        const standardPlanId = standard.planId;
        if (standardPlanId) {
          try {
            await updateSubscriptionPlan(hotel.rzpSubscriptionId, standardPlanId);
          } catch (e) {
            logger.warn('[SA] Failed to update Razorpay sub to standard plan', { hotelId: req.params.id, err: String(e) });
          }
        }
      }
      logAuditRaw({ actorRole: 'superadmin', action: 'hotel.saas_price_cleared', hotelId: req.params.id, targetType: 'hotel', targetId: req.params.id, metadata: { previous: hotel.saasAnnualPrice } });
      return res.json({
        message: `Custom price cleared. Hotel reverts to the standard ₹${standard.annualPrice.toLocaleString('en-IN')}/year from next renewal.`,
        effectiveFrom: 'next renewal cycle',
      });
    }

    const priceNum = Number(price);
    if (!Number.isInteger(priceNum) || priceNum < 1000 || priceNum > 1_000_000) {
      return res.status(400).json({ message: 'Price must be a whole number of rupees from 1,000 to 10,00,000.' });
    }

    // Only create a new Razorpay Plan if price differs from current custom price
    let planId = hotel.rzpCustomPlanId;
    if (!planId || hotel.saasAnnualPrice !== priceNum) {
      const label = `DinePOS SaaS — ₹${priceNum}/year (${(hotel as any).hotelName})`;
      try {
        planId = await createRazorpayPlan(priceNum, label);
      } catch (e) {
        logger.error('[SA] Razorpay plan create failed', { hotelId: req.params.id, err: String(e) });
        return res.status(502).json({ message: 'Razorpay could not create a plan for this price, so the price was not saved. Try again in a moment.' });
      }
    }

    await Hotel.findByIdAndUpdate(req.params.id, {
      saasAnnualPrice: priceNum,
      rzpCustomPlanId: planId,
    });

    // Update active subscription to new plan for next billing cycle
    let subscriptionUpdated: boolean | null = null; // null: no active subscription to move
    if (hotel.rzpSubscriptionId && hotel.rzpSubscriptionStatus === 'active') {
      try {
        await updateSubscriptionPlan(hotel.rzpSubscriptionId, planId);
        subscriptionUpdated = true;
      } catch (e) {
        subscriptionUpdated = false;
        logger.warn('[SA] Failed to update Razorpay sub to custom plan — price saved, sub not updated', { hotelId: req.params.id, err: String(e) });
      }
    }

    logAuditRaw({ actorRole: 'superadmin', action: 'hotel.saas_price_set', hotelId: req.params.id, targetType: 'hotel', targetId: req.params.id, metadata: { price: priceNum, planId, subscriptionUpdated } });
    return res.json({
      message: subscriptionUpdated === false
        ? `Custom price ₹${priceNum}/year saved, but the active Razorpay subscription could not be moved to it, so the next renewal may still charge the old price. Save the same price again to retry.`
        : `Custom annual price ₹${priceNum} set. Applies from next renewal cycle.`,
      subscriptionUpdated,
      annualPrice: priceNum,
      rzpCustomPlanId: planId,
      effectiveFrom: 'next renewal cycle',
    });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// PUT /api/superadmin/hotels/:id/printer-entitlement — mark printer entitlement fulfilled or skipped
router.put('/hotels/:id/printer-entitlement', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid hotel ID' });

    const { action } = req.body; // 'fulfilled' | 'skipped'
    if (!['fulfilled', 'skipped'].includes(action)) {
      return res.status(400).json({ message: 'action must be "fulfilled" or "skipped"' });
    }

    const hotel = await Hotel.findById(req.params.id).select('printerEntitlementGranted hotelName');
    if (!hotel) return res.status(404).json({ message: 'Hotel not found' });
    if (!(hotel as any).printerEntitlementGranted) {
      return res.status(400).json({ message: 'This hotel has no printer entitlement to fulfil.' });
    }

    const update = action === 'fulfilled'
      ? { printerEntitlementFulfilledAt: new Date(), printerEntitlementSkipped: false }
      : { printerEntitlementSkipped: true };

    await Hotel.findByIdAndUpdate(req.params.id, update);
    logAuditRaw({ actorRole: 'superadmin', action: `hotel.printer_entitlement_${action}`, hotelId: req.params.id, targetType: 'hotel', targetId: req.params.id, metadata: { action } });
    return res.json({
      message: action === 'fulfilled'
        ? '2 printers marked as shipped to hotel.'
        : 'Printer entitlement marked as not applicable.',
    });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// GET /api/superadmin/hotels/:id/subscriptions — billing history for one hotel
router.get('/hotels/:id/subscriptions', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid hotel ID' });
    const records = await Subscription.find({ hotelId: new mongoose.Types.ObjectId(req.params.id) })
      .sort({ createdAt: -1 })
      .lean();
    return res.json({ subscriptions: records });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// ── Stats ─────────────────────────────────────────────────────────────────────

router.get('/stats', superAdminAuth, async (_req: Request, res: Response) => {
  try {
    const { start: todayStart, end: todayEnd } = todayRange();   // P4-RPT-11: hotel day (IST), not the server clock

    const [total, pending, trial, active, expired, suspended, rejected, resetRequests, todayRegistrations] = await Promise.all([
      Hotel.countDocuments(),
      Hotel.countDocuments({ status: 'pending' }),
      Hotel.countDocuments({ status: 'trial' }),
      Hotel.countDocuments({ status: 'active' }),
      Hotel.countDocuments({ status: 'expired' }),
      Hotel.countDocuments({ status: 'suspended' }),
      Hotel.countDocuments({ status: 'rejected' }),
      Hotel.countDocuments({ resetRequested: true }),
      Hotel.countDocuments({ createdAt: { $gte: todayStart, $lte: todayEnd } }),
    ]);

    return res.json({ total, pending, trial, active, expired, suspended, rejected, resetRequests, todayRegistrations });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// ── Revenue ───────────────────────────────────────────────────────────────────

router.get('/branch-revenue', superAdminAuth, async (req: Request, res: Response) => {
  try {
    // P4-RPT-11: hotel day (IST), not the server clock (the default day too: it was the UTC date)
    const dateStr = (req.query.date as string) || todayBusinessDate();
    const start = dayStartOf(dateStr);
    const end   = dayEndOf(dateStr);

    const activeHotels = await Hotel.find({ status: { $in: ['active', 'trial'] } }).select('_id hotelName city').lean();
    const revenueByHotel = await Order.aggregate([
      { $match: { status: { $ne: 'cancelled' }, ...PAID_ORDER, createdAt: { $gte: start, $lte: end } } },
      { $group: { _id: '$hotelId', revenue: { $sum: SALE_VALUE }, orders: { $sum: 1 }, avgOrder: { $avg: SALE_VALUE } } },
    ]);
    const revenueMap = new Map(revenueByHotel.map((r: any) => [r._id.toString(), r]));
    const branches = activeHotels.map((h: any) => {
      const r = revenueMap.get(h._id.toString());
      return { hotelId: h._id, hotelName: h.hotelName, city: h.city || '', revenue: r?.revenue || 0, orders: r?.orders || 0, avgOrder: r?.avgOrder || 0 };
    }).sort((a: any, b: any) => b.revenue - a.revenue);
    const totalRevenue = branches.reduce((s: number, b: any) => s + b.revenue, 0);
    const totalOrders  = branches.reduce((s: number, b: any) => s + b.orders, 0);

    res.json({ date: dateStr, totalRevenue, totalOrders, branches });
  } catch (error) { sendError(res, 500, 'Server error', error); }
});

// ── Analytics ─────────────────────────────────────────────────────────────────

router.get('/analytics', superAdminAuth, async (req: Request, res: Response) => {
  try {
    const hotelId = req.query.hotelId as string;
    const { start: todayStart, end: todayEnd } = todayRange();   // P4-RPT-11: hotel day (IST), not the server clock

    const matchFilter: any = { status: { $ne: 'cancelled' }, ...PAID_ORDER, createdAt: { $gte: todayStart, $lte: todayEnd } };
    if (hotelId) {
      const mongoose = await import('mongoose');
      if (mongoose.default.Types.ObjectId.isValid(hotelId)) {
        matchFilter.hotelId = new mongoose.default.Types.ObjectId(hotelId);
      }
    }

    const [orderStats, deviceStats] = await Promise.all([
      Order.aggregate([
        { $match: matchFilter },
        { $group: { _id: '$hotelId', ordersToday: { $sum: 1 }, revenueToday: { $sum: SALE_VALUE } } },
      ]),
      Device.aggregate([
        // L-3: $match before $group so the query hits the hotelId index
        // rather than full-scanning every device document in the collection.
        ...(matchFilter.hotelId ? [{ $match: { hotelId: matchFilter.hotelId } }] : []),
        { $group: { _id: '$hotelId', deviceCount: { $sum: 1 }, lastSeen: { $max: '$lastSeen' } } },
      ]),
    ]);

    const statsMap: Record<string, any> = {};
    for (const s of orderStats) {
      statsMap[s._id.toString()] = { ordersToday: s.ordersToday, revenueToday: s.revenueToday };
    }
    for (const d of deviceStats) {
      const key = d._id?.toString();
      if (key) {
        statsMap[key] = { ...(statsMap[key] || {}), deviceCount: d.deviceCount, lastSeen: d.lastSeen };
      }
    }

    return res.json({ analytics: statsMap, generatedAt: new Date() });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// ── Devices ───────────────────────────────────────────────────────────────────

router.get('/devices', superAdminAuth, async (req: Request, res: Response) => {
  try {
    const { hotelId } = req.query;
    const filter: any = {};
    if (hotelId) {
      if (!isValidId(String(hotelId))) return res.status(400).json({ message: 'Invalid hotelId' });
      filter.hotelId = new mongoose.Types.ObjectId(String(hotelId));
    }
    const devices = await Device.find(filter)
      .populate('hotelId', 'hotelName')
      .sort({ lastSeen: -1 })
      .limit(500)
      .lean();
    return res.json(devices);
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// ── Notifications ─────────────────────────────────────────────────────────────

router.get('/notifications', superAdminAuth, async (_req: Request, res: Response) => {
  try {
    const now = new Date();
    const notifications = await Notification.find({
      isActive: true,
      $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
    }).sort({ createdAt: -1 }).limit(50).lean();
    return res.json(notifications);
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

const ALLOWED_NOTIFICATION_TYPES = ['info', 'warning', 'maintenance', 'update', 'success'];

router.post('/notifications', superAdminAuth, async (req: Request, res: Response) => {
  try {
    const { title, message, type, targetHotels, expiresInDays } = req.body;
    if (!title?.trim() || !message?.trim()) return res.status(400).json({ message: 'Title and message required' });
    if (type && !ALLOWED_NOTIFICATION_TYPES.includes(String(type))) {
      return res.status(400).json({ message: `Invalid notification type. Allowed: ${ALLOWED_NOTIFICATION_TYPES.join(', ')}` });
    }

    let expiresAt: Date | null = null;
    if (expiresInDays && expiresInDays > 0) {
      expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + expiresInDays);
    }

    const notification = await Notification.create({
      title:        title.trim(),
      message:      message.trim(),
      type:         type || 'info',
      targetHotels: Array.isArray(targetHotels) ? targetHotels : [],
      expiresAt,
      createdBy:    'superadmin',
    });
    logAuditRaw({ hotelId: 'superadmin', actorRole: 'superadmin', action: 'notification.created', targetType: 'notification', targetId: String((notification as any)._id), metadata: { title: title.trim(), type: type || 'info' } });

    // Real-time delivery via Socket.IO
    const notifPayload = {
      notification: {
        _id:       (notification as any)._id,
        title:     notification.title,
        message:   notification.message,
        type:      notification.type,
        createdAt: (notification as any).createdAt,
        isRead:    false,
      },
    };
    const targets = notification.targetHotels as any[];
    if (targets.length === 0) {
      io.emit('new_broadcast', notifPayload);
    } else {
      for (const hId of targets) {
        io.to(`hotel_${String(hId)}`).emit('new_broadcast', notifPayload);
      }
    }

    return res.status(201).json({ message: 'Notification broadcast sent', notification });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

router.delete('/notifications/:id', superAdminAuth, async (req: Request, res: Response) => {
  try {
    const notif = await Notification.findByIdAndUpdate(req.params.id, { isActive: false }, { new: false });
    if (!notif) return res.status(404).json({ message: 'Notification not found' });
    logAuditRaw({ hotelId: 'superadmin', actorRole: 'superadmin', action: 'notification.deactivated', targetType: 'notification', targetId: req.params.id });
    return res.json({ message: 'Notification deactivated' });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// ── Remote Config (super admin management) ─────────────────────────────────────

router.get('/remote-config', superAdminAuth, async (_req: Request, res: Response) => {
  try {
    const config = await RemoteConfig.findOne().lean()
      ?? (await RemoteConfig.create({})).toObject();
    return res.json(config);
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

router.put('/remote-config', superAdminAuth, async (req: Request, res: Response) => {
  try {
    const allowed = [
      'maintenanceMode', 'maintenanceMessage', 'minimumAppVersion', 'minimumAppVersionIos',
      'forceUpdate', 'forceUpdateMessage', 'trialDays', 'paymentEnabled',
      'broadcastMessage', 'broadcastMessageType',
    ];
    const update: any = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) update[key] = req.body[key];
    }
    // Validate minimumAppVersion (semver-like: digits.digits.digits)
    const semverRe = /^\d+\.\d+\.\d+$/;
    for (const vKey of ['minimumAppVersion', 'minimumAppVersionIos'] as const) {
      if (update[vKey] !== undefined && update[vKey] !== '' && !semverRe.test(String(update[vKey]))) {
        return res.status(400).json({ message: `${vKey} must be in semver format (e.g. 1.0.0)` });
      }
    }
    // Strict boolean validation — reject string representations ("true", "false", "0", etc.)
    for (const bKey of ['maintenanceMode', 'forceUpdate', 'paymentEnabled'] as const) {
      if (update[bKey] !== undefined) {
        if (typeof update[bKey] !== 'boolean') {
          return res.status(400).json({
            message: `${bKey} must be a boolean (true or false), received: ${JSON.stringify(update[bKey])}`,
          });
        }
      }
    }
    // Validate trialDays — must be an integer (reject strings, floats, NaN)
    if (update.trialDays !== undefined) {
      if (typeof update.trialDays !== 'number' || !Number.isInteger(update.trialDays)) {
        return res.status(400).json({ message: 'trialDays must be an integer' });
      }
      if (update.trialDays < 1 || update.trialDays > 365) {
        return res.status(400).json({ message: 'trialDays must be a number between 1 and 365' });
      }
      // update.trialDays is already a validated integer — no coercion needed
    }
    let config = await RemoteConfig.findOneAndUpdate({}, { $set: update }, { new: true, upsert: true });
    logAuditRaw({ hotelId: 'superadmin', actorRole: 'superadmin', action: 'remote_config.updated', targetType: 'remote_config', targetId: String((config as any)?._id ?? 'singleton'), metadata: update });

    if (update.maintenanceMode !== undefined) {
      invalidateMaintenanceCache();
      io.emit('maintenance_update', {
        active:  Boolean(update.maintenanceMode),
        message: String(update.maintenanceMessage ?? (config as any)?.maintenanceMessage ?? ''),
      });
    }

    return res.json({ message: 'Remote config updated', config });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// ── System Health ─────────────────────────────────────────────────────────────

router.get('/health', superAdminAuth, async (_req: Request, res: Response) => {
  try {
    const mongoose = (await import('mongoose')).default;
    const mongoState = mongoose.connection.readyState;
    const mongoStatus = mongoState === 1 ? 'connected' : mongoState === 2 ? 'connecting' : 'disconnected';

    const [totalHotels, totalOrders, totalDevices] = await Promise.all([
      Hotel.countDocuments(),
      Order.countDocuments(),
      Device.countDocuments(),
    ]);

    const onlineDeviceCutoff = new Date(Date.now() - 5 * 60 * 1000);
    const onlineDevices = await Device.countDocuments({ lastSeen: { $gte: onlineDeviceCutoff } });

    // CPU info
    const cpus      = os.cpus();
    const [l1, l5, l15] = os.loadavg();
    const cpuUsage  = Math.min(100, Math.round((l1 / (cpus.length || 1)) * 100));

    // Disk info (Node 19+, graceful fallback)
    let disk: { usedGB: number; totalGB: number; percentage: number } | null = null;
    try {
      const fs  = await import('fs');
      const st  = (fs as any).statfsSync?.('/');
      if (st) {
        const total = st.blocks  * st.bsize;
        const free  = st.bfree   * st.bsize;
        disk = {
          totalGB:    Math.round(total / 1_073_741_824 * 10) / 10,
          usedGB:     Math.round((total - free) / 1_073_741_824 * 10) / 10,
          percentage: Math.round(((total - free) / total) * 100),
        };
      }
    } catch { /* not available on this Node version */ }

    return res.json({
      status:       'ok',
      mongo:        mongoStatus,
      api:          'ok',
      totalHotels,
      totalOrders,
      totalDevices,
      onlineDevices,
      cpu: {
        cores:        cpus.length,
        model:        cpus[0]?.model ?? 'unknown',
        usagePercent: cpuUsage,
        loadAvg1m:    Math.round(l1  * 100) / 100,
        loadAvg5m:    Math.round(l5  * 100) / 100,
        loadAvg15m:   Math.round(l15 * 100) / 100,
      },
      disk,
      serviceInfo: {
        version:     process.env.npm_package_version || '1.0.0',
        nodeVersion: process.version,
        environment: process.env.NODE_ENV || 'production',
        apiVersion:  'v1',
      },
      checkedAt: new Date(),
    });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// ── Super Admin Dashboard ─────────────────────────────────────────────────────
//
// GET /api/superadmin/dashboard
// Single-call endpoint that assembles every Row 1-4 widget in parallel.
// All DB queries run concurrently; slowest query sets the response time.
//
router.get('/dashboard', superAdminAuth, async (_req: Request, res: Response) => {
  try {
    const now          = new Date();
    const todayStart   = todayRange(undefined, now).start;   // P4-RPT-11: hotel day (IST), not the server clock
    const monthStart   = startOfBusinessMonth(undefined, 0, now);
    const in7Days      = new Date(now.getTime() + 7  * 86_400_000);
    const in14Days     = new Date(now.getTime() + 14 * 86_400_000);
    const onlineCutoff = new Date(now.getTime() - 5  * 60_000);   // 5-min heartbeat window

    const [
      hotelCounts,
      todayRev,
      monthRev,
      totalDevices,
      onlineDevices,
      churnRisk,
      openTickets,
      latestRegistrations,
      pendingRenewals,
      recentTickets,
      appVersionAgg,
      remoteConfig,
      mongoState,
      redisState,
      liveOrderCount,
      activeSessionCount,
    ] = await Promise.all([
      // ── Row 1 ──
      Hotel.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),

      Order.aggregate([
        { $match: { status: { $ne: 'cancelled' }, ...PAID_ORDER, createdAt: { $gte: todayStart } } },
        { $group: { _id: null, total: { $sum: SALE_VALUE } } },
      ]),

      Order.aggregate([
        { $match: { status: { $ne: 'cancelled' }, ...PAID_ORDER, createdAt: { $gte: monthStart } } },
        { $group: { _id: null, total: { $sum: SALE_VALUE } } },
      ]),

      Device.countDocuments({ isActive: true }),
      Device.countDocuments({ isActive: true, lastSeen: { $gte: onlineCutoff } }),

      // ── Row 2 ──
      Hotel.countDocuments({
        status: 'trial',
        trialEndDate: { $gte: now, $lte: in7Days },
      }),

      Ticket.countDocuments({ status: { $in: ['open', 'in-progress'] } }),

      // ── Row 3: latest registrations (all statuses, newest first) ──
      Hotel.find()
        .select('hotelName ownerName phone city state status subscriptionType createdAt approvedAt')
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),

      // ── Row 3: pending renewals (trial/active ending in 14 days) ──
      Hotel.find({
        status: { $in: ['trial', 'active'] },
        $or: [
          { trialEndDate:       { $gte: now, $lte: in14Days } },
          { subscriptionEndDate: { $gte: now, $lte: in14Days } },
          { planExpiryDate:      { $gte: now, $lte: in14Days } },
        ],
      })
        .select('hotelName ownerName phone status subscriptionType trialEndDate subscriptionEndDate planExpiryDate')
        .sort({ trialEndDate: 1, subscriptionEndDate: 1 })
        .limit(20)
        .lean(),

      // ── Row 4: recent open tickets ──
      Ticket.find({ status: { $in: ['open', 'in-progress'] } })
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),

      // ── Row 4: app version distribution ──
      Device.aggregate([
        { $match: { isActive: true, appVersion: { $ne: '' } } },
        { $group: { _id: '$appVersion', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]),

      RemoteConfig.findOne().select('minimumAppVersion forceUpdate').lean(),

      // ── System health ──
      Promise.resolve(mongoose.connection.readyState),
      redisHealthCheck(),

      // ── Live monitoring counts (fail-safe: return null on error) ──
      Order.countDocuments({ status: { $in: ['pending', 'preparing', 'ready', 'served'] } }).catch(() => null as number | null),
      TableSession.countDocuments({ status: 'open' }).catch(() => null as number | null),
    ]);

    // Build hotel status map
    const sc: Record<string, number> = {};
    for (const row of hotelCounts as any[]) sc[row._id] = row.count;

    // App version distribution
    const totalVersioned = (appVersionAgg as any[]).reduce((s: number, v: any) => s + v.count, 0);
    const latestVersion  = (remoteConfig as any)?.minimumAppVersion || '';
    const versionDist    = (appVersionAgg as any[]).map((v: any) => ({
      version:    v._id || 'unknown',
      count:      v.count,
      percentage: totalVersioned > 0 ? Math.round((v.count / totalVersioned) * 100) : 0,
      isLatest:   latestVersion ? v._id === latestVersion : false,
    }));
    const outdatedDeviceCount = latestVersion
      ? (appVersionAgg as any[]).filter((v: any) => v._id && v._id !== latestVersion).reduce((s: number, v: any) => s + v.count, 0)
      : 0;

    // Memory stats
    const mem = process.memoryUsage();

    return res.json({
      // Row 1
      hotelStats: {
        total:     Object.values(sc).reduce((s, n) => s + n, 0),
        pending:   sc.pending   || 0,
        trial:     sc.trial     || 0,
        active:    sc.active    || 0,
        expired:   sc.expired   || 0,
        suspended: sc.suspended || 0,
        rejected:  sc.rejected  || 0,
      },
      devices: { total: totalDevices, online: onlineDevices },

      // Row 2
      todayRevenue:   (todayRev as any[])[0]?.total  || 0,
      monthlyRevenue: (monthRev as any[])[0]?.total  || 0,
      churnRisk,
      openTickets,

      // Row 3
      latestRegistrations,
      pendingRenewals,

      // Row 4
      recentTickets,
      systemHealth: (() => {
        const cpuList   = os.cpus();
        const [dl1, dl5, dl15] = os.loadavg();
        return {
          mongo:  mongoState === 1 ? 'ok' : 'error',
          redis:  redisState,
          api:    'ok',
          memory: {
            usedMB:     Math.round(mem.heapUsed  / 1_048_576),
            totalMB:    Math.round(mem.heapTotal / 1_048_576),
            rssMB:      Math.round(mem.rss       / 1_048_576),
            percentage: Math.round((mem.heapUsed / mem.heapTotal) * 100),
          },
          cpu: {
            cores:        cpuList.length,
            usagePercent: Math.min(100, Math.round((dl1 / (cpuList.length || 1)) * 100)),
            loadAvg1m:    Math.round(dl1  * 100) / 100,
            loadAvg5m:    Math.round(dl5  * 100) / 100,
            loadAvg15m:   Math.round(dl15 * 100) / 100,
          },
          uptimeSeconds:  Math.round(process.uptime()),
          loadAvg:        dl1,
          socketClients:  io.engine.clientsCount,
          liveOrders:     liveOrderCount,
          activeSessions: activeSessionCount,
        };
      })(),
      appVersions: {
        latestVersion,
        webVersion:          process.env.npm_package_version || '1.0.0',
        forceUpdateEnabled:  (remoteConfig as any)?.forceUpdate || false,
        totalDevices,
        outdatedDeviceCount,
        distribution: versionDist,
      },

      generatedAt: now,
    });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// ── Subscription Revenue ───────────────────────────────────────────────────────
//
// GET /api/superadmin/dashboard/subscription-revenue
// MRR, ARR, and expected renewal revenue derived from active hotel plans.
//
router.get('/dashboard/subscription-revenue', superAdminAuth, async (_req: Request, res: Response) => {
  try {
    const now         = new Date();
    const in30Days    = new Date(now.getTime() + 30 * 86_400_000);

    const [planAgg, renewingHotels, recentSubs] = await Promise.all([
      // Active/trial hotels by subscription type
      Hotel.aggregate([
        { $match: { status: { $in: ['active', 'trial'] } } },
        { $group: { _id: '$subscriptionType', count: { $sum: 1 } } },
      ]),

      // Hotels whose subscription renews within 30 days
      Hotel.find({
        status: { $in: ['active', 'trial'] },
        $or: [
          { trialEndDate:       { $gte: now, $lte: in30Days } },
          { subscriptionEndDate: { $gte: now, $lte: in30Days } },
          { planExpiryDate:      { $gte: now, $lte: in30Days } },
        ],
      }).select('hotelName subscriptionType trialEndDate subscriptionEndDate').lean(),

      // Last 5 paid subscription records for "recent payments" display
      Subscription.find({ status: 'active' })
        .sort({ createdAt: -1 })
        .limit(5)
        .lean(),
    ]);

    let mrr = 0;
    const breakdown: { plan: string; count: number; monthlyPrice: number; contribution: number }[] = [];

    for (const row of planAgg as any[]) {
      const plan  = row._id || 'trial';
      const price = getPriceForPlan(plan);
      const contrib = price * row.count;
      mrr += contrib;
      breakdown.push({ plan, count: row.count, monthlyPrice: price, contribution: contrib });
    }

    const expectedRenewalRevenue = (renewingHotels as any[]).reduce((sum, h) => {
      return sum + getPriceForPlan(h.subscriptionType);
    }, 0);

    return res.json({
      mrr,
      arr:                    mrr * 12,
      expectedRenewalRevenue,
      renewingCount:          renewingHotels.length,
      breakdown:              breakdown.sort((a, b) => b.contribution - a.contribution),
      recentSubscriptions:    recentSubs,
    });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// ── Hotel Growth ──────────────────────────────────────────────────────────────
//
// GET /api/superadmin/dashboard/hotel-growth?period=7d|30d|12m
// Time-bucketed hotel registration counts for the growth graph.
//
router.get('/dashboard/hotel-growth', superAdminAuth, async (req: Request, res: Response) => {
  try {
    const period = (['7d', '30d', '12m'].includes(req.query.period as string)
      ? req.query.period as string
      : '30d');

    const now = new Date();
    let startDate: Date;
    let groupId: Record<string, any>;

    if (period === '7d') {
      startDate = new Date(now.getTime() - 7 * 86_400_000);
      groupId   = { year: { $year: { date: '$createdAt', timezone: DEFAULT_TZ } }, month: { $month: { date: '$createdAt', timezone: DEFAULT_TZ } }, day: { $dayOfMonth: { date: '$createdAt', timezone: DEFAULT_TZ } } };
    } else if (period === '30d') {
      startDate = new Date(now.getTime() - 30 * 86_400_000);
      groupId   = { year: { $year: { date: '$createdAt', timezone: DEFAULT_TZ } }, month: { $month: { date: '$createdAt', timezone: DEFAULT_TZ } }, day: { $dayOfMonth: { date: '$createdAt', timezone: DEFAULT_TZ } } };
    } else {
      // 12 months
      startDate = startOfBusinessMonth(undefined, -12, now);   // P4-RPT-11: hotel day (IST), not the server clock
      groupId   = { year: { $year: { date: '$createdAt', timezone: DEFAULT_TZ } }, month: { $month: { date: '$createdAt', timezone: DEFAULT_TZ } } };
    }

    const data = await Hotel.aggregate([
      { $match: { createdAt: { $gte: startDate } } },
      {
        $group: {
          _id:      groupId,
          total:    { $sum: 1 },
          approved: { $sum: { $cond: [{ $ne: ['$status', 'pending'] }, 1, 0] } },
          trial:    { $sum: { $cond: [{ $eq: ['$status', 'trial'] }, 1, 0] } },
          active:   { $sum: { $cond: [{ $eq: ['$status', 'active'] }, 1, 0] } },
        },
      },
      { $sort: { '_id.year': 1, '_id.month': 1, '_id.day': 1 } },
    ]);

    const totalInPeriod = (data as any[]).reduce((s, d) => s + d.total, 0);

    return res.json({ period, data, totalInPeriod });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// ── Failed Payments ───────────────────────────────────────────────────────────
//
// GET /api/superadmin/dashboard/failed-payments
// Counts from the Subscription model + overdue active hotels.
//
router.get('/dashboard/failed-payments', superAdminAuth, async (_req: Request, res: Response) => {
  try {
    const now = new Date();

    const [pending, failed, overdue, recent] = await Promise.all([
      Subscription.countDocuments({ status: 'pending' }),
      Subscription.countDocuments({ status: 'expired' }),

      // Overdue: paid-plan hotels whose subscription end date has passed
      Hotel.countDocuments({
        status: 'active',
        subscriptionType: { $in: ['starter', 'professional', 'enterprise'] },
        $or: [
          { subscriptionEndDate: { $lt: now } },
          { planExpiryDate:       { $lt: now } },
        ],
      }),

      // Last 10 failed/pending subscriptions for detail view
      Subscription.find({ status: { $in: ['pending', 'expired', 'cancelled'] } })
        .sort({ updatedAt: -1 })
        .limit(10)
        .lean(),
    ]);

    return res.json({
      pending,
      failed,
      overdue,
      total:  pending + failed + overdue,
      recent,
    });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// ── Device Licensing ──────────────────────────────────────────────────────────
//
// GET /api/superadmin/dashboard/device-licensing
// Platform-wide device slot usage grouped by subscription plan.
//
router.get('/dashboard/device-licensing', superAdminAuth, async (_req: Request, res: Response) => {
  try {
    const [totalDevices, activeDevices, blockedDevices, planAgg, deviceVersionAgg] = await Promise.all([
      Device.countDocuments(),
      Device.countDocuments({ isActive: true }),
      Device.countDocuments({ isActive: false }),

      // Hotels by plan (to compute total allowed slots)
      Hotel.aggregate([
        { $match: { status: { $in: ['active', 'trial'] } } },
        { $group: { _id: '$subscriptionType', hotelCount: { $sum: 1 } } },
      ]),

      // Active devices per plan (via hotel join)
      Device.aggregate([
        { $match: { isActive: true } },
        {
          $lookup: {
            from:         'hotels',
            localField:   'hotelId',
            foreignField: '_id',
            as:           'hotel',
          },
        },
        { $unwind: { path: '$hotel', preserveNullAndEmptyArrays: true } },
        { $group: { _id: '$hotel.subscriptionType', activeCount: { $sum: 1 } } },
      ]),
    ]);

    const activeByPlan: Record<string, number> = {};
    for (const row of deviceVersionAgg as any[]) activeByPlan[row._id || 'unknown'] = row.activeCount;

    const byPlan = (planAgg as any[]).map((row: any) => {
      const plan          = row._id || 'trial';
      const allowedPerHotel = getDeviceLimitForPlan(plan);
      return {
        plan,
        allowedPerHotel,
        hotelCount:    row.hotelCount,
        totalAllowed:  allowedPerHotel * row.hotelCount,
        activeDevices: activeByPlan[plan] || 0,
      };
    });

    return res.json({
      total:   totalDevices,
      active:  activeDevices,
      blocked: blockedDevices,
      byPlan:  byPlan.sort((a, b) => b.activeDevices - a.activeDevices),
    });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// ── Top Hotels ────────────────────────────────────────────────────────────────
//
// GET /api/superadmin/dashboard/top-hotels?by=revenue|orders|activity&period=today|week|month&limit=10
// Leaderboard for the three "Top Hotels" tabs.
//
router.get('/dashboard/top-hotels', superAdminAuth, async (req: Request, res: Response) => {
  try {
    const by     = (['revenue', 'orders', 'activity'].includes(req.query.by as string) ? req.query.by as string : 'revenue');
    const period = (['today', 'week', 'month'].includes(req.query.period as string)    ? req.query.period as string : 'today');
    const limit  = Math.min(50, Math.max(1, parseInt(req.query.limit as string) || 10));

    const now = new Date();
    let startDate: Date;
    if (period === 'today') {
      startDate = todayRange(undefined, now).start;   // P4-RPT-11: hotel day (IST), not the server clock
    } else if (period === 'week') {
      startDate = new Date(now.getTime() - 7 * 86_400_000);
    } else {
      startDate = startOfBusinessMonth(undefined, 0, now);
    }

    if (by === 'activity') {
      const results = await Device.aggregate([
        { $match: { isActive: true } },
        { $group: { _id: '$hotelId', lastSeen: { $max: '$lastSeen' }, deviceCount: { $sum: 1 } } },
        { $sort: { lastSeen: -1 } },
        { $limit: limit },
        {
          $lookup: {
            from:         'hotels',
            localField:   '_id',
            foreignField: '_id',
            as:           'hotel',
          },
        },
        { $unwind: '$hotel' },
        {
          $project: {
            hotelId:      '$_id',
            hotelName:    '$hotel.hotelName',
            city:         '$hotel.city',
            plan:         '$hotel.subscriptionType',
            lastSeen:     1,
            deviceCount:  1,
          },
        },
      ]);
      return res.json({ by, period, hotels: results });
    }

    // Revenue or orders — aggregate from Order collection
    const valueExpr = by === 'revenue'
      ? { $sum: SALE_VALUE }
      : { $sum: 1 };

    const results = await Order.aggregate([
      { $match: { status: { $ne: 'cancelled' }, ...PAID_ORDER, createdAt: { $gte: startDate } } },
      { $group: { _id: '$hotelId', value: valueExpr } },
      { $sort: { value: -1 } },
      { $limit: limit },
      {
        $lookup: {
          from:         'hotels',
          localField:   '_id',
          foreignField: '_id',
          as:           'hotel',
        },
      },
      { $unwind: '$hotel' },
      {
        $project: {
          hotelId:   '$_id',
          hotelName: '$hotel.hotelName',
          city:      '$hotel.city',
          plan:      '$hotel.subscriptionType',
          value:     1,
        },
      },
    ]);

    return res.json({ by, period, hotels: results });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// ── Lead CRM ──────────────────────────────────────────────────────────────────

// GET /superadmin/leads/stats — M8 dashboard widgets
router.get('/leads/stats', superAdminAuth, async (_req: Request, res: Response) => {
  try {
    const now   = new Date();
    // P4-RPT-11: hotel day (IST), not the server clock
    const today = todayRange(undefined, now).start;
    const week  = new Date(today.getTime() - 7 * 86_400_000);
    const [ty, tm, td] = todayBusinessDate(undefined).split('-').map(Number);
    const month = startOfBusinessDay(new Date(Date.UTC(ty, tm - 2, td)).toISOString().slice(0, 10));

    const [todayCount, weekCount, monthCount, pendingCount, wonCount, lostCount, totalCount] = await Promise.all([
      Lead.countDocuments({ createdAt: { $gte: today } }),
      Lead.countDocuments({ createdAt: { $gte: week  } }),
      Lead.countDocuments({ createdAt: { $gte: month } }),
      Lead.countDocuments({ status: { $in: ['contacted', 'demo_scheduled'] } }),
      Lead.countDocuments({ status: 'won' }),
      Lead.countDocuments({ status: 'lost' }),
      Lead.countDocuments({}),
    ]);

    const conversionRate = totalCount > 0 ? Math.round((wonCount / totalCount) * 100) : 0;
    return res.json({ todayCount, weekCount, monthCount, pendingCount, wonCount, lostCount, totalCount, conversionRate });
  } catch (err) { return sendError(res, 500, 'Server error', err); }
});

/**
 * Website leads keep the booking-form details (preferred date / time, outlets, what they
 * want to see) on the original Inquiry. Attach them as `demo` so the SA pages can show them.
 */
async function withDemoDetails<T extends { inquiryId?: unknown }>(leads: T[]): Promise<Array<T & { demo?: Record<string, string> }>> {
  const ids = leads.map(l => l.inquiryId).filter((id): id is mongoose.Types.ObjectId => !!id);
  if (ids.length === 0) return leads;
  type DemoFields = { _id: unknown; preferredDate?: string; preferredTime?: string; outlets?: string; notes?: string; message?: string };
  const inquiries: DemoFields[] = await Inquiry.find({ _id: { $in: ids } })
    .select('preferredDate preferredTime outlets notes message')
    .lean()
    .catch(() => []);
  const byId = new Map<string, DemoFields>(inquiries.map(q => [String(q._id), q]));
  return leads.map(l => {
    const q = l.inquiryId ? byId.get(String(l.inquiryId)) : undefined;
    if (!q) return l;
    return {
      ...l,
      demo: {
        preferredDate: q.preferredDate || '',
        preferredTime: q.preferredTime || '',
        outlets:       q.outlets || '',
        notes:         q.notes || q.message || '',
      },
    };
  });
}

// GET /superadmin/leads — paginated + filtered list
router.get('/leads', superAdminAuth, async (req: Request, res: Response) => {
  try {
    const page   = Math.max(1, parseInt(req.query.page  as string) || 1);
    const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 50));
    const filter: Record<string, unknown> = {};

    if (req.query.status && req.query.status !== 'all') filter.status = req.query.status;
    if (req.query.priority && req.query.priority !== 'all') filter.priority = req.query.priority;
    if (req.query.source && req.query.source !== 'all') filter.source = req.query.source;
    if (req.query.assignedTo) filter.assignedTo = req.query.assignedTo;
    if (req.query.search) {
      const s = String(req.query.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { companyName: { $regex: s, $options: 'i' } },
        { ownerName:   { $regex: s, $options: 'i' } },
        { phone:       { $regex: s, $options: 'i' } },
        { email:       { $regex: s, $options: 'i' } },
        { city:        { $regex: s, $options: 'i' } },
      ];
    }

    const [leads, total] = await Promise.all([
      Lead.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Lead.countDocuments(filter),
    ]);

    return res.json({ leads: await withDemoDetails(leads), total, page, limit, pages: Math.ceil(total / limit) });
  } catch (err) { return sendError(res, 500, 'Server error', err); }
});

// GET /superadmin/leads/:id — single lead with timeline
router.get('/leads/:id', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ message: 'Invalid lead ID' });
    const lead = await Lead.findById(req.params.id).lean();
    if (!lead) return res.status(404).json({ message: 'Lead not found' });
    const [withDemo] = await withDemoDetails([lead]);
    return res.json({ lead: withDemo });
  } catch (err) { return sendError(res, 500, 'Server error', err); }
});

// PATCH /superadmin/leads/:id — update status / priority / assignee / notes
router.patch('/leads/:id', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ message: 'Invalid lead ID' });
    const allowed = ['status', 'priority', 'assignedTo', 'notes', 'city', 'state', 'restaurantType', 'businessType'];
    const update: Record<string, unknown> = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) update[key] = req.body[key];
    }
    if (!Object.keys(update).length) return res.status(400).json({ message: 'No valid fields to update' });

    // Add timeline event for status change — Phase 5 · Batch 7 (P4-SA-08): only when the value
    // really changes (the page sends the current status with every save, e.g. notes only)
    const current = await Lead.findById(req.params.id).select('status assignedTo').lean();
    if (!current) return res.status(404).json({ message: 'Lead not found' });
    const statusChanged = !!req.body.status && req.body.status !== (current as any).status;
    const assigneeChanged = !!req.body.assignedTo && String(req.body.assignedTo) !== String((current as any).assignedTo ?? '');
    const timelineEntry = statusChanged
      ? { event: `Status changed to ${req.body.status}`, actor: 'superadmin', createdAt: new Date() }
      : assigneeChanged
        ? { event: `Assigned to ${req.body.assignedTo}`, actor: 'superadmin', createdAt: new Date() }
        : null;

    const lead = await Lead.findByIdAndUpdate(
      req.params.id,
      {
        $set: update,
        ...(timelineEntry ? { $push: { timeline: timelineEntry } } : {}),
      },
      { new: true },
    ).lean();
    if (!lead) return res.status(404).json({ message: 'Lead not found' });
    logAuditRaw({ hotelId: 'superadmin', actorRole: 'superadmin', action: 'lead.updated', targetType: 'lead', targetId: req.params.id, metadata: update });
    return res.json({ lead });
  } catch (err) { return sendError(res, 500, 'Server error', err); }
});

// POST /superadmin/leads/:id/timeline — add manual timeline entry
router.post('/leads/:id/timeline', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ message: 'Invalid lead ID' });
    const { event, note } = req.body;
    if (!event?.trim()) return res.status(400).json({ message: 'Event is required' });

    const lead = await Lead.findByIdAndUpdate(
      req.params.id,
      { $push: { timeline: { event: String(event).trim().slice(0, 200), note: note ? String(note).trim().slice(0, 1000) : undefined, actor: 'superadmin', createdAt: new Date() } } },
      { new: true },
    ).lean();
    if (!lead) return res.status(404).json({ message: 'Lead not found' });
    return res.json({ lead });
  } catch (err) { return sendError(res, 500, 'Server error', err); }
});

// DELETE /superadmin/leads/:id
router.delete('/leads/:id', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ message: 'Invalid lead ID' });
    const lead = await Lead.findByIdAndDelete(req.params.id);
    if (!lead) return res.status(404).json({ message: 'Lead not found' });
    logAuditRaw({ hotelId: 'superadmin', actorRole: 'superadmin', action: 'lead.deleted', targetType: 'lead', targetId: req.params.id });
    return res.json({ message: 'Lead deleted' });
  } catch (err) { return sendError(res, 500, 'Server error', err); }
});

// POST /superadmin/push-token — register SA Expo push token for mobile notifications
router.post('/push-token', superAdminAuth, async (req: Request, res: Response) => {
  try {
    const { pushToken, platform } = req.body;
    if (!pushToken || !Expo.isExpoPushToken(String(pushToken))) {
      return res.status(400).json({ message: 'Valid Expo push token is required' });
    }
    await SADevice.findOneAndUpdate(
      { pushToken: String(pushToken) },
      { pushToken: String(pushToken), platform: platform === 'ios' ? 'ios' : 'android' },
      { upsert: true, new: true },
    );
    return res.json({ message: 'Push token registered' });
  } catch (err) { return sendError(res, 500, 'Server error', err); }
});

// ── Edit Hotel Settings ───────────────────────────────────────────────────────
// PUT /api/superadmin/hotels/:id/settings
// Updates basic hotel registration info (not credentials / status / subscription).

router.put('/hotels/:id/settings', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid hotel ID' });
    const allowed = ['hotelName', 'ownerName', 'phone', 'email', 'address', 'city', 'state', 'pincode', 'businessType'];
    const update: any = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) update[key] = String(req.body[key]).trim();
    }
    if (Object.keys(update).length === 0) return res.status(400).json({ message: 'No valid fields provided' });

    // Phone must be unique if changing
    if (update.phone) {
      const conflict = await Hotel.findOne({ phone: update.phone, _id: { $ne: req.params.id } });
      if (conflict) return res.status(409).json({ message: 'Phone number already used by another hotel' });
    }

    const hotel = await Hotel.findByIdAndUpdate(
      req.params.id,
      { $set: update },
      { new: true, runValidators: true },
    ).select('-adminPasswordHash');
    if (!hotel) return res.status(404).json({ message: 'Hotel not found' });
    await logAuditRaw({ action: 'superadmin.hotel.settings_updated', actorRole: 'superadmin', hotelId: req.params.id, targetType: 'hotel', targetId: req.params.id, metadata: update });
    return res.json({ message: 'Hotel settings updated', hotel });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// ── SA Legal-details unlock ───────────────────────────────────────────────────
// PATCH /api/superadmin/hotels/:id/legal-unlock  body: { fields?: string[] }
// Hotel admins can't change GST / FSSAI / PAN / bank details once saved. Support
// clears the wrong ones here so the hotel can re-enter them. Defaults to all.

const SA_LEGAL_FIELDS = [
  'gstNumber', 'fssaiNumber', 'panNumber',
  'bankName', 'bankAccountHolder', 'bankAccountNumber', 'bankIfscCode',
];

router.patch('/hotels/:id/legal-unlock', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid hotel ID' });
    const requested = Array.isArray(req.body?.fields) ? (req.body.fields as unknown[]).map(String) : SA_LEGAL_FIELDS;
    const fields = requested.filter(f => SA_LEGAL_FIELDS.includes(f));
    if (fields.length === 0) return res.status(400).json({ message: 'No valid legal fields specified' });

    const set: Record<string, string> = {};
    for (const f of fields) set[f] = '';
    const settings = await Settings.findOneAndUpdate({ hotelId: req.params.id }, { $set: set }, { new: true });
    if (!settings) return res.status(404).json({ message: 'Settings not found for this hotel' });

    logAuditRaw({ hotelId: req.params.id, actorRole: 'superadmin', action: 'hotel.legal_unlocked', targetType: 'settings', targetId: req.params.id, metadata: { fields }, ip: req.ip });
    return res.json({ message: 'Legal fields unlocked', fields });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// ── SA Internal Note ──────────────────────────────────────────────────────────
// PATCH /api/superadmin/hotels/:id/note

router.patch('/hotels/:id/note', superAdminAuth, async (req: Request, res: Response) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid hotel ID' });
    const note = typeof req.body.note === 'string' ? req.body.note.slice(0, 2000) : '';
    const hotel = await Hotel.findByIdAndUpdate(
      req.params.id,
      { $set: { saNote: note, saNotedAt: new Date() } },
      { new: true },
    ).select('saNote saNotedAt');
    if (!hotel) return res.status(404).json({ message: 'Hotel not found' });
    logAuditRaw({ hotelId: req.params.id, actorRole: 'superadmin', action: 'hotel.note_updated', targetType: 'hotel', targetId: req.params.id, ip: req.ip });
    return res.json({ saNote: hotel.saNote, saNotedAt: hotel.saNotedAt });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// ── Historical Revenue (time-series) ─────────────────────────────────────────
// GET /api/superadmin/analytics/revenue?period=7d|30d|90d

router.get('/analytics/revenue', superAdminAuth, async (req: Request, res: Response) => {
  try {
    const period = String(req.query.period ?? '30d');
    const days   = period === '7d' ? 7 : period === '90d' ? 90 : 30;
    const from   = dayStartOf(new Date(Date.now() - days * 86_400_000));   // P4-RPT-11: hotel day (IST), not the server clock

    const [dailyRev, totalOrders, totalRevenue] = await Promise.all([
      Order.aggregate([
        { $match: { status: { $ne: 'cancelled' }, ...PAID_ORDER, createdAt: { $gte: from } } },
        {
          $group: {
            _id: {
              // IST days, not UTC
              y: { $year: { date: '$createdAt', timezone: DEFAULT_TZ } },
              m: { $month: { date: '$createdAt', timezone: DEFAULT_TZ } },
              d: { $dayOfMonth: { date: '$createdAt', timezone: DEFAULT_TZ } },
            },
            revenue: { $sum: SALE_VALUE },
            orders:  { $sum: 1 },
          },
        },
        { $sort: { '_id.y': 1, '_id.m': 1, '_id.d': 1 } },
      ]),
      Order.countDocuments({ status: { $ne: 'cancelled' }, ...PAID_ORDER, createdAt: { $gte: from } }),
      Order.aggregate([
        { $match: { status: { $ne: 'cancelled' }, ...PAID_ORDER, createdAt: { $gte: from } } },
        { $group: { _id: null, total: { $sum: SALE_VALUE }, count: { $sum: 1 } } },
      ]),
    ]);

    const totalRev = (totalRevenue as any[])[0]?.total ?? 0;
    const totalOrd = (totalRevenue as any[])[0]?.count ?? 0;
    const activeHotels = await Hotel.countDocuments({ status: { $in: ['trial', 'active'] } });

    const points = (dailyRev as any[]).map((d: any) => ({
      date:    `${d._id.y}-${String(d._id.m).padStart(2,'0')}-${String(d._id.d).padStart(2,'0')}`,
      revenue: Math.round(d.revenue),
      orders:  d.orders,
    }));

    return res.json({
      period,
      points,
      totalRevenue:      Math.round(totalRev),
      totalOrders:       totalOrd,
      avgOrderBill:      totalOrd > 0 ? Math.round(totalRev / totalOrd) : 0,
      avgOrdersPerHotel: activeHotels > 0 ? Math.round(totalOrd / activeHotels) : 0,
      activeHotels,
    });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// ── Completed-Order Daily Trends ─────────────────────────────────────────────
//
// GET /api/superadmin/analytics/completed-trends
//
// Returns 30 consecutive UTC date buckets (today − 29 days → today) of
// completed-order revenue (grandTotal) and order counts across all hotels.
// Only status:'completed' orders are counted — these are paid/settled orders
// per the existing order lifecycle (pending→preparing→ready→served→completed).
// Missing days are zero-filled on the backend so the client always receives
// exactly 30 points.
//
router.get('/analytics/completed-trends', superAdminAuth, async (_req: Request, res: Response) => {
  try {
    // Start of the hotel day (IST) 29 days ago → 30-day window
    const from = dayStartOf(new Date(Date.now() - 29 * 86_400_000));

    const raw = await Order.aggregate([
      { $match: { status: 'completed', createdAt: { $gte: from } } },
      {
        $group: {
          _id: {
            // IST days, not UTC
            y: { $year:       { date: '$createdAt', timezone: DEFAULT_TZ } },
            m: { $month:      { date: '$createdAt', timezone: DEFAULT_TZ } },
            d: { $dayOfMonth: { date: '$createdAt', timezone: DEFAULT_TZ } },
          },
          revenue: { $sum: SALE_VALUE },
          orders:  { $sum: 1 },
        },
      },
      { $sort: { '_id.y': 1, '_id.m': 1, '_id.d': 1 } },
    ]);

    // Build map keyed by 'YYYY-MM-DD' (IST)
    const dataMap = new Map<string, { revenue: number; orders: number }>(
      (raw as any[]).map((r: any) => [
        `${r._id.y}-${String(r._id.m).padStart(2, '0')}-${String(r._id.d).padStart(2, '0')}`,
        { revenue: Math.round(r.revenue), orders: r.orders as number },
      ]),
    );

    // Zero-fill all 30 IST date buckets
    const points: { date: string; revenue: number; orders: number }[] = [];
    for (let i = 0; i < 30; i++) {
      const d = new Date(from.getTime() + i * 86_400_000);
      const dateStr = toBusinessDate(d);
      const entry = dataMap.get(dateStr);
      points.push({ date: dateStr, revenue: entry?.revenue ?? 0, orders: entry?.orders ?? 0 });
    }

    const totalRevenue = points.reduce((s, p) => s + p.revenue, 0);
    const totalOrders  = points.reduce((s, p) => s + p.orders,  0);

    return res.json({ points, totalRevenue, totalOrders });
  } catch (error) { return sendError(res, 500, 'Server error', error); }
});

// ── Delivery (Swiggy / Zomato) — read-only cross-hotel views ─────────────────
router.use('/aggregator', superAdminAuth, saAggregatorRoutes);

export default router;
