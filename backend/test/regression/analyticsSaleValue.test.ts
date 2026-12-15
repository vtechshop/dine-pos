// Owner request (30 Nov 2026): the AI / analytics figures must count the gift voucher / wallet part
// of a bill and take off refunds, like the reports (SALE_VALUE, owner decision 28 Nov 2026).
// The real aggregation pipelines are captured and run here over sample orders by a small
// evaluator, so the numbers below are what the database would return.
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';

// ─── A tiny in-memory runner for the pipeline stages these modules use ──────────
let DOCS: any[] = [];
const field = (doc: any, p: string) => p.split('.').reduce((v, k) => (v == null ? undefined : v[k]), doc);
const same = (a: any, b: any) => (a == null && b == null) || (a != null && b != null && String(a) === String(b));

function ev(e: any, doc: any): any {
  if (typeof e === 'string' && e.startsWith('$')) return field(doc, e.slice(1));
  if (Array.isArray(e)) return e.map(x => ev(x, doc));
  if (e === null || typeof e !== 'object' || e instanceof Date) return e;
  const [op] = Object.keys(e);
  const a = e[op];
  const args = () => (Array.isArray(a) ? a : [a]).map((x: any) => ev(x, doc));
  switch (op) {
    case '$add':      return args().reduce((s: number, x: number) => s + (x ?? 0), 0);
    case '$subtract': { const [x, y] = args(); return x - y; }
    case '$ifNull':   { const [x, y] = args(); return x ?? y; }
    case '$cond':     return ev(a[0], doc) ? ev(a[1], doc) : ev(a[2], doc);
    case '$and':      return args().every(Boolean);
    case '$not':      return !args()[0];
    case '$eq':       { const [x, y] = args(); return same(x, y); }
    case '$ne':       { const [x, y] = args(); return !same(x, y); }
    case '$gt':       { const [x, y] = args(); return x != null && x > y; }
    case '$in':       { const [x, list] = args(); return list.some((v: any) => same(v, x)); }
    default: throw new Error(`unsupported expression ${op}`);
  }
}

function matches(doc: any, q: any): boolean {
  return Object.entries(q).every(([k, cond]: [string, any]) => {
    if (k === '$or') return cond.some((c: any) => matches(doc, c));
    const v = field(doc, k);
    const isOps = cond && typeof cond === 'object' && !(cond instanceof Date) && !(cond instanceof mongoose.Types.ObjectId)
      && Object.keys(cond).every(o => o.startsWith('$'));
    if (!isOps) return same(v, cond);
    return Object.entries(cond).every(([op, x]: [string, any]) => {
      switch (op) {
        case '$ne':  return !same(v, x);
        case '$gt':  return v != null && v > x;
        case '$gte': return v != null && v >= x;
        case '$lte': return v != null && v <= x;
        case '$nin': return !x.some((y: any) => same(y, v));
        default: throw new Error(`unsupported query ${op}`);
      }
    });
  });
}

function run(pipeline: any[]): any[] {
  let rows = DOCS;
  for (const stage of pipeline) {
    const [name] = Object.keys(stage);
    if (name === '$match') rows = rows.filter(d => matches(d, stage.$match));
    else if (name === '$group') {
      const { _id, ...acc } = stage.$group;
      const groups = new Map<string, any>();
      for (const d of rows) {
        const key = _id === null ? null : ev(_id, d);
        const g = groups.get(String(key)) ?? { _id: key };
        for (const [f, spec] of Object.entries(acc) as [string, any][]) {
          if (!('$sum' in spec)) throw new Error(`unsupported accumulator in ${f}`);
          g[f] = (g[f] ?? 0) + (ev(spec.$sum, d) ?? 0);
        }
        groups.set(String(key), g);
      }
      rows = [...groups.values()];
    } else if (name === '$unwind' || name === '$sort' || name === '$limit') {
      return []; // item rankings are not under test here
    } else throw new Error(`unsupported stage ${name}`);
  }
  return rows;
}

// ─── Mocks: Order runs on DOCS; side effects are captured ───────────────────────
const upserts: any[] = [];
jest.mock('../../src/models/Order', () => ({
  __esModule: true,
  default: {
    aggregate: jest.fn((p: any[]) => {
      const out: any = Promise.resolve(run(p));
      out.option = () => out;
      return out;
    }),
    distinct: jest.fn().mockResolvedValue([]),
  },
}));
jest.mock('../../src/models/HourlyMetrics', () => ({
  ...jest.requireActual('../../src/models/HourlyMetrics'),   // keeps the sub-schemas DailySnapshot reuses
  __esModule: true,
  default: { findOneAndUpdate: jest.fn((...a: any[]) => { upserts.push(a); return Promise.resolve(null); }), aggregate: jest.fn().mockResolvedValue([]) },
}));
jest.mock('../../src/utils/schedulerLock', () => ({
  acquireSchedulerLock: jest.fn().mockResolvedValue(true),
  releaseSchedulerLock: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../src/utils/aiMetricsCache', () => ({ setHotMetrics: jest.fn(), upsertLeaderboard: jest.fn() }));
jest.mock('../../src/utils/geminiNarrative', () => ({ generateNarrative: jest.fn().mockResolvedValue(null) }));
jest.mock('../../src/utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

import { aggregateHotelHour } from '../../src/workers/hourlyAggregator';
import { buildStaffAnalytics } from '../../src/services/staffAnalytics';
import { toolGetDiscounts, toolGetRefunds, toolGetCustomerMetrics } from '../../src/services/chatTools';

const HOTEL = new mongoose.Types.ObjectId();
const GUEST = new mongoose.Types.ObjectId();
const AT = new Date('2026-11-29T06:30:00.000Z');   // 12:00 IST, 29 Nov
const r2 = (n: number) => Math.round(n * 100) / 100;

// A ₹500 bill paid ₹200 by voucher; a ₹189 bill with ₹89 refunded; a cancelled ₹150 bill (₹50 by
// wallet, ₹100 refunded); a plain ₹252 bill. Sales = 500 + 100 + 252 = ₹852.
const order = (o: any) => ({ hotelId: HOTEL, createdAt: AT, cashierId: 'Cash Kiran', discountAmount: 0, ...o });
const SAMPLE = [
  order({ status: 'completed', paymentMethod: 'cash', orderSource: 'dine-in',  grandTotal: 300, giftVoucherAmount: 200, discountAmount: 60, guestId: GUEST }),
  order({ status: 'completed', paymentMethod: 'upi',  orderSource: 'takeaway', grandTotal: 189, refundAmount: 89, guestId: GUEST }),
  order({ status: 'cancelled', paymentMethod: 'card', orderSource: 'qr',       grandTotal: 100, walletAmount: 50, refundAmount: 100 }),
  order({ status: 'completed', paymentMethod: 'card', orderSource: 'dine-in',  grandTotal: 252 }),
];
beforeEach(() => { DOCS = SAMPLE; upserts.length = 0; });

describe('Analytics use the shared sale value (voucher / wallet part counted, refunds taken off)', () => {
  it('hourly figures (feed the daily snapshots, AI revenue, forecasts and alerts)', async () => {
    await aggregateHotelHour(HOTEL, new Date('2026-11-29T06:00:00.000Z'), new Date('2026-11-29T06:59:59.999Z'));
    const set = upserts[0][1].$set;
    expect(set.orderCount).toBe(3);
    expect(set.revenue).toBe(852);
    expect(set.avgOrderValue).toBe(284);
    expect(set.cancelledRevenue).toBe(150);                                   // full bill incl. wallet part
    expect(set.paymentBreakdown).toEqual({ cash: 300, upi: 100, card: 252, split: 0 }); // money: bill − refund
    expect(set.sourceBreakdown).toEqual({ dineIn: 752, takeaway: 100, qr: 0, swiggy: 0, zomato: 0, other: 0 });
  });

  it('staff analytics: revenue, average bill and discount rate', async () => {
    const report: any = await buildStaffAnalytics(String(HOTEL));
    const s = report.staff.find((x: any) => x.cashierId === 'Cash Kiran');
    expect(s.totalRevenue).toBe(852);
    expect(s.avgOrderValue).toBe(284);
    expect(s.avgDiscountPct).toBe(r2((60 / (500 + 189 + 150 + 252)) * 100));  // discount ÷ full bills
    expect(report.totalRevenue).toBe(852);
  });

  it('AI chat: discounts, customers and refunds', async () => {
    const day = { startDate: '2026-11-29', endDate: '2026-11-29' };
    const disc: any = await toolGetDiscounts(String(HOTEL), day);
    expect(disc.totalRevenue).toBe(852);
    expect(disc.discountRate).toBe(6.6);                                      // 60 ÷ (852 + 60)
    const cust: any = await toolGetCustomerMetrics(String(HOTEL), day);
    expect(cust.avgSpendPerGuest).toBe(600);                                  // 500 + 100, one guest
    const ref: any = await toolGetRefunds(String(HOTEL), day);
    expect(ref).toMatchObject({ cancelledOrders: 1, cancelledValue: 150, refundedOrders: 2, refundedAmount: 189 });
  });

  it('every analytics revenue figure uses the shared definitions', () => {
    const src = (f: string) => fs.readFileSync(path.join(__dirname, '../../src', f), 'utf8');
    for (const f of ['services/anomalyDetector.ts', 'services/staffAnalytics.ts', 'routes/inventoryIntelligenceRoutes.ts', 'workers/hourlyAggregator.ts', 'services/chatTools.ts']) {
      expect(src(f)).toMatch(/\bSALE_VALUE\b/);
      expect(src(f)).not.toMatch(/\$sum: \{ \$cond: \[[^\n]*'\$grandTotal'/);  // no plain-bill revenue sums
      expect(src(f)).not.toMatch(/\$sum: '\$grandTotal'/);
    }
    // multi-branch summary: money by method is bill less refund
    expect(src('routes/reportRoutes.ts')).toMatch(/cashTotal:\s+\{ \$sum: \{ \$cond: \[\{ \$eq: \['\$paymentMethod', 'cash'\] \}, NET_TOTAL, 0\] \} \}/);
  });
});
