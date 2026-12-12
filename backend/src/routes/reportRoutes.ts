import { Router, Response } from 'express';
import { authMiddleware, requireAdmin, AuthRequest } from '../middleware/auth';
import { requireFeature } from '../middleware/requireFeature';
import Hotel from '../models/Hotel';
import Order from '../models/Order';
import Settings from '../models/Settings';
import GiftVoucher from '../models/GiftVoucher';
import CouponRedemption from '../models/CouponRedemption';
import PurchaseOrder from '../models/PurchaseOrder';
import GRN from '../models/GRN';
import VendorPayment from '../models/VendorPayment';
import VendorReturn from '../models/VendorReturn';
import Vendor from '../models/Vendor';
import mongoose from 'mongoose';
import { sendError } from '../utils/sendError';
import { isValidDateParam } from '../utils/dateParam';
import { logger } from '../utils/logger';
import { salesMatch, statutoryMatch, saleValueExpr } from '../utils/financeDefinitions';
import { PAID_ORDER, NET_TOTAL, IS_SALE_ORDER, SALE_VALUE, BILL_VALUE, REFUND_AMOUNT, money } from '../utils/paidOrder';
import { todayRange, dayStartOf, dayEndOf, startOfBusinessMonth, DEFAULT_TZ } from '../utils/businessDate';

const router = Router();
router.use(authMiddleware);
router.use(requireAdmin);
router.use(requireFeature('reports'));

// IST = UTC+05:30. Convert a YYYY-MM-DD string to the correct UTC Date for that
// day's start (00:00:00 IST) or end (23:59:59.999 IST) so MongoDB $match
// boundaries land on the right day regardless of server timezone.
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
function istDay(isoDate: string, endOfDay = false): Date {
  return new Date(isoDate + (endOfDay ? 'T23:59:59.999+05:30' : 'T00:00:00+05:30'));
}
function nowISTDateStr(): string {
  const ist = new Date(Date.now() + IST_OFFSET_MS);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${String(ist.getUTCDate()).padStart(2, '0')}`;
}
function thisMonthStartISTStr(): string {
  const ist = new Date(Date.now() + IST_OFFSET_MS);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

// GET /api/reports/gst?from=YYYY-MM-DD&to=YYYY-MM-DD
// Groups completed order items by tax rate, returns CGST/SGST breakdown
router.get('/gst', async (req: AuthRequest, res: Response) => {
  try {
    const { from, to } = req.query as { from?: string; to?: string };
    if (from && !isValidDateParam(from)) return res.status(400).json({ message: 'Invalid from date. Use YYYY-MM-DD.' });
    if (to   && !isValidDateParam(to))   return res.status(400).json({ message: 'Invalid to date. Use YYYY-MM-DD.' });
    const hotelId = new mongoose.Types.ObjectId(req.hotelId!);

    const fromStr  = from || thisMonthStartISTStr();
    const toStr    = to   || nowISTDateStr();
    const fromDate = istDay(fromStr, false);
    const toDate   = istDay(toStr, true);

    const rows = await Order.aggregate([
      {
        $match: {
          ...statutoryMatch(hotelId, fromDate, toDate),
        },
      },
      { $unwind: '$items' },
      {
        $group: {
          _id: '$items.taxPercent',
          taxableValue: { $sum: { $multiply: ['$items.price', '$items.quantity'] } },
          taxAmount:    { $sum: '$items.taxAmount' },
          totalItems:   { $sum: '$items.quantity' },
        },
      },
      { $sort: { _id: 1 } },
    ]).option({ maxTimeMS: 30_000 });

    const result = rows.map(r => ({
      taxPercent:   r._id as number,
      taxableValue: r.taxableValue as number,
      cgst:         (r.taxAmount as number) / 2,
      sgst:         (r.taxAmount as number) / 2,
      totalTax:     r.taxAmount as number,
      totalValue:   (r.taxableValue as number) + (r.taxAmount as number),
      totalItems:   r.totalItems as number,
    }));

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      from:              fromStr,
      to:                toStr,
      rows:              result,
      totalTaxableValue: result.reduce((s, r) => s + r.taxableValue, 0),
      totalCGST:         result.reduce((s, r) => s + r.cgst, 0),
      totalSGST:         result.reduce((s, r) => s + r.sgst, 0),
      totalTax:          result.reduce((s, r) => s + r.totalTax, 0),
      totalValue:        result.reduce((s, r) => s + r.totalValue, 0),
    });
  } catch (err) {
    logger.error('GST report error', { err });
    sendError(res, 500, 'Failed to generate GST report', err);
  }
});

// GET /api/reports/tally?from=YYYY-MM-DD&to=YYYY-MM-DD
// Order-level CSV export in Tally-compatible format (DD-MM-YYYY dates, CGST/SGST split)
router.get('/tally', async (req: AuthRequest, res: Response) => {
  try {
    const { from, to } = req.query as { from?: string; to?: string };
    if (from && !isValidDateParam(from)) return res.status(400).json({ message: 'Invalid from date. Use YYYY-MM-DD.' });
    if (to   && !isValidDateParam(to))   return res.status(400).json({ message: 'Invalid to date. Use YYYY-MM-DD.' });
    const hotelId = new mongoose.Types.ObjectId(req.hotelId!);

    const toStr    = to   || nowISTDateStr();
    const toDate   = istDay(toStr, true);

    // Cap range at 90 days to prevent loading years of orders into heap
    const maxFromMs  = toDate.getTime() - 90 * 24 * 60 * 60 * 1000;
    const defaultStr = thisMonthStartISTStr();
    const fromStr    = from || defaultStr;
    let fromDate     = istDay(fromStr, false);
    if (fromDate.getTime() < maxFromMs) fromDate = new Date(maxFromMs);

    const orders = await Order.find(
      statutoryMatch(hotelId, fromDate, toDate),
      { orderNumber: 1, createdAt: 1, servedAt: 1, completedAt: 1, customerName: 1, tableNumber: 1, paymentMethod: 1,
        subtotal: 1, taxTotal: 1, discountAmount: 1, grandTotal: 1, orderSource: 1,
        couponDiscount: 1, loyaltyDiscount: 1, paymentDiscount: 1, giftVoucherAmount: 1, walletAmount: 1 },
    ).sort({ createdAt: 1 }).lean();

    const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
    const ddmmyyyy = (d: Date) => {
      const ist = new Date(new Date(d).getTime() + IST_OFFSET_MS);
      return `${String(ist.getUTCDate()).padStart(2, '0')}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${ist.getUTCFullYear()}`;
    };

    const rows = (orders as any[]).map(o => ({
      date:        ddmmyyyy(o.createdAt),   // statutory basis: the day the order was created
      voucherNo:   o.orderNumber,
      party:       o.customerName || (o.tableNumber ? `Table ${o.tableNumber}` : 'Walk-in'),
      paymentMode: (o.paymentMethod || 'cash').toUpperCase(),
      subtotal:    +(o.subtotal || 0).toFixed(2),
      cgst:        +((o.taxTotal || 0) / 2).toFixed(2),
      sgst:        +((o.taxTotal || 0) / 2).toFixed(2),
      // Batch 2 (2D): a voucher balances — subtotal + CGST + SGST − discount = grandTotal (the
      // SALE value). All discounts are included (coupon, loyalty, discount at payment were
      // missing), and gift-voucher / wallet tenders are part of the sale value and shown apart.
      discount:    +((o.discountAmount || 0) + (o.couponDiscount || 0) + (o.loyaltyDiscount || 0) + (o.paymentDiscount || 0)).toFixed(2),
      grandTotal:  +((o.grandTotal || 0) + (o.giftVoucherAmount || 0) + (o.walletAmount || 0)).toFixed(2),
      voucherTender: +((o.giftVoucherAmount || 0) + (o.walletAmount || 0)).toFixed(2),
      narration:   `${o.orderSource || 'dine-in'} - Table ${o.tableNumber || 'Walk-in'}`,
    }));

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      from:         fromStr,
      to:           toStr,
      rows,
      totalOrders:  rows.length,
      totalRevenue: +rows.reduce((s, r) => s + r.grandTotal, 0).toFixed(2),
      totalTax:     +rows.reduce((s, r) => s + r.cgst + r.sgst, 0).toFixed(2),
    });
  } catch (err) {
    logger.error('Tally export error', { err });
    sendError(res, 500, 'Failed to generate Tally export', err);
  }
});

// GET /api/reports/gstr1-json?from=YYYY-MM-DD&to=YYYY-MM-DD
// Generates official GSTR-1 JSON in portal-upload format (GST3.1.7)
// B2B is empty (no customer GSTIN stored); B2CS covers all walk-in / dine-in sales
// HSN uses product.hsnCode; items without one fall under SAC 9963 (restaurant services)
router.get('/gstr1-json', async (req: AuthRequest, res: Response) => {
  try {
    const { from, to } = req.query as { from?: string; to?: string };
    if (from && !isValidDateParam(from)) return res.status(400).json({ message: 'Invalid from date. Use YYYY-MM-DD.' });
    if (to   && !isValidDateParam(to))   return res.status(400).json({ message: 'Invalid to date. Use YYYY-MM-DD.' });
    const hotelId = new mongoose.Types.ObjectId(req.hotelId!);

    const fromStr  = from || thisMonthStartISTStr();
    const toStr    = to   || nowISTDateStr();
    const fromDate = istDay(fromStr, false);
    const toDate   = istDay(toStr, true);

    // Cap at 92 days (~one quarter) to avoid heap pressure on large datasets
    const maxMs = 92 * 24 * 60 * 60 * 1000;
    if (toDate.getTime() - fromDate.getTime() > maxMs) {
      return res.status(400).json({ message: 'Date range cannot exceed 92 days for GSTR-1 export.' });
    }

    const settings = await Settings.findOne({ hotelId: req.hotelId }).maxTimeMS(10_000);
    const gstin    = (settings?.gstNumber || '').toUpperCase().trim();
    const stateCode = gstin.length >= 2 ? gstin.substring(0, 2) : '33';
    // fp (filing period) uses the IST month/year from the fromStr date string
    const fp = `${fromStr.slice(5, 7)}${fromStr.slice(0, 4)}`;

    const [agg] = await Order.aggregate([
      {
        $match: {
          ...statutoryMatch(hotelId, fromDate, toDate),
        },
      },
      { $unwind: '$items' },
      {
        $lookup: {
          from: 'products',
          localField: 'items.product',
          foreignField: '_id',
          pipeline: [{ $project: { hsnCode: 1, name: 1 } }],
          as: '_prod',
        },
      },
      {
        $set: {
          _rawHsn:   { $trim: { input: { $ifNull: [{ $arrayElemAt: ['$_prod.hsnCode', 0] }, ''] } } },
          _prodName: { $ifNull: [{ $arrayElemAt: ['$_prod.name', 0] }, '$items.productName'] },
          _taxable:  { $multiply: ['$items.price', '$items.quantity'] },
          _half:     { $divide: [{ $ifNull: ['$items.taxAmount', 0] }, 2] },
          _total:    { $add: [{ $multiply: ['$items.price', '$items.quantity'] }, { $ifNull: ['$items.taxAmount', 0] }] },
          _rt:       { $ifNull: ['$items.taxPercent', 0] },
        },
      },
      {
        $set: {
          _hsn:  { $cond: [{ $eq: ['$_rawHsn', ''] }, '9963', '$_rawHsn'] },
          _desc: { $cond: [{ $eq: ['$_rawHsn', ''] }, 'Restaurant Services', '$_prodName'] },
        },
      },
      {
        $facet: {
          b2cs: [
            { $match: { _rt: { $gt: 0 } } },
            { $group: { _id: '$_rt', txval: { $sum: '$_taxable' }, camt: { $sum: '$_half' }, samt: { $sum: '$_half' } } },
          ],
          hsn: [
            {
              $group: {
                _id:  { hsn: '$_hsn', rt: '$_rt', desc: '$_desc' },
                qty:  { $sum: '$items.quantity' },
                val:  { $sum: '$_total' },
                txval:{ $sum: '$_taxable' },
                camt: { $sum: '$_half' },
                samt: { $sum: '$_half' },
              },
            },
          ],
        },
      },
    ]).option({ maxTimeMS: 30_000 }) as [{ b2cs: any[]; hsn: any[] }];

    const b2cs = (agg?.b2cs ?? []).map((row: any) => ({
      camt:    +row.camt.toFixed(2),
      csamt:   0,
      iamt:    0,
      pos:     stateCode,
      rt:      row._id,
      samt:    +row.samt.toFixed(2),
      sply_ty: 'INTRA',
      txval:   +row.txval.toFixed(2),
      typ:     'OE',
    }));

    const hsnB2c = (agg?.hsn ?? []).map((row: any, idx: number) => ({
      num:    idx + 1,
      hsn_sc: row._id.hsn,
      desc:   row._id.desc,
      uqc:    'OTH',
      qty:    row.qty,
      val:    +row.val.toFixed(2),
      txval:  +row.txval.toFixed(2),
      iamt:   0,
      camt:   +row.camt.toFixed(2),
      samt:   +row.samt.toFixed(2),
      csamt:  0,
      rt:     row._id.rt,
    }));

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      gstin,
      fp,
      version: 'GST3.1.7',
      hash:    'hash',
      b2b:     [],
      b2cs,
      hsn: {
        hsn_b2b: [],
        hsn_b2c: hsnB2c,
      },
    });
  } catch (err) {
    logger.error('GSTR-1 JSON error', { err });
    sendError(res, 500, 'Failed to generate GSTR-1 JSON', err);
  }
});

// ── GET /api/reports/modifiers?from=YYYY-MM-DD&to=YYYY-MM-DD ─────────────────
// Aggregates selectedModifiers across all non-cancelled orders.
// Returns: topModifiers[], modifierGroupRevenue[], totalModifierRevenue, totalModifierOrders
router.get('/modifiers', async (req: AuthRequest, res: Response) => {
  try {
    const { from, to } = req.query as { from?: string; to?: string };
    if (from && !isValidDateParam(from)) return res.status(400).json({ message: 'Invalid from date. Use YYYY-MM-DD.' });
    if (to   && !isValidDateParam(to))   return res.status(400).json({ message: 'Invalid to date. Use YYYY-MM-DD.' });
    const hotelId = new mongoose.Types.ObjectId(req.hotelId!);

    // P4-RPT-11: hotel day (IST), not the server clock
    const fromDate = from ? dayStartOf(from) : startOfBusinessMonth();
    const toDate   = to   ? dayEndOf(to)     : todayRange().end;

    const [topModifiers, groupRevenue] = await Promise.all([
      // Top modifier options by quantity and revenue
      Order.aggregate([
        { $match: { hotelId, status: { $ne: 'cancelled' }, ...PAID_ORDER, createdAt: { $gte: fromDate, $lte: toDate } } },
        { $unwind: '$items' },
        { $unwind: '$items.selectedModifiers' },
        {
          $group: {
            _id:  { optionId: '$items.selectedModifiers.modifierOptionId', optionName: '$items.selectedModifiers.modifierOptionName', groupName: '$items.selectedModifiers.modifierGroupName' },
            totalQty:     { $sum: '$items.quantity' },
            totalRevenue: { $sum: { $multiply: ['$items.selectedModifiers.modifierPrice', '$items.quantity'] } },
            orderCount:   { $sum: 1 },
          },
        },
        { $sort: { totalRevenue: -1 } },
        { $limit: 20 },
        {
          $project: {
            _id:          0,
            optionId:     '$_id.optionId',
            optionName:   '$_id.optionName',
            groupName:    '$_id.groupName',
            totalQty:     1,
            totalRevenue: 1,
            orderCount:   1,
          },
        },
      ]).option({ maxTimeMS: 30_000 }),

      // Revenue by modifier group
      Order.aggregate([
        { $match: { hotelId, status: { $ne: 'cancelled' }, ...PAID_ORDER, createdAt: { $gte: fromDate, $lte: toDate } } },
        { $unwind: '$items' },
        { $unwind: '$items.selectedModifiers' },
        {
          $group: {
            _id:  { groupId: '$items.selectedModifiers.modifierGroupId', groupName: '$items.selectedModifiers.modifierGroupName' },
            totalRevenue: { $sum: { $multiply: ['$items.selectedModifiers.modifierPrice', '$items.quantity'] } },
            totalQty:     { $sum: '$items.quantity' },
            orderCount:   { $sum: 1 },
          },
        },
        { $sort: { totalRevenue: -1 } },
        {
          $project: {
            _id:          0,
            groupId:      '$_id.groupId',
            groupName:    '$_id.groupName',
            totalRevenue: 1,
            totalQty:     1,
            orderCount:   1,
          },
        },
      ]).option({ maxTimeMS: 30_000 }),
    ]);

    const totalModifierRevenue = groupRevenue.reduce((s: number, r: any) => s + (r.totalRevenue || 0), 0);
    const totalModifierOrders  = groupRevenue.reduce((s: number, r: any) => s + (r.orderCount  || 0), 0);

    res.json({ from: fromDate, to: toDate, topModifiers, groupRevenue, totalModifierRevenue: +totalModifierRevenue.toFixed(2), totalModifierOrders });
  } catch (err) {
    logger.error('Modifier report error', { err });
    sendError(res, 500, 'Failed to generate modifier report', err);
  }
});

// GET /api/reports/gift-vouchers?from=YYYY-MM-DD&to=YYYY-MM-DD
// Aggregates gift voucher transactions (issue / redeem / refund / topup / expire) in the date range
// Plus a live outstanding snapshot (not date-filtered) for all active vouchers
router.get('/gift-vouchers', async (req: AuthRequest, res: Response) => {
  try {
    const { from, to } = req.query as { from?: string; to?: string };
    if (from && !isValidDateParam(from)) return res.status(400).json({ message: 'Invalid from date. Use YYYY-MM-DD.' });
    if (to   && !isValidDateParam(to))   return res.status(400).json({ message: 'Invalid to date. Use YYYY-MM-DD.' });
    const hotelId = new mongoose.Types.ObjectId(req.hotelId!);

    const fromStr  = from || thisMonthStartISTStr();
    const toStr    = to   || nowISTDateStr();
    const fromDate = istDay(fromStr, false);
    const toDate   = istDay(toStr, true);

    const [txAgg, outstandingAgg] = await Promise.all([
      GiftVoucher.aggregate([
        { $match: { hotelId, isDeleted: false } },
        { $unwind: '$transactions' },
        { $match: { 'transactions.createdAt': { $gte: fromDate, $lte: toDate } } },
        { $group: { _id: '$transactions.type', count: { $sum: 1 }, amount: { $sum: '$transactions.amount' } } },
      ]).option({ maxTimeMS: 30_000 }),
      GiftVoucher.aggregate([
        { $match: { hotelId, isDeleted: false, isActive: true, balance: { $gt: 0 } } },
        { $group: { _id: null, balance: { $sum: '$balance' }, count: { $sum: 1 } } },
      ]).option({ maxTimeMS: 10_000 }),
    ]);

    const m: Record<string, { count: number; amount: number }> = {};
    for (const r of txAgg) m[String(r._id)] = { count: r.count, amount: r.amount };

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      from: fromStr,
      to:   toStr,
      issued:   { count: m.issue?.count  ?? 0, amount: +(m.issue?.amount  ?? 0).toFixed(2) },
      redeemed: { count: m.redeem?.count ?? 0, amount: +(m.redeem?.amount ?? 0).toFixed(2) },
      restored: {
        count:  (m.refund?.count ?? 0) + (m.topup?.count ?? 0),
        amount: +((m.refund?.amount ?? 0) + (m.topup?.amount ?? 0)).toFixed(2),
      },
      expired:     { count: m.expire?.count ?? 0, amount: +(m.expire?.amount ?? 0).toFixed(2) },
      outstanding: { balance: +(outstandingAgg[0]?.balance ?? 0).toFixed(2), activeVouchers: outstandingAgg[0]?.count ?? 0 },
    });
  } catch (err) {
    logger.error('Gift voucher report error', { err });
    sendError(res, 500, 'Failed to generate gift voucher report', err);
  }
});

// GET /api/reports/coupons?from=YYYY-MM-DD&to=YYYY-MM-DD
// Aggregates coupon redemptions in the date range, ranked by discount given
router.get('/coupons', async (req: AuthRequest, res: Response) => {
  try {
    const { from, to } = req.query as { from?: string; to?: string };
    if (from && !isValidDateParam(from)) return res.status(400).json({ message: 'Invalid from date. Use YYYY-MM-DD.' });
    if (to   && !isValidDateParam(to))   return res.status(400).json({ message: 'Invalid to date. Use YYYY-MM-DD.' });
    const hotelId = new mongoose.Types.ObjectId(req.hotelId!);

    const fromStr  = from || thisMonthStartISTStr();
    const toStr    = to   || nowISTDateStr();
    const fromDate = istDay(fromStr, false);
    const toDate   = istDay(toStr, true);

    const [rows, totalsAgg] = await Promise.all([
      CouponRedemption.aggregate([
        { $match: { hotelId, status: 'redeemed', redeemedAt: { $gte: fromDate, $lte: toDate } } },
        { $group: { _id: '$couponCode', usageCount: { $sum: 1 }, totalDiscount: { $sum: '$discountAmount' } } },
        { $sort: { totalDiscount: -1 } },
        { $limit: 50 },
      ]).option({ maxTimeMS: 30_000 }),
      CouponRedemption.aggregate([
        { $match: { hotelId, status: 'redeemed', redeemedAt: { $gte: fromDate, $lte: toDate } } },
        { $group: { _id: null, totalUsage: { $sum: 1 }, totalDiscount: { $sum: '$discountAmount' }, uniqueCoupons: { $addToSet: '$couponId' } } },
        { $project: { totalUsage: 1, totalDiscount: 1, uniqueCoupons: { $size: '$uniqueCoupons' } } },
      ]).option({ maxTimeMS: 10_000 }),
    ]);

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      from:          fromStr,
      to:            toStr,
      rows:          rows.map((r: any) => ({ couponCode: r._id, usageCount: r.usageCount, totalDiscount: +r.totalDiscount.toFixed(2) })),
      totalUsage:    totalsAgg[0]?.totalUsage    ?? 0,
      totalDiscount: +((totalsAgg[0]?.totalDiscount ?? 0).toFixed(2)),
      uniqueCoupons: totalsAgg[0]?.uniqueCoupons ?? 0,
    });
  } catch (err) {
    logger.error('Coupon report error', { err });
    sendError(res, 500, 'Failed to generate coupon report', err);
  }
});

// ── Shared for the cancelled-orders and delivery-app reports ─────────────────
const ORDER_LIST_LIMIT = 500;
const count1 = { $sum: 1 };
const sumIf  = (cond: unknown, value: unknown) => ({ $sum: { $cond: [cond, value, 0] } });
const IS_CANCELLED = { $eq: ['$status', 'cancelled'] };
const COMMISSION   = { $ifNull: ['$platformCommission', 0] };
/** Parse ?from=&to= (IST days; default today). Returns null after sending a 400. */
function reportRange(req: AuthRequest, res: Response): { fromStr: string; toStr: string; fromDate: Date; toDate: Date } | null {
  const { from, to } = req.query as { from?: string; to?: string };
  if (from && !isValidDateParam(from)) { res.status(400).json({ message: 'Invalid from date. Use YYYY-MM-DD.' }); return null; }
  if (to   && !isValidDateParam(to))   { res.status(400).json({ message: 'Invalid to date. Use YYYY-MM-DD.' });   return null; }
  const fromStr = from || nowISTDateStr();
  const toStr   = to   || nowISTDateStr();
  if (fromStr > toStr) { res.status(400).json({ message: 'from must be on or before to' }); return null; }
  return { fromStr, toStr, fromDate: istDay(fromStr, false), toDate: istDay(toStr, true) };
}
/** "Cancelled by" is a cashier name, or an admin id / role — show ids as "Admin". */
function cancelledByLabel(v: unknown): string {
  const s = String(v ?? '').trim();
  if (!s) return '';
  if (/^[a-f0-9]{24}$/i.test(s) || s === 'admin') return 'Admin';
  return s;
}

// GET /api/reports/cancellations?from=YYYY-MM-DD&to=YYYY-MM-DD
// Cancelled orders by the day they were placed (IST): totals, by source, by reason, by day, list.
// Value = BILL_VALUE (bill + voucher / wallet part), the same value the sales reports use for
// cancelled orders. Cancelled orders are never sales, so nothing here changes any sales figure.
router.get('/cancellations', async (req: AuthRequest, res: Response) => {
  try {
    const r = reportRange(req, res);
    if (!r) return;
    const hotelId = new mongoose.Types.ObjectId(req.hotelId!);
    const value = { $sum: BILL_VALUE };

    const [f] = await Order.aggregate([
      { $match: { hotelId, status: 'cancelled', createdAt: { $gte: r.fromDate, $lte: r.toDate } } },
      { $facet: {
        totals:   [{ $group: { _id: null, count: count1, value } }],
        bySource: [{ $group: { _id: '$orderSource', count: count1, value } }, { $sort: { count: -1, _id: 1 } }],
        byReason: [
          { $group: { _id: { $trim: { input: { $ifNull: ['$cancelReason', ''] } } }, count: count1, value } },
          { $sort: { count: -1, _id: 1 } }, { $limit: 20 },
        ],
        byDay: [
          { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: DEFAULT_TZ } }, count: count1, value } },
          { $sort: { _id: 1 } },
        ],
        orders: [
          { $sort: { createdAt: -1 } }, { $limit: ORDER_LIST_LIMIT },
          { $project: {
            orderNumber: 1, orderSource: 1, tableNumber: 1, customerName: 1, createdAt: 1, cancelledAt: 1,
            cancelReason: 1, cancelledBy: 1, value: BILL_VALUE, itemCount: { $size: { $ifNull: ['$items', []] } },
          } },
        ],
      } },
    ]).option({ maxTimeMS: 30_000 });

    const totals = f?.totals?.[0] ?? { count: 0, value: 0 };
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      from: r.fromStr,
      to:   r.toStr,
      count: totals.count,
      value: money(totals.value),
      avgValue: totals.count > 0 ? money(totals.value / totals.count) : 0,
      bySource: (f?.bySource ?? []).map((x: any) => ({ source: x._id ?? 'unknown', count: x.count, value: money(x.value) })),
      byReason: (f?.byReason ?? []).map((x: any) => ({ reason: x._id || '', count: x.count, value: money(x.value) })),
      byDay:    (f?.byDay ?? []).map((x: any) => ({ date: x._id, count: x.count, value: money(x.value) })),
      orders:   (f?.orders ?? []).map((o: any) => ({
        _id: String(o._id), orderNumber: o.orderNumber, orderSource: o.orderSource, tableNumber: o.tableNumber ?? null,
        customerName: o.customerName ?? '', createdAt: o.createdAt, cancelledAt: o.cancelledAt ?? null,
        reason: o.cancelReason ?? '', cancelledBy: cancelledByLabel(o.cancelledBy), itemCount: o.itemCount, value: money(o.value),
      })),
      truncated: totals.count > (f?.orders?.length ?? 0),
    });
  } catch (err) {
    logger.error('Cancellation report error', { err });
    sendError(res, 500, 'Failed to generate cancellation report', err);
  }
});

// GET /api/reports/delivery-apps?from=YYYY-MM-DD&to=YYYY-MM-DD
// Swiggy / Zomato orders placed in the range (IST). Sales follow the shared sales rule
// (IS_SALE_ORDER = salesMatch: paid, not cancelled; SALE_VALUE = bill + voucher/wallet − refund),
// so they match the Overview report's Swiggy / Zomato split. Commission is the amount stored on
// each order — nothing is estimated. No payout / settlement figure: that also depends on GST/TDS
// the platform deducts, which is for the accountant.
router.get('/delivery-apps', async (req: AuthRequest, res: Response) => {
  try {
    const r = reportRange(req, res);
    if (!r) return;
    const hotelId = new mongoose.Types.ObjectId(req.hotelId!);
    const IS_UNPAID = { $and: [{ $not: [IS_SALE_ORDER] }, { $not: [IS_CANCELLED] }] };

    const [f] = await Order.aggregate([
      { $match: { hotelId, orderSource: { $in: ['swiggy', 'zomato'] }, createdAt: { $gte: r.fromDate, $lte: r.toDate } } },
      { $facet: {
        byPlatform: [
          { $group: {
            _id: '$orderSource',
            placed:         count1,
            salesCount:     sumIf(IS_SALE_ORDER, 1),
            sales:          sumIf(IS_SALE_ORDER, SALE_VALUE),
            commission:     sumIf(IS_SALE_ORDER, COMMISSION),
            refunds:        sumIf(IS_SALE_ORDER, REFUND_AMOUNT),
            unpaidCount:    sumIf(IS_UNPAID, 1),
            unpaidValue:    sumIf(IS_UNPAID, BILL_VALUE),
            cancelledCount: sumIf(IS_CANCELLED, 1),
            cancelledValue: sumIf(IS_CANCELLED, BILL_VALUE),
          } },
        ],
        byDay: [
          { $match: { $expr: IS_SALE_ORDER } },
          { $group: {
            _id: { date: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: DEFAULT_TZ } }, platform: '$orderSource' },
            count: count1, sales: { $sum: SALE_VALUE }, commission: { $sum: COMMISSION },
          } },
          { $sort: { '_id.date': 1, '_id.platform': 1 } },
        ],
        orders: [
          { $sort: { createdAt: -1 } }, { $limit: ORDER_LIST_LIMIT },
          { $project: {
            orderNumber: 1, platformOrderId: 1, orderSource: 1, status: 1, createdAt: 1, customerName: 1,
            isSale: IS_SALE_ORDER, value: BILL_VALUE, commission: COMMISSION, refund: REFUND_AMOUNT,
            reason: { $ifNull: [{ $cond: [{ $gt: [{ $strLenCP: { $ifNull: ['$cancelReason', ''] } }, 0] }, '$cancelReason', '$rejectionReason'] }, ''] },
          } },
        ],
        total: [{ $count: 'n' }],
      } },
    ]).option({ maxTimeMS: 30_000 });

    const empty = { placed: 0, salesCount: 0, sales: 0, commission: 0, refunds: 0, unpaidCount: 0, unpaidValue: 0, cancelledCount: 0, cancelledValue: 0 };
    const platforms = (['swiggy', 'zomato'] as const).map(p => {
      const x = (f?.byPlatform ?? []).find((y: any) => y._id === p) ?? empty;
      const sales = money(x.sales), commission = money(x.commission);
      return {
        platform: p, placed: x.placed, salesCount: x.salesCount, sales, commission,
        salesLessCommission: money(sales - commission), refunds: money(x.refunds),
        avgOrderValue: x.salesCount > 0 ? money(sales / x.salesCount) : 0,
        unpaidCount: x.unpaidCount, unpaidValue: money(x.unpaidValue),
        cancelledCount: x.cancelledCount, cancelledValue: money(x.cancelledValue),
      };
    });
    const sum = (k: 'placed' | 'salesCount' | 'unpaidCount' | 'cancelledCount') => platforms.reduce((s, p) => s + p[k], 0);
    const sumMoney = (k: 'sales' | 'commission' | 'refunds' | 'unpaidValue' | 'cancelledValue') => money(platforms.reduce((s, p) => s + p[k], 0));
    const totalSales = sumMoney('sales'), totalCommission = sumMoney('commission'), totalCount = sum('salesCount');
    const totalPlaced = f?.total?.[0]?.n ?? 0;

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      from: r.fromStr,
      to:   r.toStr,
      totals: {
        placed: sum('placed'), salesCount: totalCount, sales: totalSales, commission: totalCommission,
        salesLessCommission: money(totalSales - totalCommission), refunds: sumMoney('refunds'),
        avgOrderValue: totalCount > 0 ? money(totalSales / totalCount) : 0,
        unpaidCount: sum('unpaidCount'), unpaidValue: sumMoney('unpaidValue'),
        cancelledCount: sum('cancelledCount'), cancelledValue: sumMoney('cancelledValue'),
      },
      platforms,
      byDay: (f?.byDay ?? []).map((x: any) => ({
        date: x._id.date, platform: x._id.platform, count: x.count, sales: money(x.sales), commission: money(x.commission),
      })),
      orders: (f?.orders ?? []).map((o: any) => ({
        _id: String(o._id), orderNumber: o.orderNumber, platformOrderId: o.platformOrderId ?? '', platform: o.orderSource,
        status: o.status, createdAt: o.createdAt, customerName: o.customerName ?? '', isSale: !!o.isSale,
        value: money(o.value), commission: money(o.commission), refund: money(o.refund), reason: o.reason ?? '',
      })),
      truncated: totalPlaced > (f?.orders?.length ?? 0),
    });
  } catch (err) {
    logger.error('Delivery app report error', { err });
    sendError(res, 500, 'Failed to generate delivery app report', err);
  }
});

// GET /api/reports/vendor-procurement?from=YYYY-MM-DD&to=YYYY-MM-DD
// Summary of POs, GRNs, vendor payments, returns, and current outstanding in date range
router.get('/vendor-procurement', async (req: AuthRequest, res: Response) => {
  try {
    const { from, to } = req.query as { from?: string; to?: string };
    if (from && !isValidDateParam(from)) return res.status(400).json({ message: 'Invalid from date. Use YYYY-MM-DD.' });
    if (to   && !isValidDateParam(to))   return res.status(400).json({ message: 'Invalid to date. Use YYYY-MM-DD.' });
    const hotelId = new mongoose.Types.ObjectId(req.hotelId!);

    const fromStr  = from || thisMonthStartISTStr();
    const toStr    = to   || nowISTDateStr();
    const fromDate = istDay(fromStr, false);
    const toDate   = istDay(toStr, true);

    const [poAgg, grnAgg, payAgg, retAgg, outAgg] = await Promise.all([
      PurchaseOrder.aggregate([
        { $match: { hotelId, isDeleted: false, createdAt: { $gte: fromDate, $lte: toDate } } },
        { $group: { _id: null, count: { $sum: 1 }, totalValue: { $sum: '$grandTotal' } } },
      ]).option({ maxTimeMS: 15_000 }),
      GRN.aggregate([
        { $match: { hotelId, isDeleted: false, createdAt: { $gte: fromDate, $lte: toDate } } },
        { $group: { _id: null, count: { $sum: 1 }, totalValue: { $sum: '$grandTotal' } } },
      ]).option({ maxTimeMS: 15_000 }),
      VendorPayment.aggregate([
        { $match: { hotelId, isDeleted: false, paymentDate: { $gte: fromDate, $lte: toDate } } },
        { $group: { _id: null, count: { $sum: 1 }, totalAmount: { $sum: '$amount' } } },
      ]).option({ maxTimeMS: 15_000 }),
      VendorReturn.aggregate([
        { $match: { hotelId, isDeleted: false, status: 'completed', completedAt: { $gte: fromDate, $lte: toDate } } },
        { $group: { _id: null, count: { $sum: 1 }, totalValue: { $sum: '$returnValue' } } },
      ]).option({ maxTimeMS: 15_000 }),
      Vendor.aggregate([
        { $match: { hotelId, isDeleted: false, currentOutstanding: { $gt: 0 } } },
        { $group: { _id: null, totalOutstanding: { $sum: '$currentOutstanding' }, vendorCount: { $sum: 1 } } },
      ]).option({ maxTimeMS: 10_000 }),
    ]);

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      from: fromStr,
      to:   toStr,
      purchaseOrders: { count: poAgg[0]?.count ?? 0, totalValue:  +((poAgg[0]?.totalValue  ?? 0).toFixed(2)) },
      grns:           { count: grnAgg[0]?.count ?? 0, totalValue:  +((grnAgg[0]?.totalValue  ?? 0).toFixed(2)) },
      vendorPayments: { count: payAgg[0]?.count ?? 0, totalAmount: +((payAgg[0]?.totalAmount ?? 0).toFixed(2)) },
      vendorReturns:  { count: retAgg[0]?.count ?? 0, totalValue:  +((retAgg[0]?.totalValue  ?? 0).toFixed(2)) },
      outstanding:    { totalOutstanding: +((outAgg[0]?.totalOutstanding ?? 0).toFixed(2)), vendorCount: outAgg[0]?.vendorCount ?? 0 },
    });
  } catch (err) {
    logger.error('Vendor procurement report error', { err });
    sendError(res, 500, 'Failed to generate vendor procurement report', err);
  }
});

// ── Multi-Branch: Organization Summary ───────────────────────────────────────

// GET /api/reports/org-summary?from=YYYY-MM-DD&to=YYYY-MM-DD
// Aggregates order totals across the calling hotel's organization (HQ + all branches).
// Only available to HQ admins with multiBranch feature enabled.
router.get('/org-summary', async (req: AuthRequest, res: Response) => {
  try {
    const { from, to } = req.query as { from?: string; to?: string };
    if (from && !isValidDateParam(from)) return res.status(400).json({ message: 'Invalid from date. Use YYYY-MM-DD.' });
    if (to   && !isValidDateParam(to))   return res.status(400).json({ message: 'Invalid to date. Use YYYY-MM-DD.' });

    // Determine org root — if caller is a branch, use its parent; if HQ, use self
    const callerHotel = await Hotel.findById(req.hotelId!)
      .select('parentHotelId features hotelName isHeadquarters')
      .lean() as any;
    if (!callerHotel) return res.status(404).json({ message: 'Hotel not found' });

    const orgHotelId: string = callerHotel.parentHotelId
      ? callerHotel.parentHotelId.toString()
      : req.hotelId!;

    // Verify multiBranch is enabled at the org level
    const orgHotel = callerHotel.parentHotelId
      ? await Hotel.findById(orgHotelId).select('hotelName features').lean() as any
      : callerHotel;
    if (!orgHotel?.features?.multiBranch) {
      return res.status(403).json({ code: 'FEATURE_DISABLED', message: "Multi-branch feature is not enabled." });
    }

    const fromStr  = from || thisMonthStartISTStr();
    const toStr    = to   || nowISTDateStr();
    const fromDate = istDay(fromStr, false);
    const toDate   = istDay(toStr, true);

    // Collect all hotel IDs in this org (HQ + all branches)
    const branchDocs = await Hotel.find({ parentHotelId: new mongoose.Types.ObjectId(orgHotelId) })
      .select('_id hotelName branchName branchCode status')
      .lean() as any[];
    const allHotelIds = [
      new mongoose.Types.ObjectId(orgHotelId),
      ...branchDocs.map(b => b._id),
    ];

    // Aggregate completed orders per hotel
    const [salesRows, cancelRows] = await Promise.all([
      Order.aggregate([
        {
          $match: {
            ...salesMatch(null as any, fromDate, toDate), hotelId: { $in: allHotelIds },
          },
        },
        {
          $group: {
            _id: '$hotelId',
            totalSales:  { $sum: saleValueExpr }, // shared sale value (bill + voucher / wallet − refund)
            orderCount:  { $sum: 1 },
            avgOrder:    { $avg: saleValueExpr },
            // money by method: bill less refund (the voucher / wallet part is not cash)
            cashTotal:   { $sum: { $cond: [{ $eq: ['$paymentMethod', 'cash'] }, NET_TOTAL, 0] } },
            upiTotal:    { $sum: { $cond: [{ $in: ['$paymentMethod', ['upi', 'upi_intent', 'upi_qr', 'upi_collect']] }, NET_TOTAL, 0] } },
            cardTotal:   { $sum: { $cond: [{ $eq: ['$paymentMethod', 'card'] }, NET_TOTAL, 0] } },
            razorTotal:  { $sum: { $cond: [{ $in: ['$paymentMethod', ['razorpay', 'online']] }, NET_TOTAL, 0] } },
          },
        },
      ]).option({ maxTimeMS: 15_000 }),
      Order.aggregate([
        {
          $match: {
            hotelId: { $in: allHotelIds },
            status: 'cancelled',
            createdAt: { $gte: fromDate, $lte: toDate },
          },
        },
        { $group: { _id: '$hotelId', cancelledCount: { $sum: 1 } } },
      ]).option({ maxTimeMS: 15_000 }),
    ]);

    // Build a quick lookup map
    const salesMap = new Map(salesRows.map((r: any) => [r._id.toString(), r]));
    const cancelMap = new Map(cancelRows.map((r: any) => [r._id.toString(), r]));

    // Compose per-branch breakdown
    const branchBreakdown = [
      // HQ's own sales
      {
        hotelId:     orgHotelId,
        hotelName:   orgHotel.hotelName,
        branchCode:  '',
        isHQ:        true,
        status:      'active',
        ...extractSales(salesMap.get(orgHotelId)),
        cancelledCount: cancelMap.get(orgHotelId)?.cancelledCount ?? 0,
      },
      // All branches
      ...branchDocs.map((b: any) => {
        const bid = b._id.toString();
        return {
          hotelId:     bid,
          hotelName:   b.branchName || b.hotelName,
          branchCode:  b.branchCode || '',
          isHQ:        false,
          status:      b.status,
          ...extractSales(salesMap.get(bid)),
          cancelledCount: cancelMap.get(bid)?.cancelledCount ?? 0,
        };
      }),
    ];

    // Compute org totals
    const totals = branchBreakdown.reduce((acc, b) => ({
      totalSales:  +(acc.totalSales  + b.totalSales).toFixed(2),
      orderCount:  acc.orderCount  + b.orderCount,
      cashTotal:   +(acc.cashTotal  + b.cashTotal).toFixed(2),
      upiTotal:    +(acc.upiTotal   + b.upiTotal).toFixed(2),
      cardTotal:   +(acc.cardTotal  + b.cardTotal).toFixed(2),
      razorTotal:  +(acc.razorTotal + b.razorTotal).toFixed(2),
      cancelledCount: acc.cancelledCount + b.cancelledCount,
    }), { totalSales: 0, orderCount: 0, cashTotal: 0, upiTotal: 0, cardTotal: 0, razorTotal: 0, cancelledCount: 0 });

    // Optional product-level breakdown: ?includeProducts=true
    let productBreakdown: any[] | undefined;
    if (req.query.includeProducts === 'true') {
      const productRows = await Order.aggregate([
        {
          $match: {
            ...salesMatch(null as any, fromDate, toDate), hotelId: { $in: allHotelIds },
          },
        },
        { $unwind: '$items' },
        {
          $group: {
            _id: {
              hotelId:     '$hotelId',
              productId:   '$items.productId',
              productName: '$items.name',
            },
            qty:      { $sum: '$items.quantity' },
            revenue:  { $sum: { $multiply: ['$items.price', '$items.quantity'] } },
          },
        },
        { $sort: { revenue: -1 } },
        {
          $group: {
            _id:      '$_id.hotelId',
            products: {
              $push: {
                productId:   '$_id.productId',
                productName: '$_id.productName',
                qty:         '$qty',
                revenue:     { $round: ['$revenue', 2] },
              },
            },
          },
        },
      ]).option({ maxTimeMS: 30_000 });

      // Attach branch names
      const hotelNameMap = new Map<string, string>([
        [orgHotelId, orgHotel.hotelName],
        ...branchDocs.map((b: any) => [b._id.toString(), b.branchName || b.hotelName] as [string, string]),
      ]);
      productBreakdown = productRows.map((r: any) => ({
        hotelId:   r._id.toString(),
        hotelName: hotelNameMap.get(r._id.toString()) || r._id.toString(),
        products:  r.products,
      }));
    }

    return res.json({
      orgHotelId,
      orgHotelName: orgHotel.hotelName,
      from: fromStr,
      to:   toStr,
      branches: branchBreakdown,
      totals,
      ...(productBreakdown ? { productBreakdown } : {}),
    });
  } catch (err) {
    sendError(res, 500, 'Failed to generate org summary report', err);
  }
});

function extractSales(row: any) {
  if (!row) return { totalSales: 0, orderCount: 0, avgOrder: 0, cashTotal: 0, upiTotal: 0, cardTotal: 0, razorTotal: 0 };
  return {
    totalSales: +((row.totalSales ?? 0).toFixed(2)),
    orderCount: row.orderCount  ?? 0,
    avgOrder:   +((row.avgOrder  ?? 0).toFixed(2)),
    cashTotal:  +((row.cashTotal ?? 0).toFixed(2)),
    upiTotal:   +((row.upiTotal  ?? 0).toFixed(2)),
    cardTotal:  +((row.cardTotal ?? 0).toFixed(2)),
    razorTotal: +((row.razorTotal ?? 0).toFixed(2)),
  };
}

export default router;
