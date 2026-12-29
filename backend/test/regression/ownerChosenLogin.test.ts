/**
 * Owner-chosen login (Dec 2026, owner: "let the hotel owner create the id and passwords",
 * "make sure that they can login with their email also").
 *
 * OL-1  Rules for the chosen login ID and password.
 * OL-2  Registration keeps the chosen ID (lower-case) and only a bcrypt hash of the password,
 *       on requestedAdminId / requestedPasswordHash — never as the live login before approval.
 * OL-3  Approval turns the chosen login into the real one; Super Admin never sees the password.
 *       A registration without a chosen login (older app) still gets a generated one.
 * OL-4  Login with the Admin ID (any case for chosen IDs) or the email; a shared email asks for
 *       the Admin ID; before approval the right password signs the owner in to set up (status
 *       "pending", setup pages only — see setupWhilePending.test.ts), a wrong one says "invalid".
 */

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-owner-login-tests-0123456789';
process.env.SUPER_ADMIN_JWT_SECRET = process.env.SUPER_ADMIN_JWT_SECRET || 'test-sa-secret-for-owner-login-tests-0123456789';

jest.mock('expo-server-sdk', () => ({ Expo: class { static isExpoPushToken() { return false; } } }));

jest.mock('../../src/utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.mock('../../src/server', () => ({
  io: { to: () => ({ emit: jest.fn() }), emit: jest.fn() },
}));
jest.mock('../../src/utils/audit',() => ({ logAuditRaw: jest.fn(), logAudit: jest.fn() }));
jest.mock('../../src/services/bootstrapHotel', () => ({
  bootstrapNewHotel: jest.fn().mockResolvedValue({ kitchenPin: '4821' }),
  prepareHotelForSetup: jest.fn().mockResolvedValue({ kitchenPin: '' }),
}));
jest.mock('../../src/models/Settings', () => ({
  __esModule: true,
  default: { findOne: jest.fn() },
}));
jest.mock('../../src/models/RefreshToken', () => ({
  __esModule: true,
  default: { create: jest.fn().mockResolvedValue({}), findOneAndUpdate: jest.fn() },
}));
jest.mock('../../src/models/Hotel', () => ({
  __esModule: true,
  default: {
    findOne: jest.fn(), find: jest.fn(), findById: jest.fn(), exists: jest.fn(),
    create: jest.fn(), findOneAndUpdate: jest.fn(), findByIdAndUpdate: jest.fn(),
  },
}));

import bcrypt from 'bcryptjs';
import HotelModel from '../../src/models/Hotel';
import { loginIdProblem, passwordProblem, normalizeLoginId, findHotelForLogin } from '../../src/utils/ownerLogin';

const Hotel = HotelModel as unknown as Record<string, jest.Mock>;
const HOTEL_ID = '64b7f0c2a1b2c3d4e5f60718';

/** A query result that can be awaited and also chained with select/lean/limit. */
function q<T>(value: T) {
  const p: any = Promise.resolve(value);
  p.select = () => p; p.lean = () => p; p.limit = () => p; p.sort = () => p;
  return p;
}
function mockRes() {
  const res: any = { statusCode: 200 };
  res.status = jest.fn((c: number) => { res.statusCode = c; return res; });
  res.json   = jest.fn((b: unknown) => { res.body = b; return res; });
  return res;
}
function routeHandler(router: any, method: string, path: string) {
  const layer = router.stack.find((l: any) => l.route && l.route.path === path && l.route.methods[method]);
  const stack = layer.route.stack;
  return stack[stack.length - 1].handle as (req: any, res: any) => Promise<unknown>;
}

const validForm = {
  hotelName: 'Bava Hotel', ownerName: 'Prem', phone: '9123556683', email: 'Bava@Example.com',
  businessType: 'restaurant', state: 'Tamil Nadu', city: 'Tiruppur',
};

beforeEach(() => {
  jest.clearAllMocks();
  Hotel.findOne.mockImplementation(() => q(null));
  Hotel.find.mockImplementation(() => q([]));
  Hotel.exists.mockResolvedValue(null);
  Hotel.create.mockImplementation(async (d: any) => ({ _id: HOTEL_ID, ...d }));
});

describe('OL-1 — rules', () => {
  it('login ID: 4–20 lower-case letters/numbers, at least one letter, never like DIN123456', () => {
    expect(loginIdProblem('bavahotel')).toBeNull();
    expect(loginIdProblem('bava2')).toBeNull();
    expect(loginIdProblem('abc')).toMatch(/4 to 20/);
    expect(loginIdProblem('a'.repeat(21))).toMatch(/4 to 20/);
    expect(loginIdProblem('bava hotel')).toMatch(/letters and numbers/);
    expect(loginIdProblem('bava@hotel')).toMatch(/letters and numbers/);
    expect(loginIdProblem('123456')).toMatch(/at least one letter/);
    expect(loginIdProblem('din148463')).toMatch(/din/);
    expect(normalizeLoginId('  BavaHotel ')).toBe('bavahotel');
  });

  it('password: 8–64 characters with letters and numbers (same as Change password)', () => {
    expect(passwordProblem('bava2026')).toBeNull();
    expect(passwordProblem('short1')).toMatch(/at least 8/);
    expect(passwordProblem('onlyletters')).toMatch(/letters and numbers/);
    expect(passwordProblem('12345678')).toMatch(/letters and numbers/);
    expect(passwordProblem('a1'.repeat(33))).toMatch(/at most 64/);
    expect(passwordProblem(undefined)).toMatch(/at least 8/);
  });
});

describe('OL-2 — registration', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const hotelRouter = require('../../src/routes/hotelRoutes').default;
  const register = routeHandler(hotelRouter, 'post', '/register');

  it('stores the chosen ID lower-cased and only a hash of the password, as a request', async () => {
    const res = mockRes();
    await register({ body: { ...validForm, loginId: ' BavaHotel ', password: 'bava2026' } }, res);
    expect(res.statusCode).toBe(201);
    const doc = Hotel.create.mock.calls[0][0];
    expect(doc.requestedAdminId).toBe('bavahotel');
    expect(doc.requestedPasswordHash).not.toBe('bava2026');
    expect(await bcrypt.compare('bava2026', doc.requestedPasswordHash)).toBe(true);
    expect(doc.status).toBe('pending');
    // Not the live login until approval
    expect(doc.adminId).toBeUndefined();
    expect(doc.adminPasswordHash).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain('bava2026');
  });

  it('a taken ID (another hotel, any letter case, or another pending request) → 409', async () => {
    Hotel.exists.mockResolvedValue({ _id: 'other' });
    const res = mockRes();
    await register({ body: { ...validForm, loginId: 'bavahotel', password: 'bava2026' } }, res);
    expect(res.statusCode).toBe(409);
    expect(res.body.field).toBe('loginId');
    expect(Hotel.create).not.toHaveBeenCalled();
    const filter = JSON.stringify(Hotel.exists.mock.calls[0][0]);
    expect(filter).toContain('requestedAdminId');
    expect(Hotel.exists.mock.calls[0][0].$or[0].adminId.flags).toContain('i');
  });

  it('bad ID or weak password → 400 before anything is saved', async () => {
    for (const body of [
      { ...validForm, loginId: 'ab', password: 'bava2026' },
      { ...validForm, loginId: 'bavahotel', password: 'password' },
      { ...validForm, loginId: 'bavahotel' },
    ]) {
      const res = mockRes();
      await register({ body }, res);
      expect(res.statusCode).toBe(400);
    }
    expect(Hotel.create).not.toHaveBeenCalled();
  });

  it('older apps that send no login still register (generated login on approval)', async () => {
    const res = mockRes();
    await register({ body: validForm }, res);
    expect(res.statusCode).toBe(201);
    const doc = Hotel.create.mock.calls[0][0];
    expect(doc.requestedAdminId).toBeUndefined();
    expect(doc.requestedPasswordHash).toBeUndefined();
  });

  it('live check: free / taken / badly formed', async () => {
    const check = routeHandler(hotelRouter, 'get', '/login-id-available');
    let res = mockRes();
    await check({ query: { id: 'BavaHotel' } }, res);
    expect(res.body).toEqual({ available: true });
    Hotel.exists.mockResolvedValue({ _id: 'x' });
    res = mockRes();
    await check({ query: { id: 'bavahotel' } }, res);
    expect(res.body.available).toBe(false);
    res = mockRes();
    await check({ query: { id: { $gt: '' } } }, res);
    expect(res.body.available).toBe(false);
  });

  it('resubmit cannot take an email another hotel already uses', async () => {
    Hotel.findOne.mockImplementation(() => q({ _id: HOTEL_ID, status: 'rejected' }));
    Hotel.exists.mockResolvedValue({ _id: 'other' });
    const res = mockRes();
    await routeHandler(hotelRouter, 'put', '/resubmit/:phone')(
      { params: { phone: '9123556683' }, body: { email: 'taken@example.com' } }, res,
    );
    expect(res.statusCode).toBe(409);
    expect(Hotel.findOneAndUpdate).not.toHaveBeenCalled();
  });
});

describe('OL-3 — approval', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const saRouter = require('../../src/routes/superAdminRoutes').default;
  const approve = routeHandler(saRouter, 'put', '/hotels/:id/approve');
  const approvedDoc = (set: any) => ({ _id: HOTEL_ID, hotelName: 'Bava Hotel', ownerName: 'Prem', phone: '9123556683', email: 'bava@example.com', ...set });

  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const Settings = require('../../src/models/Settings').default as Record<string, jest.Mock>;
  const legalFilled = { gstNumber: '33AABCU9603R1ZX', fssaiNumber: '10022021000123', panNumber: 'AABCU9603R' };

  beforeEach(() => {
    Hotel.findOneAndUpdate.mockImplementation((_f: any, u: any) => q(approvedDoc(u.$set)));
    Hotel.findByIdAndUpdate.mockResolvedValue(null);
    Settings.findOne.mockImplementation(() => q(legalFilled));
  });

  it('owner with a chosen login has not added FSSAI → 409, nothing approved', async () => {
    // Owner, 21 Dec 2026: "this is mandatory … then only superadmin will approve".
    Hotel.findById.mockImplementation(() => q({ requestedAdminId: 'bavahotel', requestedPasswordHash: 'h' }));
    Hotel.exists.mockResolvedValue(null);
    Hotel.findOneAndUpdate.mockClear();
    Settings.findOne.mockImplementation(() => q({ gstNumber: '33AABCU9603R1ZX', fssaiNumber: '', panNumber: '' }));
    const res = mockRes();
    await approve({ params: { id: HOTEL_ID }, body: {} }, res);
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('LEGAL_DETAILS_MISSING');
    expect(res.body.missing).toEqual(['FSSAI']);
    expect(Hotel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('PAN is optional: FSSAI saved without PAN or GST → approval goes ahead', async () => {
    // Owner, 28 Dec 2026: "pan card for new hotel not mandatory".
    const hash = await bcrypt.hash('bava2026', 4);
    Hotel.findById.mockImplementation(() => q({ requestedAdminId: 'bavahotel', requestedPasswordHash: hash }));
    Settings.findOne.mockImplementation(() => q({ gstNumber: '', fssaiNumber: '10022021000123', panNumber: '' }));
    const res = mockRes();
    await approve({ params: { id: HOTEL_ID }, body: { trialDays: 14 } }, res);
    expect(res.statusCode).toBe(200);
  });

  it('GST is optional: FSSAI and PAN saved without GST → approval goes ahead', async () => {
    // Owner, 22 Dec 2026: "gst is not mandatory".
    const hash = await bcrypt.hash('bava2026', 4);
    Hotel.findById.mockImplementation(() => q({ requestedAdminId: 'bavahotel', requestedPasswordHash: hash }));
    Settings.findOne.mockImplementation(() => q({ gstNumber: '', fssaiNumber: '10022021000123', panNumber: 'AABCU9603R' }));
    const res = mockRes();
    await approve({ params: { id: HOTEL_ID }, body: { trialDays: 14 } }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.code).toBeUndefined();
  });

  it('bank details are needed only when Payment Processing or Kiosk is on', async () => {
    // Owner, 22 Dec 2026: "bank details are not mandatory, mandatory when they have razorpay and kiosk".
    const hash = await bcrypt.hash('bava2026', 4);
    Settings.findOne.mockImplementation(() => q({ fssaiNumber: '10022021000123', panNumber: 'AABCU9603R' }));
    // Payment switched on in this approval, no bank details → refused
    Hotel.findById.mockImplementation(() => q({ requestedAdminId: 'bavahotel', requestedPasswordHash: hash }));
    Hotel.findOneAndUpdate.mockClear();
    let res = mockRes();
    await approve({ params: { id: HOTEL_ID }, body: { features: { payment: true } } }, res);
    expect(res.statusCode).toBe(409);
    expect(res.body.missing).toEqual(['Bank details']);
    expect(res.body.message).toContain('Payment Processing or Kiosk');
    expect(Hotel.findOneAndUpdate).not.toHaveBeenCalled();
    // Kiosk already on for the hotel → refused too
    Hotel.findById.mockImplementation(() => q({ requestedAdminId: 'bavahotel', requestedPasswordHash: hash, features: { kiosk: true } }));
    res = mockRes();
    await approve({ params: { id: HOTEL_ID }, body: {} }, res);
    expect(res.statusCode).toBe(409);
    expect(res.body.missing).toEqual(['Bank details']);
    // …unless this approval switches Kiosk off
    res = mockRes();
    await approve({ params: { id: HOTEL_ID }, body: { features: { kiosk: false } } }, res);
    expect(res.statusCode).toBe(200);
    // Neither on → no bank details needed
    Hotel.findById.mockImplementation(() => q({ requestedAdminId: 'bavahotel', requestedPasswordHash: hash }));
    res = mockRes();
    await approve({ params: { id: HOTEL_ID }, body: {} }, res);
    expect(res.statusCode).toBe(200);
    // With bank details, Payment on is fine
    Settings.findOne.mockImplementation(() => q({
      fssaiNumber: '10022021000123', panNumber: 'AABCU9603R',
      bankName: 'HDFC Bank', bankAccountHolder: 'Prem', bankAccountNumber: '123456789012', bankIfscCode: 'HDFC0001234',
    }));
    res = mockRes();
    await approve({ params: { id: HOTEL_ID }, body: { features: { payment: true } } }, res);
    expect(res.statusCode).toBe(200);
  });

  it('uses the chosen ID and password hash; Super Admin and WhatsApp never get a password', async () => {
    const hash = await bcrypt.hash('bava2026', 4);
    Hotel.findById.mockImplementation(() => q({ requestedAdminId: 'bavahotel', requestedPasswordHash: hash }));
    const res = mockRes();
    await approve({ params: { id: HOTEL_ID }, body: { trialDays: 14 } }, res);
    expect(res.statusCode).toBe(200);
    const set = Hotel.findOneAndUpdate.mock.calls[0][1].$set;
    expect(set.adminId).toBe('bavahotel');
    expect(set.adminPasswordHash).toBe(hash);
    expect(set.requestedAdminId).toBe('');
    expect(set.requestedPasswordHash).toBe('');
    expect(res.body.credentials).toEqual({ adminId: 'bavahotel', password: '', kitchenPin: '4821', passwordSetByOwner: true });
    expect(res.body.whatsappPayload.message).toContain('bavahotel');
    expect(res.body.whatsappPayload.message).toContain('the one you chose');
    expect(JSON.stringify(res.body)).not.toContain('bava2026');
    // (the hotel record itself is sent with .select('-adminPasswordHash'), which this mock skips)
    expect(JSON.stringify([res.body.credentials, res.body.whatsappPayload])).not.toContain(hash);
  });

  it('no chosen login (older app) → generated ID and password, shown once as before', async () => {
    Hotel.findById.mockImplementation(() => q({ requestedAdminId: '', requestedPasswordHash: '' }));
    const res = mockRes();
    await approve({ params: { id: HOTEL_ID }, body: {} }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.credentials.adminId).toMatch(/^DIN\d{6}$/);
    expect(res.body.credentials.password).toHaveLength(8);
    expect(res.body.credentials.passwordSetByOwner).toBe(false);
    const set = Hotel.findOneAndUpdate.mock.calls[0][1].$set;
    expect(await bcrypt.compare(res.body.credentials.password, set.adminPasswordHash)).toBe(true);
  });

  it('chosen ID taken in the meantime → falls back to a generated login', async () => {
    Hotel.findById.mockImplementation(() => q({ requestedAdminId: 'bavahotel', requestedPasswordHash: 'h' }));
    Hotel.exists.mockResolvedValue({ _id: 'other' });
    const res = mockRes();
    await approve({ params: { id: HOTEL_ID }, body: {} }, res);
    expect(res.body.credentials.adminId).toMatch(/^DIN\d{6}$/);
    expect(res.body.credentials.passwordSetByOwner).toBe(false);
  });
});

describe('OL-4 — login with Admin ID or email', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const authRouter = require('../../src/routes/authRoutes').default;
  const login = routeHandler(authRouter, 'post', '/login');

  it('finds by exact Admin ID, then lower-case, then email (only when one hotel has it)', async () => {
    const legacy = { _id: '1', adminId: 'DIN148463' };
    Hotel.findOne.mockImplementation((f: any) => q(f.adminId === 'DIN148463' ? legacy : f.adminId === 'bavahotel' ? { _id: '2' } : null));
    expect(await findHotelForLogin('DIN148463')).toEqual({ kind: 'found', hotel: legacy });
    expect(await findHotelForLogin('BavaHotel')).toEqual({ kind: 'found', hotel: { _id: '2' } });

    Hotel.find.mockImplementation((f: any) => q(f.email === 'bava@example.com' ? [{ _id: '3' }] : []));
    expect(await findHotelForLogin(' Bava@Example.com ')).toEqual({ kind: 'found', hotel: { _id: '3' } });
    expect(await findHotelForLogin('nobody@example.com')).toEqual({ kind: 'none' });

    Hotel.find.mockImplementation(() => q([{ _id: '4' }, { _id: '5' }]));
    expect(await findHotelForLogin('shared@example.com')).toEqual({ kind: 'email-shared' });
  });

  it('email used by two hotels → asks for the Admin ID, no token', async () => {
    Hotel.find.mockImplementation(() => q([{ _id: '4' }, { _id: '5' }]));
    const res = mockRes();
    await login({ body: { userId: 'shared@example.com', password: 'x1234567' }, ip: '1.1.1.1' }, res);
    expect(res.statusCode).toBe(401);
    expect(res.body.message).toMatch(/Admin ID/);
    expect(JSON.stringify(res.body)).not.toMatch(/token/i);
  });

  it('wrong password on an email login → the usual "invalid" answer', async () => {
    const hash = await bcrypt.hash('bava2026', 4);
    Hotel.find.mockImplementation(() => q([{ _id: HOTEL_ID, adminId: 'bavahotel', adminPasswordHash: hash, status: 'trial', trialEndDate: new Date(Date.now() + 864e5) }]));
    const res = mockRes();
    await login({ body: { userId: 'bava@example.com', password: 'wrong123' }, ip: '1.1.1.1' }, res);
    expect(res.statusCode).toBe(401);
    expect(res.body.message).toBe('Invalid User ID or Password');
  });

  it('before approval: right password → signed in to set up (status "pending"); wrong → "invalid"', async () => {
    // Owner, 21 Dec 2026: "let them go inside and do all the details work" while waiting.
    const hash = await bcrypt.hash('bava2026', 4);
    const pending = { _id: HOTEL_ID, hotelName: 'Bava hotal', phone: '9123556683', adminId: '', adminPasswordHash: '', requestedAdminId: 'bavahotel', requestedPasswordHash: hash, status: 'pending' };
    Hotel.findOne.mockImplementation((f: any) => q(f.requestedAdminId === 'bavahotel' ? pending : null));
    const { prepareHotelForSetup } = jest.requireMock('../../src/services/bootstrapHotel');

    let res = mockRes();
    await login({ body: { userId: 'bavahotel', password: 'bava2026' }, ip: '1.1.1.1' }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe('pending');
    expect(typeof res.body.token).toBe('string');
    expect(prepareHotelForSetup).toHaveBeenCalledWith(HOTEL_ID, { hotelName: 'Bava hotal', phone: '9123556683' });

    // Rejected: still no way in.
    Hotel.findOne.mockImplementation((f: any) => q(f.requestedAdminId === 'bavahotel' ? { ...pending, status: 'rejected' } : null));
    res = mockRes();
    await login({ body: { userId: 'bavahotel', password: 'bava2026' }, ip: '1.1.1.1' }, res);
    expect(res.statusCode).toBe(403);
    expect(res.body.message).toMatch(/rejected/);
    expect(res.body.token).toBeUndefined();

    Hotel.findOne.mockImplementation((f: any) => q(f.requestedAdminId === 'bavahotel' ? pending : null));
    res = mockRes();
    await login({ body: { userId: 'bavahotel', password: 'wrong123' }, ip: '1.1.1.1' }, res);
    expect(res.statusCode).toBe(401);
    expect(res.body.message).toBe('Invalid User ID or Password');
  });
});
