// Owner decision (28 Nov 2026): the part of a bill paid by gift voucher or wallet counts as a sale.
// Sale value = grandTotal + giftVoucherAmount + walletAmount − refundAmount. The server already takes
// the voucher and wallet off grandTotal when the order is placed, so they are added back once.
// Money by method (cash / UPI / card) stays bill-less-refund: the voucher part is not cash.
import fs from 'fs';
import path from 'path';
import { SALE_VALUE, NET_TOTAL, TENDERS_AT_ORDER } from '../../src/utils/paidOrder';
import { saleValueExpr } from '../../src/utils/financeDefinitions';

// Evaluates the small subset of MongoDB expressions these use ($add, $subtract, $ifNull, '$field').
function evalExpr(e: any, doc: Record<string, any>): number {
  if (typeof e === 'number') return e;
  if (typeof e === 'string' && e.startsWith('$')) return doc[e.slice(1)];
  if (e && typeof e === 'object') {
    if ('$add' in e) return e.$add.reduce((s: number, x: any) => s + evalExpr(x, doc), 0);
    if ('$subtract' in e) return evalExpr(e.$subtract[0], doc) - evalExpr(e.$subtract[1], doc);
    if ('$ifNull' in e) { const v = evalExpr(e.$ifNull[0], doc); return v ?? evalExpr(e.$ifNull[1], doc); }
  }
  throw new Error(`unsupported expression ${JSON.stringify(e)}`);
}
const r2 = (n: number) => Math.round(n * 100) / 100;
const src = (f: string) => fs.readFileSync(path.join(__dirname, '../../src', f), 'utf8');

describe('Sale value counts the gift voucher / wallet part (owner decision 28 Nov 2026)', () => {
  it('a ₹500 bill paid ₹200 by voucher is a ₹500 sale; only ₹300 is money by method', () => {
    const o = { grandTotal: 300, giftVoucherAmount: 200, walletAmount: 0, refundAmount: 0 };
    expect(r2(evalExpr(SALE_VALUE, o))).toBe(500);
    expect(r2(evalExpr(NET_TOTAL, o))).toBe(300);
  });

  it('voucher and wallet together, then a refund, to the paisa', () => {
    const o = { grandTotal: 102.4, giftVoucherAmount: 100, walletAmount: 49.6, refundAmount: 50.25 };
    expect(r2(evalExpr(TENDERS_AT_ORDER, o))).toBe(149.6);
    expect(r2(evalExpr(SALE_VALUE, o))).toBe(201.75);
  });

  it('older orders without voucher / wallet / refund fields keep their bill value', () => {
    expect(evalExpr(SALE_VALUE, { grandTotal: 294 })).toBe(294);
  });

  it('every sales report uses the same sale value', () => {
    expect(saleValueExpr).toBe(SALE_VALUE);
    const fd = src('utils/financeDefinitions.ts');
    expect(fd).toMatch(/grossSales:\s+r2\(r2\(s\?\.billGross\) \+ r2\(s\?\.voucherAtOrder\) \+ r2\(s\?\.walletAtOrder\)\)/);
    // revenue figures outside salesReport: finance trend, customer spend, Super Admin revenue
    for (const f of ['routes/financeRoutes.ts', 'routes/orderRoutes.ts', 'routes/superAdminRoutes.ts']) {
      expect(src(f)).not.toMatch(/\bNET_TOTAL\b/);
      expect(src(f)).toMatch(/\bSALE_VALUE\b/);
    }
    // multi-branch org summary
    const rr = src('routes/reportRoutes.ts');
    expect(rr).toMatch(/totalSales:\s+\{ \$sum: saleValueExpr \}/);
    expect(rr).toMatch(/avgOrder:\s+\{ \$avg: saleValueExpr \}/);
  });
});
