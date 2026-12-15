// Order numbers carry a date (ORD-20261202-001) and the count restarts each day. The date was the
// UTC date, so on a server running in UTC a bill at 01:00 IST on 2 Dec was numbered ORD-20261201-…
// and the count restarted at 05:30 IST instead of midnight. The same applied to aggregator (AGG-),
// QR and kiosk orders, and to the month in purchase invoice numbers (PINV-YYYYMM-). These tests run
// the process clock in UTC, as on the live server (on Windows start jest with TZ=UTC).
process.env.TZ = 'UTC';

import fs from 'fs';
import path from 'path';

jest.mock('../../src/models/DailyCounter', () => ({
  __esModule: true,
  default: { findOneAndUpdate: jest.fn() },
}));
jest.mock('../../src/utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../src/server', () => ({ io: { to: () => ({ emit: jest.fn() }) } }));   // not needed here; keeps the server from starting

import DailyCounter from '../../src/models/DailyCounter';
import { businessDayStamp } from '../../src/utils/businessDate';
import { generateOrderNumber } from '../../src/routes/orderRoutes';

const HOTEL = '64b000000000000000000001';
const counter = DailyCounter.findOneAndUpdate as jest.Mock;

afterEach(() => { jest.useRealTimers(); counter.mockReset(); });

const at = (iso: string) => jest.useFakeTimers({ now: new Date(iso), doNotFake: ['nextTick', 'setImmediate'] });

describe('order numbers use the hotel\'s day (IST), not the UTC date', () => {
  it('the date stamp is the IST day at both ends of the night', () => {
    expect(businessDayStamp(new Date('2026-12-01T19:30:00Z'))).toBe('20261202');   // 01:00 IST, 2 Dec
    expect(businessDayStamp(new Date('2026-12-01T18:29:59Z'))).toBe('20261201');   // 23:59 IST, 1 Dec
    expect(businessDayStamp(new Date('2026-12-01T18:30:00Z'))).toBe('20261202');   // midnight IST
    expect(businessDayStamp(new Date('2026-12-31T19:00:00Z')).slice(0, 6)).toBe('202701');   // 00:30 IST, 1 Jan
  });

  it('a bill at 01:00 IST on 2 Dec is numbered ORD-20261202-… and counts on 2 Dec', async () => {
    at('2026-12-01T19:30:00Z');
    counter.mockResolvedValue({ seq: 1 });
    await expect(generateOrderNumber(HOTEL)).resolves.toBe('ORD-20261202-001');   // old code: ORD-20261201-0xx
    expect(counter.mock.calls[0][0]).toEqual({ key: `ORD-20261202-${HOTEL}` });
  });

  it('the count for a day runs from midnight IST: 23:59 IST still counts on the same day', async () => {
    at('2026-12-02T18:29:00Z');                      // 23:59 IST, 2 Dec
    counter.mockResolvedValue({ seq: 57 });
    await expect(generateOrderNumber(HOTEL)).resolves.toBe('ORD-20261202-057');
    expect(counter.mock.calls[0][0]).toEqual({ key: `ORD-20261202-${HOTEL}` });
  });

  it('no date-stamped number is built from the UTC date any more', () => {
    const SRC = path.join(__dirname, '../../src');
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== '__tests__') walk(p); continue; }
        if (!p.endsWith('.ts')) continue;
        const text = fs.readFileSync(p, 'utf8');
        if (!text.includes('DailyCounter')) continue;   // only files that hand out numbers
        text.split(/\r?\n/).forEach((line, i) => {
          if (/toISOString\(\)\.slice\(0,\s*(7|10)\)\.replace\(/.test(line)) offenders.push(`${path.relative(SRC, p)}:${i + 1}`);
        });
      }
    };
    walk(SRC);
    expect(offenders).toEqual([]);
  });
});
