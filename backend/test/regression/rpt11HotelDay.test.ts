// P4-RPT-11: route code took "today", "the start of this month" and "the end of the 'to' date" from the
// server's own clock (setHours(0,0,0,0), new Date(year, month, 1)). The live server runs in UTC, so a
// hotel's day ran 05:30 → 05:30 IST: sales between 00:00 and 05:30 IST landed on the previous day, and
// Tally vouchers for them were dated the previous day. These tests run the process clock in UTC, as on
// the live server, and fix "now" at 01:30 IST on 2 Dec 2026 (20:00 UTC on 1 Dec). Node on Linux (CI) applies
// the TZ set below; on Windows start jest with TZ=UTC in the environment. The results must be the same in
// any time zone: that is the point of the fix.
process.env.TZ = 'UTC';

import fs from 'fs';
import path from 'path';

jest.mock('../../src/middleware/auth', () => {
  const pass = (_req: unknown, _res: unknown, next: () => void) => next();
  return { authMiddleware: pass, requireAdmin: pass };
});
jest.mock('../../src/middleware/requireFeature', () => ({
  requireFeature: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));
jest.mock('../../src/utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

import {
  todayRange, dayStartOf, dayEndOf, startOfBusinessMonth, todayBusinessDate,
} from '../../src/utils/businessDate';
import { buildTallyVoucherXml } from '../../src/services/tallyXmlBuilder';
import Order from '../../src/models/Order';
import reportRoutes from '../../src/routes/reportRoutes';

const NOW = new Date('2026-12-01T20:00:00.000Z');          // 01:30 IST, Wednesday 2 Dec 2026
const iso = (d: Date) => d.toISOString();

beforeAll(() => { jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate'] }); });
afterAll(() => { jest.useRealTimers(); });

describe('P4-RPT-11: the hotel\'s day on a server that runs in UTC', () => {
  it('on a UTC clock the old "start of today" was 05:30 IST on the previous day', () => {
    if (new Date().getTimezoneOffset() !== 0) return;      // only meaningful on a UTC clock (CI / TZ=UTC)
    const old = new Date(); old.setHours(0, 0, 0, 0);       // the old "start of today"
    expect(iso(old)).toBe('2026-12-01T00:00:00.000Z');     // 05:30 IST on 1 Dec: yesterday's
  });

  it('"today" is 2 Dec IST, 00:00 → 23:59:59.999', () => {
    expect(todayBusinessDate()).toBe('2026-12-02');
    const { start, end } = todayRange();
    expect(iso(start)).toBe('2026-12-01T18:30:00.000Z');
    expect(iso(end)).toBe('2026-12-02T18:29:59.999Z');
  });

  it('a requested day covers the whole of that day in IST, from midnight', () => {
    expect(iso(dayStartOf('2026-12-01'))).toBe('2026-11-30T18:30:00.000Z');
    expect(iso(dayEndOf('2026-12-01'))).toBe('2026-12-01T18:29:59.999Z');
    // an instant means the IST day it falls in
    expect(iso(dayStartOf(new Date('2026-12-01T20:00:00Z')))).toBe('2026-12-01T18:30:00.000Z');
    expect(iso(dayStartOf('2026-12-01T20:00:00.000Z'))).toBe('2026-12-01T18:30:00.000Z');
    // a date stored as UTC midnight (date-only fields) stays inside its own day
    const stored = new Date('2026-12-01');
    expect(stored >= dayStartOf('2026-12-01') && stored <= dayEndOf('2026-12-01')).toBe(true);
    expect(stored >= dayStartOf('2026-12-02')).toBe(false);
  });

  it('bad input still gives an Invalid Date, as before', () => {
    expect(isNaN(dayStartOf('not-a-date').getTime())).toBe(true);
    expect(isNaN(dayEndOf('2026-13-45').getTime())).toBe(true);
  });

  it('months start on the 1st in IST, also across a year', () => {
    expect(iso(startOfBusinessMonth())).toBe('2026-11-30T18:30:00.000Z');          // 1 Dec 00:00 IST
    expect(iso(startOfBusinessMonth(undefined, -12))).toBe('2025-11-30T18:30:00.000Z');
    // 00:30 IST on 1 Jan is still 31 Dec in UTC
    expect(iso(startOfBusinessMonth(undefined, 0, new Date('2026-12-31T19:00:00Z')))).toBe('2026-12-31T18:30:00.000Z');
  });

  it('the Modifiers report asks the database for the IST days', async () => {
    const spy = jest.spyOn(Order, 'aggregate')
      .mockImplementation((() => ({ option: () => Promise.resolve([]) })) as never);
    const layer = (reportRoutes as any).stack.find((l: any) => l.route?.path === '/modifiers');
    const handler = layer.route.stack[layer.route.stack.length - 1].handle;
    const call = async (query: Record<string, string>) => {
      spy.mockClear();
      const res: any = { statusCode: 200, body: undefined };
      res.status = (c: number) => { res.statusCode = c; return res; };
      res.json = (b: unknown) => { res.body = b; return res; };
      await handler({ query, hotelId: '64b000000000000000000001' }, res);
      expect(res.statusCode).toBe(200);
      const match = (spy.mock.calls[0][0] as any[]).find(s => s.$match)?.$match;
      return { from: iso(match.createdAt.$gte), to: iso(match.createdAt.$lte) };
    };

    // no dates: this month so far, up to the end of today (2 Dec IST). The old code stopped at the end of
    // 1 Dec UTC (05:29 IST on 2 Dec), so a sale at 01:00 IST today was missing.
    expect(await call({})).toEqual({ from: '2026-11-30T18:30:00.000Z', to: '2026-12-02T18:29:59.999Z' });
    // one chosen day: midnight to midnight IST (old: 05:30 → 05:29 IST next day)
    expect(await call({ from: '2026-12-01', to: '2026-12-01' })).toEqual({
      from: '2026-11-30T18:30:00.000Z', to: '2026-12-01T18:29:59.999Z',
    });
    spy.mockRestore();
  });

  it('a Tally voucher for a sale at 00:30 IST carries that IST date', () => {
    const xml = buildTallyVoucherXml({
      guid: 'g-1', companyName: 'Test Co', voucherType: 'Sales', voucherNumber: 'S-1',
      voucherDate: new Date('2026-12-01T19:00:00.000Z'),   // 00:30 IST on 2 Dec
      narration: 'test', ledgerEntries: [{ ledgerName: 'Cash', amount: 100 }, { ledgerName: 'Sales', amount: -100 }],
    });
    expect(xml).toContain('<DATE>20261202</DATE>');         // old code: 20261201
  });

  it('no route or service takes day boundaries from the server clock any more', () => {
    const SRC = path.join(__dirname, '../../src');
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== '__tests__') walk(p); continue; }
        if (!p.endsWith('.ts')) continue;
        fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach((line, i) => {
          if (/\.setHours\(/.test(line) || /new Date\(\s*\w+\.getFullYear\(\)/.test(line)) {
            offenders.push(`${path.relative(SRC, p)}:${i + 1}`);
          }
        });
      }
    };
    walk(SRC);
    expect(offenders).toEqual([]);
  });
});
