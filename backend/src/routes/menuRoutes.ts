import { Router, Request, Response } from 'express';
import Product from '../models/Product';
import { makeRateLimiter } from '../utils/rateLimiter';
import Category from '../models/Category';
import Settings from '../models/Settings';
import Order from '../models/Order';
import Hotel from '../models/Hotel';
import DailyCounter from '../models/DailyCounter';
import mongoose from 'mongoose';
import { io } from '../server';
import { sendError } from '../utils/sendError';
import { logger } from '../utils/logger';
import { scheduleKOTPrint } from '../utils/printUtils';
import PaymentGatewayConfig from '../models/PaymentGatewayConfig';
import GatewayFactory from '../services/payment/GatewayFactory';
import { payBeforeKitchenEnabled } from '../utils/payBeforeKitchen';
import { priceQrItems } from '../utils/qrOrderItems';
import { todayRange, businessDayStamp } from '../utils/businessDate';

const router = Router();

// Public API rate limits — unauthenticated endpoints, per-IP
const publicReadLimiter = makeRateLimiter({
  windowMs: 60 * 1000,
  max: 60,
  skip: () => process.env.NODE_ENV === 'test',
  message: { message: 'Too many requests. Please slow down.' },
});

const publicWriteLimiter = makeRateLimiter({
  windowMs: 60 * 1000,
  max: 30,
  skip: () => process.env.NODE_ENV === 'test',
  message: { message: 'Too many requests. Please slow down.' },
});

// ─── Helper: resolve hotelId from query param ─────────────────────────────────
const resolveHotelId = async (hotelParam?: string): Promise<mongoose.Types.ObjectId | undefined> => {
  if (hotelParam && mongoose.Types.ObjectId.isValid(hotelParam)) {
    return new mongoose.Types.ObjectId(hotelParam);
  }
  return undefined;
};

// ─── Helper: generate order number (atomic — same counter as orderRoutes.ts) ──
const generateOrderNumber = async (hotelId: string): Promise<string> => {
  const dateStr = businessDayStamp();   // hotel day (IST), not the UTC date
  const key = `ORD-${dateStr}-${hotelId}`;
  const counter = await DailyCounter.findOneAndUpdate(
    { key },
    { $inc: { seq: 1 }, $setOnInsert: { key } },
    { upsert: true, new: true },
  );
  return `ORD-${dateStr}-${String(counter!.seq).padStart(3, '0')}`;
};

// GET /api/public/menu?hotel=<hotelId>
// Public menu — no auth needed, used by customer kiosk / QR menu
router.get('/menu', publicReadLimiter, async (req: Request, res: Response) => {
  try {
    const hotelId = await resolveHotelId(req.query.hotel as string | undefined);
    if (!hotelId) return res.status(400).json({ error: 'hotel param required', message: 'This QR code is not valid. Please ask staff for a new QR code.' });

    // Return 404 for nonexistent hotels, 403 for suspended/inactive hotels
    const hotelDoc = await Hotel.findOne({ _id: hotelId }, { status: 1, features: 1 }).lean();
    if (!hotelDoc) return res.status(404).json({ error: 'Hotel not found', message: 'This QR code is not valid. Please ask staff for a new QR code.' });
    if (!['trial', 'active'].includes((hotelDoc as any).status)) {
      return res.status(403).json({ error: 'This hotel is not currently active', message: 'This restaurant is not taking orders right now. Please ask staff.' });
    }

    const catFilter:  any = { isActive: true, isDeleted: false, hotelId };
    const prodFilter: any = { isAvailable: true, isDeleted: false, hotelId };
    const settingsFilter: any = { hotelId };

    const [categories, products, settingsDoc, gwConfig] = await Promise.all([
      Category.find(catFilter).sort({ sortOrder: 1 }),
      // Phase 5 · Batch 4: add-on groups are sent populated (the QR product sheet reads their options;
      // unpopulated ids made it fail for any dish with add-ons). Same match rule as productRoutes, active only.
      Product.find(prodFilter).select('-recipe').populate('category', 'name icon color')
        .populate({ path: 'modifierGroups', match: { isDeleted: false, isActive: true } }).sort({ name: 1 }),
      Settings.findOne(settingsFilter),
      // Same check as POST /orders: an active gateway whose SDK is integrated.
      PaymentGatewayConfig.findOne({ hotelId, isActive: true, isDeleted: false }, { gatewayType: 1 }).lean(),
    ]);
    const onlinePayment = !!gwConfig && GatewayFactory.isRegistered((gwConfig as any).gatewayType);

    // Top-5 bestselling product IDs by total quantity ordered (non-critical)
    let bestsellerIds: string[] = [];
    if (hotelId) {
      try {
        const bs = await Order.aggregate([
          { $match: { hotelId, status: { $ne: 'cancelled' } } },
          { $unwind: '$items' },
          { $group: { _id: '$items.product', count: { $sum: '$items.quantity' } } },
          { $sort: { count: -1 } },
          { $limit: 5 },
        ]);
        bestsellerIds = bs.map((b: any) => b._id?.toString()).filter(Boolean);
      } catch { /* non-critical */ }
    }

    const settings = settingsDoc || { hotelName: 'My Hotel', address: '', phone: '', currencySymbol: '₹' };

    // Resolve hotelId: prefer products (always have it), fall back to settings
    const resolvedHotelId =
      (products[0] as any)?.hotelId?.toString() ||
      (settingsDoc as any)?.hotelId?.toString();

    const hf = (hotelDoc as any).features ?? {};
    res.json({
      hotel: {
        id:       resolvedHotelId,
        name:     settings.hotelName,
        address:  settings.address,
        phone:    settings.phone,
        currency: settings.currencySymbol,
        // QR client reads these to decide which ordering flow to use (additive; existing clients ignore unknown fields)
        features: {
          tableSessions:          Boolean(hf.tableSessions),
          customerIdentification: hf.customerIdentification ?? 'disabled',
          qrOrdering:             hf.qrOrdering !== false,
          // Owner decision (2 Dec 2026): without table sessions, QR guests may order only when they
          // can pay online; otherwise the menu is view-only.
          onlinePayment,
        },
      },
      categories,
      products: products.map(p => {
        const obj = (p as any).toObject ? (p as any).toObject() : { ...p };
        if (obj.imageStatus === 'placeholder') obj.image = '';
        return obj;
      }),
      bestsellerIds,
      cachedAt: new Date().toISOString(),
    });
  } catch (err) {
    sendError(res, 500, 'Failed to load menu', err);
  }
});

// POST /api/public/orders
// Public order placement — no auth, used by QR menu customers
router.post('/orders', publicWriteLimiter, async (req: Request, res: Response) => {
  // Hoisted so the duplicate-key catch block can use the server-validated value
  // rather than re-reading from req.body.
  let resolvedHotelId = '';
  try {
    // Accept both 'hotel' and 'hotelId' field names for backward compatibility
    const { hotel, hotelId: hotelIdField, items: clientItems, tableNumber, customerName, customerPhone, notes, isParcel, source, orderSource: reqOrderSource, paymentMethod: reqPaymentMethod } = req.body;
    const hotelParam = hotel || hotelIdField;

    if (!hotelParam || !mongoose.Types.ObjectId.isValid(hotelParam)) {
      return res.status(400).json({ message: 'hotel param required' });
    }
    if (!clientItems?.length) {
      return res.status(400).json({ message: 'items required' });
    }
    if (!String(customerName || '').trim()) {
      return res.status(400).json({ message: 'Customer name is required' });
    }

    // Verify hotel exists, is active, and has qrOrdering enabled
    const hotelDoc = await Hotel.findOne({ _id: hotelParam }, { status: 1, features: 1 }).lean();
    if (!hotelDoc) return res.status(404).json({ message: 'Hotel not found' });
    if (!['trial', 'active'].includes((hotelDoc as any).status)) {
      return res.status(403).json({ message: 'This hotel is not currently accepting orders' });
    }
    if ((hotelDoc as any).features?.qrOrdering === false) {
      return res.status(403).json({ code: 'FEATURE_DISABLED', message: 'QR ordering is not enabled for this hotel.' });
    }

    const hotelId = String(hotelParam);
    resolvedHotelId = hotelId; // make available to the duplicate-key catch block

    // Resolve orderSource from body (accepts 'orderSource' and legacy 'source' field)
    const rawSource = String(reqOrderSource || source || '');
    const orderSource: 'qr' | 'kiosk' | 'dine-in' =
      rawSource === 'kiosk' ? 'kiosk' :
      rawSource === 'dine-in' ? 'dine-in' : 'qr';

    // Kiosk orderSource requires the premium kiosk feature flag to be enabled.
    // Without this check, any public client with a known hotelId could send
    // orderSource=kiosk + paymentMethod=cash to bypass QR Razorpay enforcement.
    if (orderSource === 'kiosk' && (hotelDoc as any).features?.kiosk !== true) {
      return res.status(403).json({
        code:    'FEATURE_DISABLED',
        message: 'Kiosk ordering is not enabled for this hotel.',
      });
    }

    const wantsRazorpay = String(reqPaymentMethod || '').toLowerCase() === 'razorpay';

    // QR orders are Razorpay-only — cash must be rejected before any DB work
    if (orderSource === 'qr' && !wantsRazorpay) {
      return res.status(400).json({
        code:    'CASH_NOT_ALLOWED',
        message: 'QR orders require Razorpay payment. Cash is not accepted for QR ordering.',
      });
    }

    // Idempotency guard: if the client sends an offlineId (UUID generated before the request),
    // return the existing order rather than creating a duplicate. The sparse unique index on
    // Order.offlineId is the DB-level guard; this findOne is the fast path.
    const offlineId: string | null =
      typeof req.body.offlineId === 'string' && req.body.offlineId.trim()
        ? req.body.offlineId.trim().slice(0, 64)
        : null;
    if (offlineId) {
      const dup = await Order.findOne({ offlineId, hotelId });
      if (dup) return res.status(200).json(dup);
    }

    // All items must reference a product by ObjectId so prices are always verified
    // against the server-side catalog. Phase 5 · Batch 4: the same pricing as the QR session
    // flow (utils/qrOrderItems.ts) — an unavailable item refuses the order and is named
    // (P4-QR-04), size / add-ons are priced and item notes kept (P4-QR-09).
    if (clientItems.length > 50) {
      return res.status(400).json({ message: 'Order cannot contain more than 50 items' });
    }
    const priced = await priceQrItems(clientItems, hotelId, orderSource);
    if (priced.refusal || !priced.result) {
      const { status, ...body } = priced.refusal!;
      return res.status(status).json(body);
    }
    const { validatedItems, subtotal, taxTotal } = priced.result;

    // Verify Razorpay gateway is configured for orders that require it
    const isRazorpayOrder = wantsRazorpay && (orderSource === 'qr' || orderSource === 'kiosk');
    if (isRazorpayOrder) {
      const gwConfig = await PaymentGatewayConfig.findOne({
        hotelId:   new mongoose.Types.ObjectId(hotelId),
        isActive:  true,
        isDeleted: false,
      }).lean();
      if (!gwConfig || !GatewayFactory.isRegistered((gwConfig as any).gatewayType)) {
        return res.status(402).json({
          code:    'NO_PAYMENT_GATEWAY',
          message: 'Online payment is not configured for this hotel. Please pay at the counter.',
        });
      }
    }

    // Pay before kitchen: a cash order waits at the counter until it is paid.
    const orderStatus     = isRazorpayOrder || await payBeforeKitchenEnabled(String(hotelId)) ? 'payment_pending' : 'pending';
    const paymentMethodDb = isRazorpayOrder ? 'razorpay' : 'cash';

    const grandTotal = subtotal + taxTotal;
    const orderNumber = await generateOrderNumber(hotelId);
    const order = new Order({
      hotelId,
      offlineId: offlineId ?? undefined,
      orderNumber,
      items:        validatedItems,
      subtotal:     +subtotal.toFixed(2),
      taxTotal:     +taxTotal.toFixed(2),
      discountAmount: 0,
      grandTotal:   +grandTotal.toFixed(2),
      tableNumber:  String(tableNumber || '').slice(0, 20),
      customerName: String(customerName || '').slice(0, 60),
      // Same normalisation as counter billing: digits only, no leading zeros, max 12
      customerPhone: String(customerPhone || '').replace(/\D/g, '').replace(/^0+/, '').slice(0, 12) || undefined,
      notes:        String(notes || '').slice(0, 200),
      isParcel:     Boolean(isParcel),
      orderSource:   orderSource,
      paymentMethod: paymentMethodDb,
      status:        orderStatus as any,
    });
    await order.save();

    // Only confirmed (cash) orders go to kitchen immediately.
    // Razorpay orders (QR or kiosk) stay as payment_pending until qr-verify releases them.
    if (orderStatus === 'pending') {
      // Fire-and-forget KOT print — never blocks the order response
      scheduleKOTPrint(hotelId, {
        _id:         order._id,
        orderNumber: order.orderNumber,
        tableNumber: order.tableNumber,
        customerName: order.customerName,
        items:       order.items as { productName: string; quantity: number }[],
        notes:       order.notes,
        orderSource: order.orderSource,
        createdAt:   order.createdAt,
      }).catch(() => {});

      // Emit socket event so admin sees the order instantly
      try {
        if (!io) {
          logger.error('[menuRoutes] io is undefined — circular import issue');
        } else {
          const room = `hotel_${hotelId}`;
          const sockets = await io.in(room).allSockets();
          logger.info('[menuRoutes] emitting new_order', {
            room,
            clientsInRoom: sockets.size,
            socketIds:     Array.from(sockets),
          });
          io.to(room).emit('new_order', {
            _id:           order._id.toString(),
            orderNumber:   order.orderNumber,
            tableNumber:   order.tableNumber,
            customerName:  order.customerName,
            customerPhone: order.customerPhone,
            grandTotal:    order.grandTotal,
            itemCount:     order.items.length,
            orderSource:   order.orderSource,
            notes:         (order as any).notes || undefined,
            createdAt:     (order as any).createdAt,
            items:         order.items.map((i: any) => ({
              productName:   i.productName,
              quantity:      i.quantity,
              price:         i.price,
              variantName:   i.variantName   || undefined,
              modifierNames: (i.selectedModifiers || []).map((m: any) => m.modifierOptionName).filter(Boolean),
            })),
          });
        }
      } catch (emitErr: any) {
        logger.error('[menuRoutes] socket emit error', { error: emitErr?.message || String(emitErr) });
      }
    }

    res.status(201).json(order);
  } catch (error: any) {
    // Two concurrent submissions of the same offlineId can race past the findOne above.
    // The sparse unique index then rejects the second insert with code 11000.
    // Return the already-saved order instead of a 400.
    if (error.code === 11000 && error.keyPattern?.offlineId) {
      try {
        const saved = await Order.findOne({
          offlineId: req.body.offlineId,
          hotelId:   resolvedHotelId, // server-validated; never from req.body directly
        });
        if (saved) return res.status(200).json(saved);
      } catch { /* fall through to generic error */ }
    }
    sendError(res, 400, error?.message || 'Invalid order data', error);
  }
});

// GET /api/public/bill?table=<tableNumber>&hotel=<hotelId>
// Returns running bill for a table (all today's non-cancelled orders)
router.get('/bill', publicReadLimiter, async (req: Request, res: Response) => {
  try {
    const { table, hotel } = req.query as { table?: string; hotel?: string };
    if (!table) return res.status(400).json({ message: 'table param required' });
    if (!hotel || !mongoose.Types.ObjectId.isValid(hotel)) {
      return res.status(400).json({ message: 'hotel param required' });
    }

    const hotelId = new mongoose.Types.ObjectId(hotel);

    const startOfDay = todayRange().start;   // P4-RPT-11: hotel day (IST), not the server clock

    const filter: any = {
      hotelId,
      tableNumber: table,
      status: { $nin: ['cancelled'] },
      createdAt: { $gte: startOfDay },
    };

    const orders = await Order.find(filter).sort({ createdAt: 1 }).lean();

    // Merge items across all orders by (name + price) key
    const itemMap: Record<string, { productName: string; quantity: number; price: number; taxPercent: number; total: number }> = {};
    let subtotal = 0;
    let taxTotal = 0;

    for (const order of orders as any[]) {
      for (const item of order.items) {
        const key = `${item.productName}__${item.price}`;
        if (itemMap[key]) {
          itemMap[key].quantity += item.quantity;
          itemMap[key].total    += item.price * item.quantity;
        } else {
          itemMap[key] = {
            productName: item.productName,
            quantity:    item.quantity,
            price:       item.price,
            taxPercent:  item.taxPercent || 0,
            total:       item.price * item.quantity,
          };
        }
        subtotal += item.price * item.quantity;
        taxTotal += item.taxAmount || 0;
      }
    }

    res.json({
      table,
      orderCount: orders.length,
      items:      Object.values(itemMap),
      subtotal:   +subtotal.toFixed(2),
      taxTotal:   +taxTotal.toFixed(2),
      grandTotal: +(subtotal + taxTotal).toFixed(2),
      fetchedAt:  new Date().toISOString(),
    });
  } catch (err) {
    sendError(res, 500, 'Failed to load bill', err);
  }
});

export default router;
