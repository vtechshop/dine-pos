// AI "peak hour" / "busy hours" were shown and sent to the AI as UTC hours (e.g. "Peak Hour: 10:00"
// for a 3:30–4:30 PM IST rush). The stored hour buckets stay UTC hours (no data change); they are now
// labelled in hotel time (IST, UTC+5:30, so a bucket runs from :30 to :30). Kitchen speed by hour is
// computed live from orders, so it is grouped by the IST clock hour.
process.env.TZ = 'UTC';

import fs from 'fs';
import path from 'path';

jest.mock('../../src/utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
const mockNarrative = jest.fn();
jest.mock('../../src/utils/geminiNarrative', () => ({ generateNarrative: (p: string) => mockNarrative(p) }));

import Order from '../../src/models/Order';
import DailySnapshot from '../../src/models/DailySnapshot';
import { utcHourToLocalTime, utcHourRangeLabel } from '../../src/utils/businessDate';
import { toolGetOrders } from '../../src/services/chatTools';
import { buildKitchenAnalytics } from '../../src/services/kitchenAnalytics';

const HOTEL = '64b000000000000000000001';
afterEach(() => jest.restoreAllMocks());

describe('UTC hour buckets labelled in IST', () => {
  it('start time of a bucket', () => {
    expect(utcHourToLocalTime(0)).toBe('5:30 AM');
    expect(utcHourToLocalTime(10)).toBe('3:30 PM');
    expect(utcHourToLocalTime(18)).toBe('11:30 PM');
    expect(utcHourToLocalTime(19)).toBe('12:30 AM');   // crosses IST midnight
    expect(utcHourToLocalTime(24)).toBe('5:30 AM');    // hour + 1 at the end of the day wraps
  });

  it('range label', () => {
    expect(utcHourRangeLabel(10)).toBe('3:30 PM–4:30 PM IST');
    expect(utcHourRangeLabel(23)).toBe('4:30 AM–5:30 AM IST');
    expect(utcHourRangeLabel(10, 'UTC')).toBe('10:00 AM–11:00 AM UTC');
  });
});

describe('AI chat: peak hour of a period', () => {
  it('is given in IST, not as a bare UTC hour number', async () => {
    const hourlyOrders = Array(24).fill(0);
    hourlyOrders[10] = 9;   // busiest UTC hour 10 = 3:30–4:30 PM IST
    hourlyOrders[4] = 2;
    const snaps = [{ date: '2026-12-08', totalOrders: 11, cancelledOrders: 0, avgOrderValue: 300, hourlyOrders }];
    jest.spyOn(DailySnapshot, 'find').mockReturnValue({ sort: () => ({ lean: async () => snaps }) } as never);
    const out = await toolGetOrders(HOTEL, { startDate: '2026-12-08' });
    expect(out.peakHour).toBe('3:30 PM–4:30 PM IST');
  });
});

describe('Kitchen speed by hour', () => {
  it('groups orders by the IST clock hour and tells the AI IST hours', async () => {
    const spy = jest.spyOn(Order, 'aggregate')
      .mockResolvedValueOnce([
        { _id: 15, orderCount: 6, avgFulfillmentMin: 12, minFulfillmentMin: 8, maxFulfillmentMin: 20,
          fulfillmentValues: [8, 10, 12, 12, 14, 20], slaBreaches: 0, totalInWindow: 6 },
      ] as never)
      .mockResolvedValueOnce([{ _id: 'Veg Biryani', orderCount: 6 }] as never);
    mockNarrative.mockResolvedValue(null);

    const report = await buildKitchenAnalytics(HOTEL);

    const pipeline = spy.mock.calls[0][0] as any[];
    const add = pipeline.find(s => s.$addFields)?.$addFields;
    expect(add.hour).toEqual({ $hour: { date: '$createdAt', timezone: 'Asia/Kolkata' } });
    expect(report?.peakLoadHour).toBe(15);
    const prompt = mockNarrative.mock.calls[0][0] as string;
    expect(prompt).toContain('Peak load hour: 15:00 IST');
    expect(prompt).not.toMatch(/UTC/);
  });
});

describe('AI text no longer labels stored hours as UTC', () => {
  const src = (f: string) => fs.readFileSync(path.join(__dirname, '../../src/services', f), 'utf8');
  it.each(['dailyReport.ts', 'morningBriefBuilder.ts', 'forecastEngine.ts', 'anomalyDetector.ts', 'kitchenAnalytics.ts'])('%s', (f) => {
    const s = src(f);
    expect(s).not.toMatch(/\}:00 UTC/);                       // "${h}:00 UTC"
    expect(s).not.toMatch(/\$\{snap\.peakHour\}:00/);         // "${snap.peakHour}:00"
    expect(s).not.toMatch(/topPeakHours\.map\(\(h\) => `\$\{h\}:00`\)/);
  });
});
