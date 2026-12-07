/**
 * Purchase Invoice Routes  (Vendor Bills)
 * Mount point: /api/purchase-invoices
 *
 * Endpoints:
 *   GET  /                         — list invoices (admin)
 *   POST /                         — create invoice (admin)
 *   GET  /:id                      — invoice detail (admin)
 *   PATCH /:id                     — update invoice (admin, draft only)
 *   POST /:id/verify               — mark as verified (admin)
 *   POST /:id/mark-paid            — mark as paid (admin)
 *   DELETE /:id                    — cancel invoice (admin)
 *   POST /:id/attachments          — upload attachment URL (admin)
 */

import { Router, Response } from 'express';
import mongoose from 'mongoose';
import {
  authMiddleware, requireAdmin, AuthRequest,
} from '../middleware/auth';
import { requireFeature } from '../middleware/requireFeature';
import { sendError } from '../utils/sendError';
import PurchaseInvoice from '../models/PurchaseInvoice';
import Vendor from '../models/Vendor';
import GRN from '../models/GRN';
import DailyCounter from '../models/DailyCounter';
import { logAudit } from '../utils/audit';
import { createTallySyncJobForPurchaseInvoice } from '../services/tallySyncService';
import { recordVendorPayment, VENDOR_PAYMENT_METHODS } from '../utils/vendorPaymentLedger';
import { dayStartOf, dayEndOf, businessDayStamp } from '../utils/businessDate';

const router = Router();
router.use(authMiddleware);
router.use(requireAdmin);
router.use(requireFeature('supplyChain'));

async function generateInvoiceNumber(hotelId: string): Promise<string> {
  const dateStr = businessDayStamp().slice(0, 6);   // hotel month (IST), not the UTC month
  const key     = `PINV-${dateStr}-${hotelId}`;
  const counter = await DailyCounter.findOneAndUpdate(
    { key },
    { $inc: { seq: 1 }, $setOnInsert: { key } },
    { upsert: true, new: true },
  );
  return `PINV-${dateStr}-${String(counter!.seq).padStart(4, '0')}`;
}

// ── List ──────────────────────────────────────────────────────────────────────

router.get('/', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const hotelId = new mongoose.Types.ObjectId(req.hotelId);
    const { page = '1', limit = '30', status, vendorId, from, to } = req.query as Record<string, string>;
    const pageNum  = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 30));

    const filter: Record<string, any> = { hotelId, isDeleted: false };
    if (status)   filter.status   = status;
    if (vendorId) filter.vendorId = new mongoose.Types.ObjectId(vendorId);
    if (from || to) {
      filter.invoiceDate = {};
      if (from) filter.invoiceDate.$gte = dayStartOf(String(from));   // P4-RPT-11: hotel day (IST), not the server clock
      if (to)   filter.invoiceDate.$lte = dayEndOf(String(to));
    }

    const [invoices, total] = await Promise.all([
      PurchaseInvoice.find(filter)
        .sort({ invoiceDate: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .select('-attachments')
        .lean(),
      PurchaseInvoice.countDocuments(filter),
    ]);

    res.json({ invoices, total, page: pageNum, limit: limitNum });
  } catch (err) {
    sendError(res, 500, 'Failed to list invoices', err);
  }
});

// ── Create ────────────────────────────────────────────────────────────────────

router.post('/', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const {
      vendorId, vendorInvoiceNo, invoiceDate,
      grnIds, subtotal, taxBreakup, taxTotal,
      freight, otherCharges, discount, grandTotal, notes,
    } = req.body as Record<string, any>;

    if (!vendorId || subtotal === undefined || grandTotal === undefined) {
      res.status(400).json({ message: 'vendorId, subtotal, grandTotal are required' });
      return;
    }

    const hotelId    = new mongoose.Types.ObjectId(req.hotelId);
    const vendor     = await Vendor.findOne({ _id: vendorId, hotelId, isDeleted: false });
    if (!vendor) { res.status(404).json({ message: 'Vendor not found' }); return; }

    let grnDocs: any[] = [];
    let grnNumbers: string[] = [];
    if (Array.isArray(grnIds) && grnIds.length > 0) {
      grnDocs    = await GRN.find({ _id: { $in: grnIds }, hotelId }).lean();
      grnNumbers = grnDocs.map(g => g.grnNumber);
    }

    const computedTotal = Math.round((
      (Number(subtotal) || 0) +
      (Number(taxTotal) || 0) +
      (Number(freight) || 0) +
      (Number(otherCharges) || 0) -
      (Number(discount) || 0)
    ) * 100) / 100;
    if (Math.abs(computedTotal - Number(grandTotal)) > 1) {
      res.status(400).json({ message: `grandTotal ₹${Number(grandTotal).toFixed(2)} does not match computed ₹${computedTotal.toFixed(2)}` });
      return;
    }

    const invoiceNumber = await generateInvoiceNumber(req.hotelId!);

    const invoice = await PurchaseInvoice.create({
      hotelId,
      invoiceNumber,
      vendorInvoiceNo:  vendorInvoiceNo ? String(vendorInvoiceNo).trim() : '',
      invoiceDate:      invoiceDate ? new Date(invoiceDate) : new Date(),
      vendorId:         vendor._id,
      vendorSnapshot: {
        businessName: vendor.businessName,
        gstNumber:    vendor.gstNumber,
        pan:          vendor.pan,
        vendorCode:   vendor.vendorCode,
      },
      grnIds:       grnDocs.map(g => g._id),
      grnNumbers,
      subtotal:     Number(subtotal),
      taxBreakup:   Array.isArray(taxBreakup) ? taxBreakup : [],
      taxTotal:     Number(taxTotal) || 0,
      freight:      Number(freight) || 0,
      otherCharges: Number(otherCharges) || 0,
      discount:     Number(discount) || 0,
      grandTotal:   Number(grandTotal),
      status:       'draft',
      notes:        notes ? String(notes).trim().slice(0, 1000) : '',
      createdBy:    `admin:${req.hotelId}`,
    });

    logAudit(req, 'purchaseinvoice.create', 'PurchaseInvoice', invoice._id.toString(), { invoiceNumber, vendorId, grandTotal });
    res.status(201).json({ invoice });
  } catch (err: any) {
    if (err.code === 11000) {
      res.status(409).json({ message: 'Invoice number collision — try again' });
      return;
    }
    sendError(res, 500, 'Failed to create invoice', err);
  }
});

// ── Detail ────────────────────────────────────────────────────────────────────

router.get('/:id', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const invoice = await PurchaseInvoice.findOne({
      _id: req.params.id,
      hotelId: new mongoose.Types.ObjectId(req.hotelId),
      isDeleted: false,
    }).lean();
    if (!invoice) { res.status(404).json({ message: 'Invoice not found' }); return; }
    res.json({ invoice });
  } catch (err) {
    sendError(res, 500, 'Failed to fetch invoice', err);
  }
});

// ── Update (draft only) ───────────────────────────────────────────────────────

router.patch('/:id', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const hotelId = new mongoose.Types.ObjectId(req.hotelId);

    // Read current values for grand-total validation (using the draft-only filter
    // here gives a clean 409 message before the more expensive validation below)
    const existing = await PurchaseInvoice.findOne({
      _id: req.params.id,
      hotelId,
      status: 'draft',
      isDeleted: false,
    }).lean();
    if (!existing) {
      res.status(409).json({ message: 'Invoice not found or not editable (must be in draft status)' });
      return;
    }

    const allowed = ['vendorInvoiceNo', 'invoiceDate', 'subtotal', 'taxBreakup', 'taxTotal', 'freight', 'otherCharges', 'discount', 'grandTotal', 'notes'] as const;
    const $set: Record<string, unknown> = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) $set[key] = req.body[key];
    }

    // Re-validate grand total whenever any financial field changes
    const financialKeys = ['subtotal', 'taxTotal', 'freight', 'otherCharges', 'discount', 'grandTotal'] as const;
    if (financialKeys.some(f => $set[f] !== undefined)) {
      const sub  = Number($set.subtotal      ?? existing.subtotal);
      const tt   = Number($set.taxTotal       ?? existing.taxTotal);
      const fr   = Number($set.freight        ?? existing.freight);
      const oc   = Number($set.otherCharges   ?? existing.otherCharges);
      const disc = Number($set.discount       ?? existing.discount);
      const gt   = Number($set.grandTotal     ?? existing.grandTotal);
      const computedTotal = Math.round((sub + tt + fr + oc - disc) * 100) / 100;
      if (Math.abs(computedTotal - gt) > 1) {
        res.status(400).json({
          message: `grandTotal ₹${gt.toFixed(2)} does not match computed ₹${computedTotal.toFixed(2)}`,
        });
        return;
      }
    }

    // Atomic update — status: 'draft' in the filter prevents a PATCH from landing
    // on an invoice that was concurrently verified between the read above and this write.
    const invoice = await PurchaseInvoice.findOneAndUpdate(
      { _id: req.params.id, hotelId, status: 'draft', isDeleted: false },
      { $set },
      { new: true, runValidators: true },
    );
    if (!invoice) {
      res.status(409).json({ message: 'Invoice was modified concurrently — please reload and try again' });
      return;
    }

    logAudit(req, 'purchaseinvoice.update', 'PurchaseInvoice', invoice._id.toString(), { fields: Object.keys($set) });
    res.json({ invoice });
  } catch (err) {
    sendError(res, 500, 'Failed to update invoice', err);
  }
});

// ── Verify ────────────────────────────────────────────────────────────────────

router.post('/:id/verify', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const invoice = await PurchaseInvoice.findOneAndUpdate(
      { _id: req.params.id, hotelId: new mongoose.Types.ObjectId(req.hotelId), status: 'draft', isDeleted: false },
      { $set: { status: 'verified', verifiedBy: `admin:${req.hotelId}`, verifiedAt: new Date() } },
      { new: true },
    );
    if (!invoice) { res.status(404).json({ message: 'Invoice not found or not in draft status' }); return; }
    logAudit(req, 'purchaseinvoice.verify', 'PurchaseInvoice', invoice._id.toString(), {});
    res.json({ invoice });
  } catch (err) {
    sendError(res, 500, 'Failed to verify invoice', err);
  }
});

// ── Mark paid ─────────────────────────────────────────────────────────────────

router.post('/:id/mark-paid', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { paymentRef, paymentMethod } = req.body as { paymentRef?: string; paymentMethod?: string };
    // Phase 5 · Batch 6 (P4-INV-07): paying the invoice is a payment to the vendor — it is recorded
    // (vendor payment + ledger credit, amount owed reduced) in the same transaction as the status
    // change, keyed to the invoice so it is recorded once.
    const method = (VENDOR_PAYMENT_METHODS as readonly string[]).includes(String(paymentMethod)) ? String(paymentMethod) : 'bank_transfer';
    const hotelOId = new mongoose.Types.ObjectId(req.hotelId);
    const ctr = await DailyCounter.findOneAndUpdate(
      { key: `PAY-${req.hotelId}` }, { $inc: { seq: 1 } }, { upsert: true, new: true },
    );
    const paymentNumber = `PAY-${String(ctr.seq).padStart(4, '0')}`;
    let invoice: any = null;
    let notFound = '';
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        notFound = '';
        invoice = await PurchaseInvoice.findOneAndUpdate(
          { _id: req.params.id, hotelId: hotelOId, status: 'verified', isDeleted: false },
          { $set: { status: 'paid', paidAt: new Date(), paymentRef: paymentRef || '' } },
          { new: true, session },
        );
        if (!invoice) { notFound = 'Invoice not found or already in terminal status'; return; }
        const vendor = await Vendor.findOne({ _id: invoice.vendorId, hotelId: hotelOId }).session(session);
        if (!vendor) throw new Error('Vendor of this invoice not found');
        await recordVendorPayment({
          hotelId:         hotelOId,
          vendor:          { _id: vendor._id as mongoose.Types.ObjectId, businessName: vendor.businessName, vendorCode: vendor.vendorCode, mobile: vendor.mobile },
          paymentNumber,
          paymentDate:     new Date(),
          paymentMethod:   method,
          amount:          Math.round((Number(invoice.grandTotal) || 0) * 100) / 100,
          referenceNumber: String(paymentRef || ''),
          notes:           `Purchase invoice ${invoice.invoiceNumber ?? ''}`.trim(),
          attachment:      '',
          createdBy:       req.cashierId || req.waiterId || req.hotelId || '',
          idempotencyKey:  `invoice-paid:${invoice._id}`,
        }, session);
      });
    } finally {
      await session.endSession();
    }
    if (notFound || !invoice) { res.status(404).json({ message: notFound || 'Invoice not found or already in terminal status' }); return; }
    logAudit(req, 'purchaseinvoice.paid', 'PurchaseInvoice', invoice._id.toString(), { paymentRef, paymentMethod: method });

    // Tally Direct Sync — fire-and-forget; failure NEVER rolls back the payment
    void createTallySyncJobForPurchaseInvoice(req.hotelId!, invoice._id);

    res.json({ invoice });
  } catch (err) {
    sendError(res, 500, 'Failed to mark invoice as paid', err);
  }
});

// ── Cancel ────────────────────────────────────────────────────────────────────

router.delete('/:id', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { reason } = req.body as { reason?: string };
    const invoice = await PurchaseInvoice.findOneAndUpdate(
      {
        _id: req.params.id,
        hotelId: new mongoose.Types.ObjectId(req.hotelId),
        status: { $in: ['draft', 'verified'] },
        isDeleted: false,
      },
      { $set: { status: 'cancelled', cancelReason: reason || '' } },
      { new: true },
    );
    if (!invoice) { res.status(404).json({ message: 'Invoice not found or already paid/cancelled' }); return; }
    logAudit(req, 'purchaseinvoice.cancel', 'PurchaseInvoice', invoice._id.toString(), { reason });
    res.json({ success: true });
  } catch (err) {
    sendError(res, 500, 'Failed to cancel invoice', err);
  }
});

// ── Add attachment (URL only — upload handled by /uploads endpoint) ────────────

router.post('/:id/attachments', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { filename, url, fileSize, mimeType } = req.body as Record<string, any>;
    if (!filename || !url) { res.status(400).json({ message: 'filename and url are required' }); return; }

    const invoice = await PurchaseInvoice.findOneAndUpdate(
      { _id: req.params.id, hotelId: new mongoose.Types.ObjectId(req.hotelId), isDeleted: false },
      {
        $push: {
          attachments: {
            filename:   String(filename),
            url:        String(url),
            fileSize:   Number(fileSize) || 0,
            mimeType:   String(mimeType || ''),
            uploadedAt: new Date(),
            uploadedBy: `admin:${req.hotelId}`,
          },
        },
      },
      { new: true, select: 'attachments' },
    );
    if (!invoice) { res.status(404).json({ message: 'Invoice not found' }); return; }
    res.json({ attachments: invoice.attachments });
  } catch (err) {
    sendError(res, 500, 'Failed to add attachment', err);
  }
});

export default router;
