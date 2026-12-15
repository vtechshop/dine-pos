// Owner request (10 Dec 2026): hotel reports for cancelled orders and delivery apps (Swiggy / Zomato).
// 1. IS_SALE_ORDER (expression form, used to split sales from unpaid / cancelled in one pipeline)
//    must agree with salesMatch() — the rule every sales report uses — for every kind of order.
// 2. Both routes stay admin-only, inside the caller's hotel, and use the shared money rules.
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import { IS_SALE_ORDER, SALE_VALUE } from '../../src/utils/paidOrder';
import { salesMatch } from '../../src/utils/financeDefinitions';

// ── tiny evaluators: aggregation expressions and $match queries over plain docs ──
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
    case '$and':      return args().every(Boolean);
    case '$or':       return args().some(Boolean);
    case '$eq':       { const [x, y] = args(); return same(x, y); }
    case '$ne':       { const [x, y] = args(); return !same(x, y); }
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
        case '$gte': return v >= x;
        case '$lte': return v <= x;
        default: throw new Error(`unsupported query op ${op}`);
      }
    });
  });
}

const hotelId = new mongoose.Types.ObjectId();
const day = new Date('2026-12-10T06:00:00Z');
const from = new Date('2026-12-09T18:30:00Z');
const to = new Date('2026-12-10T18:29:59.999Z');
const STATUSES = ['pending', 'payment_pending', 'preparing', 'ready', 'served', 'completed', 'cancelled'];
const PAYMENT_TIMES: any[] = [undefined, null, day];

describe('IS_SALE_ORDER agrees with salesMatch() for every status / payment state', () => {
  const rows: string[] = [];
  for (const status of STATUSES) {
    for (const paymentTime of PAYMENT_TIMES) {
      const doc: any = { hotelId, status, createdAt: day };
      if (paymentTime !== undefined) doc.paymentTime = paymentTime;
      const label = `${status} / paymentTime ${paymentTime === undefined ? 'missing' : paymentTime === null ? 'null' : 'set'}`;
      rows.push(label);
      test(label, () => {
        expect(!!ev(IS_SALE_ORDER, doc)).toBe(matches(doc, salesMatch(hotelId, from, to)));
      });
    }
  }
  test('covers 21 combinations', () => expect(rows).toHaveLength(21));
});

test('sale value of a refunded Swiggy order with a wallet part is exact to the paisa', () => {
  const doc = { grandTotal: 315.5, walletAmount: 20.25, giftVoucherAmount: 0, refundAmount: 15.75 };
  expect(Math.round(ev(SALE_VALUE, doc) * 100) / 100).toBe(320);
});

describe('report routes (source)', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../src/routes/reportRoutes.ts'), 'utf8');
  const block = (name: string) => {
    const start = src.indexOf(`router.get('/${name}'`);
    expect(start).toBeGreaterThan(-1);
    const next = src.indexOf('router.get(', start + 10);
    return src.slice(start, next === -1 ? undefined : next);
  };

  test('reports router stays admin-only and behind the reports feature', () => {
    expect(src).toMatch(/router\.use\(authMiddleware\);\s*router\.use\(requireAdmin\);\s*router\.use\(requireFeature\('reports'\)\);/);
  });

  test('cancellations: only this hotel, only cancelled, bill value, IST days', () => {
    const b = block('cancellations');
    expect(b).toContain('new mongoose.Types.ObjectId(req.hotelId!)');
    expect(b).toMatch(/\$match: \{ hotelId, status: 'cancelled', createdAt:/);
    expect(b).toContain('BILL_VALUE');
    expect(b).toContain('timezone: DEFAULT_TZ');
    expect(b).not.toMatch(/req\.(query|body)\.hotelId/);
  });

  test('delivery-apps: only this hotel, Swiggy/Zomato, shared sales rule, stored commission only, no payout', () => {
    const b = block('delivery-apps');
    expect(b).toContain('new mongoose.Types.ObjectId(req.hotelId!)');
    expect(b).toMatch(/orderSource: \{ \$in: \['swiggy', 'zomato'\] \}/);
    expect(b).toContain('sumIf(IS_SALE_ORDER, SALE_VALUE)');
    expect(b).toContain('sumIf(IS_SALE_ORDER, COMMISSION)');
    expect(src).toMatch(/const COMMISSION\s*=\s*\{ \$ifNull: \['\$platformCommission', 0\] \}/);
    expect(b).not.toMatch(/\bpayout\w*\s*:/i);   // no payout / settlement field in the response
    expect(b).not.toMatch(/req\.(query|body)\.hotelId/);
  });
});
