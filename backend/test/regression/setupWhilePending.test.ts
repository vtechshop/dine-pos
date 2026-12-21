/**
 * Setting up before approval (owner, 21 Dec 2026: "let them go inside and do all the details work").
 *
 * SWP-1  While the registration is pending, the hotel admin's login reaches only the setup pages
 *        (details/printer settings, tables, menu, add-ons, kitchen stations, dish photos).
 * SWP-2  Everything else — orders, payments, reports, staff, messages, AI, billing — answers 403
 *        HOTEL_PENDING_APPROVAL; other roles get nothing; approved hotels are unchanged.
 * SWP-3  Setup data made before approval has no kitchen PIN; approval fills it, so the PIN sent
 *        to Super Admin is the one stored.
 */
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-setup-while-pending-0123456789';
// The approval PIN test hashes for real (bcrypt cost 12): slow on a busy machine.
jest.setTimeout(30_000);

jest.mock('../../src/utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.mock('../../src/config/redis', () => ({ getRedisClient: () => null }));
jest.mock('../../src/models/Hotel', () => ({ __esModule: true, default: { findById: jest.fn(), findByIdAndUpdate: jest.fn() } }));
jest.mock('../../src/models/RemoteConfig', () => ({ __esModule: true, default: { findOne: jest.fn() } }));
jest.mock('../../src/models/RefreshToken', () => ({ __esModule: true, default: { create: jest.fn() } }));
jest.mock('../../src/models/Settings', () => ({ __esModule: true, default: { findOneAndUpdate: jest.fn(), updateOne: jest.fn() } }));
jest.mock('../../src/models/Category', () => ({ __esModule: true, default: { findOneAndUpdate: jest.fn() } }));
jest.mock('../../src/models/Table', () => ({ __esModule: true, default: { findOneAndUpdate: jest.fn() } }));

import jwt from 'jsonwebtoken';
import HotelModel from '../../src/models/Hotel';
import RemoteConfigModel from '../../src/models/RemoteConfig';
import SettingsModel from '../../src/models/Settings';
import CategoryModel from '../../src/models/Category';
import TableModel from '../../src/models/Table';
import { openWhilePending, PENDING_SETUP_MESSAGE } from '../../src/utils/setupWhilePending';
import { authMiddleware, requireHotelJwt, invalidateStatusCache } from '../../src/middleware/auth';
import { bootstrapNewHotel, prepareHotelForSetup } from '../../src/services/bootstrapHotel';

const Hotel = HotelModel as unknown as Record<string, jest.Mock>;
const HOTEL_ID = '64b7f0c2a1b2c3d4e5f60719';

function q<T>(value: T) {
  const p: any = Promise.resolve(value);
  p.select = () => p; p.lean = () => p;
  return p;
}
function mockRes() {
  const res: any = { statusCode: 200 };
  res.status = jest.fn((c: number) => { res.statusCode = c; return res; });
  res.json   = jest.fn((b: unknown) => { res.body = b; return res; });
  return res;
}
const token = (role: string) => jwt.sign({ hotelId: HOTEL_ID, hotelName: 'Bava hotal', role }, process.env.JWT_SECRET!);

async function call(mw: any, status: string, role: string, method: string, url: string) {
  await invalidateStatusCache(HOTEL_ID);
  Hotel.findById.mockImplementation(() => q({ status, hotelName: 'Bava hotal', features: {} }));
  const req: any = { method, originalUrl: url, path: url, headers: { authorization: `Bearer ${token(role)}` } };
  const res = mockRes();
  const next = jest.fn();
  await mw(req, res, next);
  return { res, next };
}

beforeEach(() => {
  (RemoteConfigModel as any).findOne.mockImplementation(() => q(null));
});

describe('SWP-1 — the setup pages are open before approval', () => {
  it('the list of open requests', () => {
    for (const [m, u] of [
      ['GET', '/api/settings'], ['PUT', '/api/settings'], ['POST', '/api/settings/reset-fields'],
      ['GET', '/api/tables'], ['POST', '/api/tables'], ['PUT', '/api/tables/abc'],
      ['GET', '/api/categories'], ['POST', '/api/categories'], ['DELETE', '/api/categories/abc'],
      ['GET', '/api/products?category=x'], ['POST', '/api/products'], ['PUT', '/api/products/abc/variants/1'],
      ['POST', '/api/modifiers'], ['GET', '/api/kitchen-stations'], ['POST', '/api/uploads/image'],
    ]) expect([m, u, openWhilePending(m, u)]).toEqual([m, u, true]);
  });

  it('a pending hotel admin reaches them', async () => {
    const { res, next } = await call(authMiddleware, 'pending', 'admin', 'PUT', '/api/settings');
    expect(next).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
  });
});

describe('SWP-2 — everything else waits for approval', () => {
  it('closed requests', () => {
    for (const [m, u] of [
      ['GET', '/api/orders'], ['POST', '/api/orders'], ['GET', '/api/reports/daily'], ['POST', '/api/payments/x'],
      ['GET', '/api/cashiers'], ['POST', '/api/waiters'], ['GET', '/api/settings/whatsapp-receipts'],
      ['POST', '/api/ai-menu/import'], ['POST', '/api/uploads/placeholder-image'], ['DELETE', '/api/settings'],
      ['GET', '/api/settingsX'], ['GET', '/api/tablesX'], ['GET', '/api/sessions'], ['POST', '/api/campaigns'],
    ]) expect([m, u, openWhilePending(m, u)]).toEqual([m, u, false]);
  });

  it('a pending hotel admin gets a plain 403 on other pages', async () => {
    const { res, next } = await call(authMiddleware, 'pending', 'admin', 'GET', '/api/orders');
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({ code: 'HOTEL_PENDING_APPROVAL', message: PENDING_SETUP_MESSAGE });
  });

  it('other roles of a pending hotel get nothing, not even settings', async () => {
    for (const role of ['cashier', 'kitchen', 'waiter']) {
      const { res, next } = await call(authMiddleware, 'pending', role, 'GET', '/api/settings');
      expect(next).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(403);
    }
  });

  it('billing (JWT-only) is closed to a pending hotel; open as before once approved', async () => {
    let r = await call(requireHotelJwt, 'pending', 'admin', 'POST', '/api/saas/subscribe');
    expect(r.next).not.toHaveBeenCalled();
    expect(r.res.statusCode).toBe(403);
    r = await call(requireHotelJwt, 'expired', 'admin', 'POST', '/api/saas/subscribe');
    expect(r.next).toHaveBeenCalled();
  });

  it('an approved (trial) hotel is unchanged: every page open', async () => {
    const { next } = await call(authMiddleware, 'trial', 'admin', 'GET', '/api/orders');
    expect(next).toHaveBeenCalled();
  });
});

describe('SWP-3 — kitchen PIN', () => {
  const Settings = SettingsModel as unknown as Record<string, jest.Mock>;
  beforeEach(() => {
    Settings.findOneAndUpdate.mockReset().mockResolvedValue({});
    Settings.updateOne.mockReset().mockResolvedValue({});
    (CategoryModel as any).findOneAndUpdate.mockReturnValue(Promise.resolve({}));
    (TableModel as any).findOneAndUpdate.mockReturnValue(Promise.resolve({}));
  });

  it('setting up before approval makes no kitchen PIN', async () => {
    const out = await prepareHotelForSetup(HOTEL_ID, { hotelName: 'Bava hotal', phone: '9123556683' });
    expect(out.kitchenPin).toBe('');
    const insert = Settings.findOneAndUpdate.mock.calls[0][1].$setOnInsert;
    expect(insert).not.toHaveProperty('kitchenPin');
    expect(Settings.updateOne).not.toHaveBeenCalled();
  });

  it('approval fills an empty kitchen PIN with the one it returns', async () => {
    const out = await bootstrapNewHotel(HOTEL_ID, { hotelName: 'Bava hotal' });
    expect(out.kitchenPin).toMatch(/^\d{4}$/);
    const [filter, update] = Settings.updateOne.mock.calls[0];
    expect(filter.kitchenPin).toEqual({ $in: ['', null] });
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    expect(await require('bcryptjs').compare(out.kitchenPin, update.$set.kitchenPin)).toBe(true);
  });
});

describe('SWP-4 — no ready-made menu categories (owner, 21 Dec 2026)', () => {
  it('a new hotel gets tables but no categories; the owner adds their own', async () => {
    const Category = CategoryModel as unknown as Record<string, jest.Mock>;
    const Table = TableModel as unknown as Record<string, jest.Mock>;
    Category.findOneAndUpdate.mockClear();
    Table.findOneAndUpdate.mockClear().mockReturnValue(Promise.resolve({}));
    (SettingsModel as any).findOneAndUpdate.mockResolvedValue({});
    (SettingsModel as any).updateOne.mockResolvedValue({});
    await prepareHotelForSetup(HOTEL_ID, { hotelName: 'Bava hotal' });
    await bootstrapNewHotel(HOTEL_ID, { hotelName: 'Bava hotal' });
    expect(Category.findOneAndUpdate).not.toHaveBeenCalled();
    expect(Table.findOneAndUpdate).toHaveBeenCalledTimes(10);
  });
});
