/**
 * GSTR-1 export: the portal-upload file and the list of things the owner / accountant must check.
 *
 * The file carries only what the portal format knows. Everything else goes in `notes`, never in
 * the file, because the portal refuses unknown sections.
 *
 *  - Sales basis is statutoryMatch(): completed orders by creation day. Bill amounts are used as
 *    billed (tax on the price before discount); discounts and refunds are reported in the notes
 *    and NOT subtracted until the accountant confirms how to treat them.
 *  - Swiggy / Zomato orders are left out of the file: the platform pays that tax (section 9(5))
 *    and the hotel declares them in Table 14, which needs the platform's own GSTIN.
 */
import mongoose from 'mongoose';
import Order from '../models/Order';
import { statutoryMatch, orderDiscountExpr, PLATFORM_SOURCES } from './financeDefinitions';

const r2 = (n: unknown) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const inr = (n: number) => `₹${r2(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** SAC for restaurant service, used for items without a usable HSN / SAC of their own. */
export const RESTAURANT_SAC = '996331';
const PORTAL_RATES = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40];
const MAX_DOC_NO = 16;

export const isGstin = (v: string) => /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v);

/** A usable HSN / SAC (4, 6 or 8 digits), or '' when it is not one. */
export function cleanHsn(raw: unknown): string {
  const code = String(raw ?? '').replace(/[\s.\-]/g, '');
  return /^(\d{4}|\d{6}|\d{8})$/.test(code) ? code : '';
}

const lastDayOf = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/**
 * Filing period for [from, to] (YYYY-MM-DD): one month, or one full GST quarter (filed under its
 * last month). Returns null for any other range, because a file belongs to a single period.
 */
export function filingPeriod(from: string, to: string): { fp: string; full: boolean } | null {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  if (from > to || fy !== ty) return null;
  const full = fd === 1 && td === lastDayOf(ty, tm);
  const fp = `${String(tm).padStart(2, '0')}${ty}`;
  if (fm === tm) return { fp, full };
  return full && fm % 3 === 1 && tm === fm + 2 ? { fp, full } : null;
}

export interface DocRow { num: number; from: string; to: string; totnum: number; cancel: number; net_issue: number }

/**
 * Table 13 rows: one per number series (ORD-20261201-, ...). Numbers missing inside a series were
 * used but never became a bill, so they count as cancelled.
 */
export function documentRows(orders: { orderNumber: string; status: string }[]): { rows: DocRow[]; unreadable: number } {
  const series = new Map<string, { min: number; max: number; from: string; to: string; live: number }>();
  let unreadable = 0;
  for (const o of orders) {
    const m = /^(.*?)(\d{1,9})$/.exec(o.orderNumber ?? '');
    if (!m) { unreadable++; continue; }
    const n = Number(m[2]);
    const live = o.status === 'cancelled' ? 0 : 1;
    const s = series.get(m[1]);
    if (!s) { series.set(m[1], { min: n, max: n, from: o.orderNumber, to: o.orderNumber, live }); continue; }
    if (n < s.min) { s.min = n; s.from = o.orderNumber; }
    if (n > s.max) { s.max = n; s.to = o.orderNumber; }
    s.live += live;
  }
  const rows = [...series.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, s], i) => {
    const totnum = s.max - s.min + 1;
    return { num: i + 1, from: s.from, to: s.to, totnum, cancel: totnum - s.live, net_issue: s.live };
  });
  return { rows, unreadable };
}

interface ItemGroup {
  _id: { saved: string; product: string; rt: number };
  name: string; qty: number; txval: number; tax: number;
}

/** B2CS (taxed sales per rate), nil-rated total and one HSN row per code + rate. */
export function buildSections(groups: ItemGroup[], stateCode: string) {
  const byRate = new Map<number, { txval: number; tax: number }>();
  const byHsn = new Map<string, { hsn: string; rt: number; name: string; qty: number; txval: number; tax: number }>();
  const badHsn = new Set<string>();
  let nil = 0;

  for (const g of groups) {
    const rt = Number(g._id.rt) || 0;
    const own = cleanHsn(g._id.saved) || cleanHsn(g._id.product);
    if (!own && (g._id.saved || g._id.product)) badHsn.add(g.name);
    const hsn = own || RESTAURANT_SAC;

    if (rt > 0) {
      const r = byRate.get(rt) ?? { txval: 0, tax: 0 };
      r.txval += g.txval; r.tax += g.tax;
      byRate.set(rt, r);
    } else nil += g.txval;

    const key = `${hsn}|${rt}`;
    const h = byHsn.get(key) ?? { hsn, rt, name: g.name, qty: 0, txval: 0, tax: 0 };
    h.qty += g.qty; h.txval += g.txval; h.tax += g.tax;
    if (g.name < h.name) h.name = g.name;
    byHsn.set(key, h);
  }

  const b2cs = [...byRate.entries()].sort(([a], [b]) => a - b).map(([rt, r]) => ({
    camt: r2(r.tax / 2), csamt: 0, iamt: 0, pos: stateCode, rt, samt: r2(r.tax / 2),
    sply_ty: 'INTRA', txval: r2(r.txval), typ: 'OE',
  }));

  const hsn_b2c = [...byHsn.values()]
    .sort((a, b) => (a.hsn === b.hsn ? a.rt - b.rt : a.hsn < b.hsn ? -1 : 1))
    .map((h, i) => {
      const service = h.hsn.startsWith('99');
      const desc = h.hsn.startsWith('9963') ? 'Restaurant Services' : h.name.slice(0, 30);
      return {
        num: i + 1, hsn_sc: h.hsn, desc,
        // Services carry no unit: the portal expects NA and no quantity for codes starting 99.
        uqc: service ? 'NA' : 'OTH', qty: service ? 0 : r2(h.qty),
        val: r2(h.txval + h.tax), txval: r2(h.txval), iamt: 0,
        camt: r2(h.tax / 2), samt: r2(h.tax / 2), csamt: 0, rt: h.rt,
      };
    });

  return {
    b2cs, hsn_b2c, nil: r2(nil), badHsn: [...badHsn],
    badRates: [...byRate.keys()].filter(rt => !PORTAL_RATES.includes(rt)),
  };
}

export async function buildGstr1(opts: {
  hotelId: mongoose.Types.ObjectId; gstin: string; fp: string; fullPeriod: boolean; from: Date; to: Date;
}) {
  const { hotelId, gstin, fp, from, to } = opts;
  const own = { ...statutoryMatch(hotelId, from, to), orderSource: { $nin: PLATFORM_SOURCES } };
  const limit = { maxTimeMS: 30_000 };
  const lineValue = { $multiply: ['$items.price', '$items.quantity'] };

  const [groups, platform, adjust, orders] = await Promise.all([
    Order.aggregate([
      { $match: own },
      { $unwind: '$items' },
      {
        $lookup: {
          from: 'products', localField: 'items.product', foreignField: '_id',
          pipeline: [{ $project: { hsnCode: 1 } }], as: '_prod',
        },
      },
      {
        $group: {
          _id: {
            saved:   { $ifNull: ['$items.hsnCode', ''] },
            product: { $ifNull: [{ $arrayElemAt: ['$_prod.hsnCode', 0] }, ''] },
            rt:      { $ifNull: ['$items.taxPercent', 0] },
            name:    '$items.productName',
          },
          qty:   { $sum: '$items.quantity' },
          txval: { $sum: lineValue },
          tax:   { $sum: { $ifNull: ['$items.taxAmount', 0] } },
        },
      },
      { $set: { name: { $ifNull: ['$_id.name', ''] } } },
    ]).option(limit) as Promise<ItemGroup[]>,
    Order.aggregate([
      { $match: { ...statutoryMatch(hotelId, from, to), orderSource: { $in: PLATFORM_SOURCES } } },
      { $set: { _value: { $sum: { $map: { input: '$items', in: { $multiply: ['$$this.price', '$$this.quantity'] } } } } } },
      { $group: { _id: '$orderSource', orders: { $sum: 1 }, value: { $sum: '$_value' }, tax: { $sum: { $sum: '$items.taxAmount' } } } },
      { $sort: { _id: 1 } },
    ]).option(limit) as Promise<{ _id: string; orders: number; value: number; tax: number }[]>,
    Order.aggregate([
      { $match: own },
      {
        $group: {
          _id: null,
          discount: { $sum: orderDiscountExpr },
          refund:   { $sum: { $ifNull: ['$refundAmount', 0] } },
          delivery: { $sum: { $ifNull: ['$deliveryFee', 0] } },
        },
      },
    ]).option(limit) as Promise<{ discount: number; refund: number; delivery: number }[]>,
    Order.find({ hotelId, createdAt: { $gte: from, $lte: to } })
      .select('orderNumber status').maxTimeMS(30_000).lean() as unknown as Promise<{ orderNumber: string; status: string }[]>,
  ]);

  const s = buildSections(groups, gstin.slice(0, 2));
  const docs = documentRows(orders);
  const open = orders.filter(o => o.status !== 'completed' && o.status !== 'cancelled').length;
  const adj = adjust[0] ?? { discount: 0, refund: 0, delivery: 0 };

  const notes: string[] = [];
  if (!opts.fullPeriod) notes.push('The dates do not cover the full month. Export again after the month ends, before filing.');
  if (open) notes.push(`${open} order(s) are not completed, so their sales are not in this file. Complete or cancel them first.`);
  for (const p of platform) {
    const name = p._id.charAt(0).toUpperCase() + p._id.slice(1);
    notes.push(`${name}: ${p.orders} order(s), value ${inr(p.value)}, tax ${inr(p.tax)} are not in this file. Enter them on the portal in Table 14 (section 9(5)) with the ${name} GSTIN.`);
  }
  if (r2(adj.discount) > 0) notes.push(`Discounts of ${inr(adj.discount)} are not subtracted. Sales are shown before discount, the same as the tax on the bills. Ask your accountant.`);
  if (r2(adj.refund) > 0) notes.push(`Refunds of ${inr(adj.refund)} are not subtracted. Ask your accountant how to show them.`);
  if (r2(adj.delivery) > 0) notes.push(`Delivery charges of ${inr(adj.delivery)} are not in this file. Ask your accountant.`);
  if (s.nil > 0) notes.push(`0% items worth ${inr(s.nil)} are shown as nil-rated. If any of them are exempt or non-GST (such as liquor), correct Table 8 on the portal.`);
  if (s.badHsn.length) notes.push(`Wrong HSN code (must be 4, 6 or 8 digits), filed as restaurant service ${RESTAURANT_SAC}: ${s.badHsn.slice(0, 10).join(', ')}${s.badHsn.length > 10 ? ` and ${s.badHsn.length - 10} more` : ''}.`);
  if (s.badRates.length) notes.push(`The portal does not accept these tax rates: ${s.badRates.join('%, ')}%. Correct the tax on those items.`);
  if (docs.unreadable) notes.push(`${docs.unreadable} bill number(s) could not be counted in Table 13. Check Table 13 on the portal.`);
  if (docs.rows.some(d => d.to.length > MAX_DOC_NO)) notes.push(`Some bill numbers are longer than ${MAX_DOC_NO} characters. The portal may refuse them in Table 13.`);

  const file = {
    gstin,
    fp,
    version: 'GST3.1.7',
    hash: 'hash',
    b2b: [] as unknown[],
    b2cs: s.b2cs,
    ...(s.nil > 0 && { nil: { inv: [{ sply_ty: 'INTRAB2C', nil_amt: s.nil, expt_amt: 0, ngsup_amt: 0 }] } }),
    hsn: { hsn_b2b: [] as unknown[], hsn_b2c: s.hsn_b2c },
    ...(docs.rows.length > 0 && {
      doc_issue: { doc_det: [{ doc_num: 1, doc_typ: 'Invoices for outward supply', docs: docs.rows }] },
    }),
  };
  return { file, notes };
}
