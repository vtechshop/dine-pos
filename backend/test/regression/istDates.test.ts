// "Today", "yesterday", day ranges and day/month groupings used the UTC date in the AI tools,
// alerts, Morning Brief, loyalty and birthday segments, Super Admin charts and several reports.
// From 00:00 to 05:30 IST that is still the previous day, so those screens showed or looked up the
// wrong day (the stored AI figures are saved under the IST date). These tests run the process clock
// in UTC, as on the live server (on Windows start jest with TZ=UTC), at 01:00 IST on 2 Dec 2026.
process.env.TZ = 'UTC';
process.env.SUPER_ADMIN_JWT_SECRET ??= 'test-only-not-a-real-secret-0123456789';   // the routes module requires one to load

import fs from 'fs';
import path from 'path';

jest.mock('../../src/utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../src/server', () => ({ io: { to: () => ({ emit: jest.fn() }) } }));   // keeps the server from starting
jest.mock('expo-server-sdk', () => ({ Expo: class { static isExpoPushToken() { return false; } } }));   // push notifications are not used here
const mockRedis = { on: false, client: { incr: jest.fn(), expire: jest.fn(), get: jest.fn() } };
// No Redis while modules load (rate limiters fall back to memory); the fake client only for the AI allowance test
jest.mock('../../src/config/redis', () => ({ getRedisClient: () => (mockRedis.on ? mockRedis.client : null) }));
const redis = mockRedis.client;

import Order from '../../src/models/Order';
import {
  businessDateDaysAgo, businessMonth, nextBusinessMonthDays, todayBusinessDate, yesterdayBusinessDate,
} from '../../src/utils/businessDate';
import { toolGetTopProducts } from '../../src/services/chatTools';
import { trackUsage } from '../../src/utils/aiUsageTracker';
import superAdminRoutes from '../../src/routes/superAdminRoutes';

const NOW = new Date('2026-12-01T19:30:00.000Z');   // 01:00 IST, Wednesday 2 Dec 2026
const HOTEL = '64b000000000000000000001';
const iso = (d: Date) => d.toISOString();

beforeEach(() => { jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate'] }); });
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); redis.incr.mockReset(); });

describe('dates use the hotel\'s day (IST) at 01:00 IST on 2 Dec, on a UTC server', () => {
  it('today, yesterday, a week ago, this month and the next 7 days are IST days', () => {
    expect(todayBusinessDate()).toBe('2026-12-02');
    expect(yesterdayBusinessDate()).toBe('2026-12-01');
    expect(businessDateDaysAgo(7)).toBe('2026-11-25');
    expect(businessMonth()).toBe('12');
    expect(nextBusinessMonthDays(3)).toEqual(['12-02', '12-03', '12-04']);
    // across a year: 23:00 IST on 31 Dec
    expect(nextBusinessMonthDays(2, undefined, new Date('2026-12-31T17:30:00Z'))).toEqual(['12-31', '01-01']);
    expect(businessMonth(undefined, new Date('2026-12-31T19:00:00Z'))).toBe('01');   // 00:30 IST, 1 Jan
  });

  it('the AI assistant\'s "yesterday" is 1 Dec IST, midnight to midnight', async () => {
    const spy = jest.spyOn(Order, 'aggregate').mockResolvedValue([] as never);
    await toolGetTopProducts(HOTEL, {});
    const match = (spy.mock.calls[0][0] as any[])[0].$match;
    // old code: 30 Nov (UTC), 00:00 → 23:59 UTC
    expect(iso(match.createdAt.$gte)).toBe('2026-11-30T18:30:00.000Z');
    expect(iso(match.createdAt.$lte)).toBe('2026-12-01T18:29:59.999Z');
  });

  it('a chosen day in the AI assistant also covers the IST day', async () => {
    const spy = jest.spyOn(Order, 'aggregate').mockResolvedValue([] as never);
    await toolGetTopProducts(HOTEL, { startDate: '2026-12-02' });   // today (IST) is allowed, not "the future"
    const match = (spy.mock.calls[0][0] as any[])[0].$match;
    expect(iso(match.createdAt.$gte)).toBe('2026-12-01T18:30:00.000Z');
    expect(iso(match.createdAt.$lte)).toBe('2026-12-02T18:29:59.999Z');
  });

  it('the daily AI allowance is counted against the IST day', async () => {
    redis.incr.mockResolvedValue(1);
    mockRedis.on = true;
    try { await trackUsage(HOTEL, 'chat'); } finally { mockRedis.on = false; }
    expect(redis.incr).toHaveBeenCalledWith(`ai:usage:chat:${HOTEL}:2026-12-02`);   // old: …:2026-12-01
  });

  it('Super Admin 30-day trend: IST days, grouped in IST, ending today', async () => {
    const spy = jest.spyOn(Order, 'aggregate')
      .mockResolvedValue([{ _id: { y: 2026, m: 12, d: 2 }, revenue: 250, orders: 1 }] as never);
    const layer = (superAdminRoutes as any).stack.find((l: any) => l.route?.path === '/analytics/completed-trends');
    const handler = layer.route.stack[layer.route.stack.length - 1].handle;
    const res: any = { statusCode: 200 };
    res.status = (c: number) => { res.statusCode = c; return res; };
    res.json = (b: unknown) => { res.body = b; return res; };
    await handler({ query: {} }, res);
    expect(res.statusCode).toBe(200);

    const pipeline = spy.mock.calls[0][0] as any[];
    expect(iso(pipeline[0].$match.createdAt.$gte)).toBe('2026-11-02T18:30:00.000Z');   // 3 Nov 00:00 IST
    expect(pipeline[1].$group._id.d).toEqual({ $dayOfMonth: { date: '$createdAt', timezone: 'Asia/Kolkata' } });
    const points = res.body.points as { date: string; revenue: number }[];
    expect(points).toHaveLength(30);
    expect(points[0].date).toBe('2026-11-03');
    expect(points[29]).toEqual({ date: '2026-12-02', revenue: 250, orders: 1 });   // old: last day 1 Dec, sale lost
  });
});

describe('no UTC "today" or UTC day grouping is left in the backend', () => {
  const SRC = path.join(__dirname, '../../src');
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== '__tests__') walk(p); continue; }
      if (p.endsWith('.ts')) files.push(p);
    }
  };
  walk(SRC);
  const scan = (test: (line: string) => boolean, allowed: (rel: string, line: string) => boolean) => {
    const out: string[] = [];
    for (const p of files) {
      const rel = path.relative(SRC, p).replace(/\\/g, '/');
      fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach((line, i) => {
        if (test(line) && !allowed(rel, line)) out.push(`${rel}:${i + 1}`);
      });
    }
    return out;
  };

  it('dates are not taken from toISOString() unless shifted to IST or plain date arithmetic', () => {
    const offenders = scan(
      l => /toISOString\(\)\.(slice\(0,\s*(7|10)\)|split\('T'\)\[0\]|substring\(0,\s*10\))/.test(l),
      (rel, l) =>
        /5\.5 \* 3600 \* 1000|nowIst\./.test(l)                               // already shifted to IST
        || rel === 'utils/businessDate.ts' || rel === 'utils/statisticalForecast.ts'   // date-string arithmetic
        || (rel === 'routes/superAdminRoutes.ts' && /Date\.UTC\(ty, tm - 2, td\)/.test(l))
        || (rel === 'workers/hourlyAggregator.ts' && /prevHour\.toISOString|kept for job log only/.test(l)),   // UTC hour slots
    );
    expect(offenders).toEqual([]);
  });

  it('database day / month groupings say which time zone they use', () => {
    const offenders = scan(l => /\$(year|month|dayOfMonth|dateToString)\b/.test(l) && !/timezone/.test(l), () => false);
    expect(offenders).toEqual([]);
  });

  it('no "start of today" from UTC midnight, and no birthday dates from the server clock', () => {
    const offenders = scan(
      l => /setUTCHours\(0,\s*0,\s*0,\s*0\)|\.getMonth\(\)|\.getDate\(\)\s*\)?\.padStart/.test(l),
      () => false,
    );
    expect(offenders).toEqual([]);
  });
});
