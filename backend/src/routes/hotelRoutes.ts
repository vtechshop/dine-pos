import { Router, Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { makeRateLimiter } from '../utils/rateLimiter';
import Hotel from '../models/Hotel';
import { sendError } from '../utils/sendError';
import { isHotelIdString } from '../middleware/auth';
import { validatePhone, validateEmail, validateGST, validateFSSAI, validatePincode } from '../utils/validation';
import { filePasswordResetTicket } from '../utils/passwordResetTicket';
import bcrypt from 'bcryptjs';
import { normalizeLoginId, loginIdProblem, passwordProblem, loginIdTaken } from '../utils/ownerLogin';

// "Is this login ID free?" while typing on the registration form
const loginIdCheckLimiter = makeRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 60,
  skip: () => process.env.NODE_ENV === 'test',
  message: { message: 'Too many checks. Please wait a few minutes.' },
});

// 5 registration / resubmit attempts per hour per IP — prevents registration spam
const registrationLimiter = makeRateLimiter({
  name: 'hotel:register',
  windowMs: 60 * 60 * 1000,
  max: 5,
  skip: () => process.env.NODE_ENV === 'test',
  message: { message: 'Too many registration attempts. Please try again after an hour.' },
});

// 3 reset requests per hour per IP — prevents super-admin panel spam
const resetRequestLimiter = makeRateLimiter({
  name: 'hotel:reset-request',
  windowMs: 60 * 60 * 1000,
  max: 3,
  skip: () => process.env.NODE_ENV === 'test',
  message: { message: 'Too many reset requests. Please try again after an hour.' },
});

const JWT_SECRET = process.env.JWT_SECRET!;

// Verifies JWT only — does NOT enforce subscription status.
// Used for endpoints that expired hotels still need to access.
const jwtOnlyAuth = (req: Request, res: Response, next: NextFunction): void => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) { res.status(401).json({ message: 'Authentication required' }); return; }
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as { hotelId: string };
    if (!isHotelIdString(decoded.hotelId)) {
      res.status(401).json({ message: 'Invalid or expired session' });
      return;
    }
    (req as any).hotelId = decoded.hotelId;
    next();
  } catch {
    res.status(401).json({ message: 'Invalid or expired session' });
  }
};

const router = Router();

const VALID_BUSINESS_TYPES = [
  'restaurant', 'hotel', 'bakery', 'cafe', 'sweet-shop', 'juice-shop',
  'fast-food', 'cloud-kitchen', 'food-court', 'mess', 'catering',
  'veg', 'non-veg', 'both',
];

// POST /api/hotels/register — Hotel registers for the platform
router.post('/register', registrationLimiter, async (req: Request, res: Response) => {
  try {
    const { hotelName, ownerName, phone, email, businessType, state, city } = req.body;

    if (!hotelName?.trim()) return res.status(400).json({ message: 'Business name is required' });
    if (!ownerName?.trim()) return res.status(400).json({ message: 'Owner name is required' });
    if (!phone?.trim())     return res.status(400).json({ message: 'Phone number is required' });
    if (!validatePhone(String(phone))) {
      return res.status(400).json({ message: 'Phone number must be exactly 10 digits' });
    }
    if (!email?.trim()) return res.status(400).json({ message: 'Email address is required' });
    if (!validateEmail(String(email))) {
      return res.status(400).json({ message: 'Please provide a valid email address' });
    }
    if (!businessType || !VALID_BUSINESS_TYPES.includes(businessType)) {
      return res.status(400).json({ message: 'Please select a valid business type' });
    }
    if (!state?.trim()) return res.status(400).json({ message: 'State is required' });
    if (!city?.trim())  return res.status(400).json({ message: 'City is required' });

    // Login the owner chooses (web form). Optional so older app versions that do not send it still
    // register; those hotels get a generated login on approval, as before.
    const wantsOwnLogin = req.body.loginId !== undefined || req.body.password !== undefined;
    const loginId = normalizeLoginId(req.body.loginId);
    if (wantsOwnLogin) {
      const idProblem = loginIdProblem(loginId);
      if (idProblem) return res.status(400).json({ message: idProblem, field: 'loginId' });
      const pwProblem = passwordProblem(req.body.password);
      if (pwProblem) return res.status(400).json({ message: pwProblem, field: 'password' });
    }

    const existingPhone = await Hotel.findOne({ phone: String(phone).trim() });
    if (existingPhone) {
      return res.status(409).json({ message: 'A hotel with this phone number is already registered' });
    }

    const existingEmail = await Hotel.findOne({ email: String(email).trim().toLowerCase() });
    if (existingEmail) {
      return res.status(409).json({ message: 'This email address is already registered' });
    }

    if (wantsOwnLogin && await loginIdTaken(loginId)) {
      return res.status(409).json({ message: 'This login ID is already taken. Please choose another.', field: 'loginId' });
    }
    const requestedPasswordHash = wantsOwnLogin ? await bcrypt.hash(String(req.body.password), 12) : '';

    const hotel = await Hotel.create({
      hotelName: String(hotelName).trim(),
      ownerName: String(ownerName).trim(),
      phone: String(phone).trim(),
      email: String(email).trim().toLowerCase(),
      businessType,
      state: String(state).trim(),
      city: String(city).trim(),
      address: typeof req.body.address === 'string' ? req.body.address.trim() : undefined,
      ...(wantsOwnLogin ? { requestedAdminId: loginId, requestedPasswordHash } : {}),
      status: 'pending',
    });

    return res.status(201).json({
      message: 'Registration submitted! Awaiting super admin approval.',
      hotelId: hotel._id,
    });
  } catch (error: any) {
    return sendError(res, 400, error.message || 'Registration failed', error);
  }
});

// GET /api/hotels/login-id-available?id=… — live check for the registration form
router.get('/login-id-available', loginIdCheckLimiter, async (req: Request, res: Response) => {
  try {
    const id = normalizeLoginId(req.query.id);
    const problem = loginIdProblem(id);
    if (problem) return res.json({ available: false, message: problem });
    if (await loginIdTaken(id)) return res.json({ available: false, message: 'This login ID is already taken' });
    return res.json({ available: true });
  } catch (error) {
    return sendError(res, 500, 'Server error', error);
  }
});

// GET /api/hotels/status/:phone — Check registration status
router.get('/status/:phone', async (req: Request, res: Response) => {
  try {
    const hotel = await Hotel.findOne({ phone: req.params.phone }).select(
      'hotelName status rejectionReason createdAt approvedAt'
    );
    if (!hotel) return res.status(404).json({ message: 'No registration found for this phone' });
    return res.json(hotel);
  } catch (error) {
    return sendError(res, 500, 'Server error', error);
  }
});

// PUT /api/hotels/resubmit/:phone — Update details and reset status to pending
router.put('/resubmit/:phone', registrationLimiter, async (req: Request, res: Response) => {
  try {
    const hotel = await Hotel.findOne({ phone: req.params.phone });
    if (!hotel) return res.status(404).json({ message: 'No registration found for this phone' });

    if (hotel.status !== 'rejected') {
      return res.status(400).json({ message: 'Only rejected registrations can be resubmitted' });
    }

    const { hotelName, ownerName, email, businessType, state, city, address,
            gstNumber, fssaiNumber, pincode, gstVerified, fssaiVerified } = req.body;

    if (email && !validateEmail(String(email))) {
      return res.status(400).json({ message: 'Please provide a valid email address' });
    }
    // Email is also a login name, so it must stay unique across hotels.
    if (email && await Hotel.exists({ email: String(email).trim().toLowerCase(), _id: { $ne: hotel._id } })) {
      return res.status(409).json({ message: 'This email address is already registered' });
    }
    if (gstNumber && !validateGST(String(gstNumber))) {
      return res.status(400).json({ message: 'Invalid GST number format' });
    }
    if (fssaiNumber && !validateFSSAI(String(fssaiNumber))) {
      return res.status(400).json({ message: 'FSSAI number must be exactly 14 digits' });
    }
    if (pincode && !validatePincode(String(pincode))) {
      return res.status(400).json({ message: 'Pincode must be exactly 6 digits' });
    }

    const updated = await Hotel.findOneAndUpdate(
      { phone: req.params.phone },
      {
        ...(hotelName     && { hotelName:    String(hotelName).trim() }),
        ...(ownerName     && { ownerName:    String(ownerName).trim() }),
        ...(email         && { email:        String(email).trim().toLowerCase() }),
        ...(businessType  && { businessType }),
        ...(state         && { state:        String(state).trim() }),
        ...(city          && { city:         String(city).trim() }),
        ...(typeof address    === 'string' && { address:      address.trim() }),
        ...(typeof gstNumber  === 'string' && { gstNumber:    gstNumber.trim().toUpperCase(), gstVerified: Boolean(gstVerified) }),
        ...(typeof fssaiNumber === 'string' && { fssaiNumber: fssaiNumber.trim(), fssaiVerified: Boolean(fssaiVerified) }),
        ...(typeof pincode    === 'string' && { pincode:      pincode.trim() }),
        status: 'pending',
        rejectionReason: '',
        approvedAt: null,
      },
      { new: true }
    );

    return res.json({ message: 'Resubmission successful! Awaiting super admin approval.', hotel: updated });
  } catch (error: any) {
    return sendError(res, 400, error.message || 'Resubmission failed', error);
  }
});

// POST /api/hotels/reset-request — Hotel requests credential reset
router.post('/reset-request', resetRequestLimiter, async (req: Request, res: Response) => {
  try {
    const { phone } = req.body;
    if (!phone) return res.status(400).json({ message: 'Phone number required' });

    const hotel = await Hotel.findOne({ phone: phone.trim() });
    if (!hotel) return res.status(404).json({ message: 'No hotel found with this phone number' });
    if (hotel.status !== 'active') {
      return res.status(400).json({ message: 'Only active hotels can request a credential reset' });
    }

    await Hotel.findByIdAndUpdate(hotel._id, { resetRequested: true, resetRequestedAt: new Date() });
    // Show it to Super Admin as a support ticket (with alerts), not just a hidden flag
    await filePasswordResetTicket(hotel, 'The hotel asked for a password reset (Settings / app).').catch(() => {});
    return res.json({ message: 'Reset request submitted. The super admin will update your credentials shortly.' });
  } catch (error) {
    return sendError(res, 500, 'Server error');
  }
});

// GET /api/hotels/reset-status/:phone — Check if credentials were reset after request
router.get('/reset-status/:phone', async (req: Request, res: Response) => {
  try {
    const hotel = await Hotel.findOne({ phone: req.params.phone }).select(
      'hotelName status resetRequested resetRequestedAt resetFulfilledAt'
    );
    if (!hotel) return res.status(404).json({ message: 'No hotel found' });
    return res.json(hotel);
  } catch (error) {
    return sendError(res, 500, 'Server error');
  }
});

// GET /api/hotels/subscription — returns live subscription info (JWT-only, no status gate)
router.get('/subscription', jwtOnlyAuth, async (req: Request, res: Response) => {
  try {
    const hotelId = (req as any).hotelId;
    const hotel = await Hotel.findById(hotelId)
      .select('status subscriptionType subscriptionEndDate trialEndDate planExpiryDate hotelName')
      .lean();
    if (!hotel) return res.status(404).json({ message: 'Hotel not found' });

    const h = hotel as any;
    const now = new Date();
    const endDate: Date | null = h.subscriptionEndDate || h.trialEndDate || h.planExpiryDate || null;
    const daysRemaining = endDate
      ? Math.max(0, Math.ceil((endDate.getTime() - now.getTime()) / 86400000))
      : 0;
    const isExpired = !endDate || endDate < now || h.status === 'expired';

    return res.json({
      subscriptionStatus: h.status,
      subscriptionType: h.subscriptionType || 'trial',
      trialEndDate: h.trialEndDate || null,
      subscriptionEndDate: h.subscriptionEndDate || null,
      daysRemaining,
      isExpired,
      hotelName: h.hotelName,
    });
  } catch {
    return sendError(res, 500, 'Server error');
  }
});

export default router;
