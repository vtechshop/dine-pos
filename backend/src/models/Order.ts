import mongoose, { Schema, Document } from 'mongoose';

export interface ISelectedModifier {
  modifierGroupId:   string;
  modifierGroupName: string;
  modifierOptionId:  string;
  modifierOptionName: string;
  modifierPrice:     number;
  modifierTotal:     number;
}

// Single item in an order
export interface IOrderItem {
  product: mongoose.Types.ObjectId;
  productName: string;
  variantId: string;
  variantName: string;
  selectedModifiers: ISelectedModifier[];
  quantity: number;
  price: number;
  taxPercent: number;
  taxAmount: number;
  total: number;
  hsnCode: string;
  discountAllocated: number;
  notes?: string;
}

export interface IOrder extends Document {
  hotelId: mongoose.Types.ObjectId;
  orderNumber: string;
  offlineId: string | null;
  items: IOrderItem[];
  subtotal: number;
  taxTotal: number;
  discountAmount: number;
  grandTotal: number;
  paymentMethod: 'cash' | 'upi' | 'upi_intent' | 'upi_qr' | 'upi_collect' | 'card' | 'split' | 'razorpay';
  splitDetails: {
    cash?: number;
    upi?: number;
    card?: number;
  };
  transactionId: string;
  upiApp: string;
  paymentTime: Date | null;
  amountSettled: number;      // Batch 2 ledger: sum of allocations (see utils/paymentLedger.ts)
  ledger: boolean;            // Batch 2 ledger: true once a ledger entry exists for this order
  paymentDiscount: number;    // discount given at payment time (already off grandTotal)
  writeOffAmount: number;     // amount written off by a manager
  payments: Array<{
    mode: 'cash' | 'upi_intent' | 'upi_qr' | 'upi_collect' | 'card';
    amount: number;
    transactionId?: string;
  }>;
  status: 'pending' | 'payment_pending' | 'preparing' | 'ready' | 'served' | 'completed' | 'cancelled';
  orderSource: 'dine-in' | 'takeaway' | 'swiggy' | 'zomato' | 'qr' | 'kiosk' | 'waiter' | 'admin';
  isParcel: boolean;
  customerName: string;
  customerPhone: string;
  tableNumber: string;
  notes: string;
  guestCount?: number | null;   // dine-in covers entered at the POS (Phase 5 · Batch 7, P4-POS)
  servedBy: string;
  servedAt: Date | null;
  completedBy: string;
  completedAt: Date | null;
  cashierId: string;
  waiterId?: string;          // waiter who placed the order ('' for counter / QR / online orders)
  placedBy?: string;          // 'waiter' | 'cashier' | 'admin' for staff orders; '' = customer (QR / kiosk) or online
  placedByName?: string;      // the waiter's or cashier's name
  tipAmount: number;        // gratuity recorded at payment time (never affects grandTotal)
  tipMethod?: string;         // Batch 3: 'cash' | 'upi' | 'card' — how the tip was paid (ledger 'tip' entry)
  // ── Table Session / Guest Billing (Architecture v1.1) ───────────────────
  // null for takeaway, aggregator, and hotels with tableSessions=false
  sessionId: mongoose.Types.ObjectId | null;
  guestId: mongoose.Types.ObjectId | null;
  // ── Loyalty (Architecture v1.1) ─────────────────────────────────────────
  redeemedPoints: number;    // loyalty points redeemed against this order
  loyaltyDiscount: number;   // INR value of the loyalty discount applied
  loyaltyEarnedAt: Date | null; // stamp when earn was claimed (idempotency guard)
  couponId:       mongoose.Types.ObjectId | null;
  couponCode:     string;
  couponDiscount: number;
  // ── Gift Voucher (Phase A) ──────────────────────────────────────────────
  giftVoucherId:         mongoose.Types.ObjectId | null;
  giftVoucherCode:       string;
  giftVoucherAmount:     number;
  giftVoucherRestoredAt: Date | null;
  // ── Wallet (Sprint 4 C-03/C-04) ─────────────────────────────────────────
  walletAmount:     number;
  walletCustomerId: mongoose.Types.ObjectId | null;
  walletRestoredAt: Date | null;
  // ── Refund (post-completion) ──────────────────────────────────────────────
  refundedAt:     Date | null;
  refundedBy:     string;
  refundReason:   string;
  refundAmount:   number;
  // ── Delivery / aggregator fields ─────────────────────────────────────────
  platformOrderId:     string;   // Swiggy/Zomato order ref
  deliveryAddress:     string;
  deliveryFee:         number;
  platformCommission:  number;
  estimatedPickupTime: Date | null;
  acceptedAt:          Date | null;
  rejectedAt:          Date | null;
  rejectionReason:     string;
  deliveryPartnerName: string;
  ingredientDeltas?: Map<string, number>;
  createdAt: Date;
  updatedAt: Date;
}

const SelectedModifierSchema: Schema = new Schema({
  modifierGroupId:    { type: String, default: '' },
  modifierGroupName:  { type: String, default: '' },
  modifierOptionId:   { type: String, default: '' },
  modifierOptionName: { type: String, default: '' },
  modifierPrice:      { type: Number, default: 0 },
  modifierTotal:      { type: Number, default: 0 },
}, { _id: false });

const OrderItemSchema: Schema = new Schema({
  product: {
    type: Schema.Types.ObjectId,
    ref: 'Product',
  },
  productName: {
    type: String,
    required: true,
  },
  variantId:         { type: String, default: '' },
  variantName:       { type: String, default: '' },
  selectedModifiers: { type: [SelectedModifierSchema], default: [] },
  quantity: {
    type: Number,
    required: true,
    min: 1,
  },
  price: {
    type: Number,
    required: true,
  },
  taxPercent: {
    type: Number,
    default: 0,
  },
  taxAmount: {
    type: Number,
    default: 0,
  },
  total: {
    type: Number,
    required: true,
  },
  hsnCode:           { type: String, default: '' },
  discountAllocated: { type: Number, default: 0 },
  // Batch 3: the note on this dish ("no onion"). The POS sent it, but it was not stored.
  notes:             { type: String, default: '', maxlength: 200 },
});

const OrderSchema: Schema = new Schema(
  {
    hotelId: { type: Schema.Types.ObjectId, ref: 'Hotel', required: true, index: true },
    orderNumber: {
      type: String,
      required: true,
    },
    offlineId: {
      type: String,
    },
    items: [OrderItemSchema],
    subtotal: {
      type: Number,
      required: true,
    },
    taxTotal: {
      type: Number,
      required: true,
    },
    discountAmount: {
      type: Number,
      default: 0,
    },
    grandTotal: {
      type: Number,
      required: true,
    },
    isParcel: {
      type: Boolean,
      default: false,
    },
    paymentMethod: {
      type: String,
      enum: ['cash', 'upi', 'upi_intent', 'upi_qr', 'upi_collect', 'card', 'split', 'razorpay'],
      default: 'cash',
    },
    splitDetails: {
      cash: { type: Number, default: 0 },
      upi:  { type: Number, default: 0 },
      card: { type: Number, default: 0 },
    },
    transactionId: { type: String, default: '' },
    upiApp:        { type: String, default: '' },
    // When the order became FULLY settled (paid / tendered / written off). Set once by the
    // payment ledger (utils/paymentLedger.ts) and never overwritten (Batch 2). Each individual
    // payment keeps its own time in the PaymentEntry ledger.
    paymentTime:   { type: Date,   default: null },
    // ── Payment ledger (Batch 2, additive) ─────────────────────────────────
    // Sum of ledger allocations to this order (payments, tenders, settlement discounts,
    // write-offs). Outstanding = paymentTime ? 0 : grandTotal − amountSettled.
    amountSettled:   { type: Number, default: 0, min: 0 },
    // true once any ledger entry was recorded for this order; orders without it are legacy
    // (paid before the ledger existed) and are reported through a read-only fallback.
    ledger:          { type: Boolean, default: false },
    // Discount given at payment time (PATCH /:id/payment additionalDiscount) — already taken
    // off grandTotal; stored so reports can show it (was silently dropped before Batch 2).
    paymentDiscount: { type: Number, default: 0, min: 0 },
    writeOffAmount:  { type: Number, default: 0, min: 0 },
    payments: [{
      _id:           false,
      mode:          { type: String, enum: ['cash', 'upi_intent', 'upi_qr', 'upi_collect', 'card'], required: true },
      amount:        { type: Number, required: true },
      transactionId: { type: String, default: '' },
    }],
    status: {
      type: String,
      enum: ['pending', 'payment_pending', 'preparing', 'ready', 'served', 'completed', 'cancelled'],
      default: 'pending',
    },
    customerName: {
      type: String,
      default: '',
      maxlength: [100, 'Customer name cannot exceed 100 characters'],
    },
    customerPhone: {
      type: String,
      default: '',
      maxlength: [20, 'Phone number cannot exceed 20 characters'],
    },
    tableNumber: {
      type: String,
      default: '',
      maxlength: [20, 'Table number cannot exceed 20 characters'],
    },
    notes: {
      type: String,
      default: '',
      maxlength: [500, 'Notes cannot exceed 500 characters'],
    },
    // Phase 5 · Batch 7: how many people the dine-in order is for. Optional; older orders have none.
    guestCount: { type: Number, default: null, min: 1, max: 999 },
    orderSource: {
      type: String,
      enum: ['dine-in', 'takeaway', 'swiggy', 'zomato', 'qr', 'kiosk', 'waiter', 'admin'],
      default: 'dine-in',
    },
    servedBy:    { type: String, default: '' },
    servedAt:    { type: Date, default: null },
    completedBy: { type: String, default: '' },
    completedAt: { type: Date, default: null },
    cashierId:   { type: String, default: '' },
    // The waiter who placed the order, so "food ready" goes to that waiter only (owner, 28 Dec 2026).
    // Older orders have none and keep alerting every waiter.
    waiterId:    { type: String, default: '' },
    // Who placed it, shown on Live Orders (owner, 28 Dec 2026: "waiter ah customer ah therila").
    placedBy:     { type: String, default: '' },
    placedByName: { type: String, default: '' },

    // ── Tip (C-fix: field was handled in PATCH /payment but never persisted) ─
    tipAmount: { type: Number, default: 0, min: 0 },
    tipMethod: { type: String, enum: ['', 'cash', 'upi', 'card'], default: '' },

    // ── Table Session / Guest Billing (Architecture v1.1) ─────────────────
    sessionId: { type: Schema.Types.ObjectId, ref: 'TableSession', default: null },
    guestId:   { type: Schema.Types.ObjectId, ref: 'Guest',        default: null },

    // ── Loyalty (Architecture v1.1) ───────────────────────────────────────
    redeemedPoints:  { type: Number, default: 0, min: 0 },
    loyaltyDiscount: { type: Number, default: 0, min: 0 },
    loyaltyEarnedAt: { type: Date, default: null },

    // ── Coupon (Architecture v1.2) ────────────────────────────────────────────
    couponId:       { type: Schema.Types.ObjectId, ref: 'Coupon', default: null },
    couponCode:     { type: String, default: '' },
    couponDiscount: { type: Number, default: 0, min: 0 },

    // ── Gift Voucher (Phase A) ─────────────────────────────────────────────────
    giftVoucherId:         { type: Schema.Types.ObjectId, ref: 'GiftVoucher', default: null },
    giftVoucherCode:       { type: String, default: '' },
    giftVoucherAmount:     { type: Number, default: 0, min: 0 },
    giftVoucherRestoredAt: { type: Date, default: null },

    // ── Wallet (Sprint 4 C-03/C-04) ──────────────────────────────────────
    walletAmount:     { type: Number, default: 0, min: 0 },
    walletCustomerId: { type: Schema.Types.ObjectId, ref: 'CustomerProfile', default: null },
    walletRestoredAt: { type: Date, default: null },

    // ── Refund (post-completion) ──────────────────────────────────────────
    refundedAt:   { type: Date,   default: null },
    refundedBy:   { type: String, default: '' },
    refundReason: { type: String, default: '' },
    refundAmount: { type: Number, default: 0 },

    // ── Cancellation (Batch 3 · 3C, additive) ───────────────────────────────
    // The reason the admin typed was thrown away; now kept with who and when.
    cancelReason: { type: String, default: '', maxlength: 300 },
    cancelledBy:  { type: String, default: '' },
    cancelledAt:  { type: Date,   default: null },

    // ── Delivery / aggregator fields ──────────────────────────────────────
    platformOrderId:     { type: String, default: '' },
    deliveryAddress:     { type: String, default: '', maxlength: 500 },
    deliveryFee:         { type: Number, default: 0 },
    platformCommission:  { type: Number, default: 0 },
    estimatedPickupTime: { type: Date,   default: null },
    acceptedAt:          { type: Date,   default: null },
    rejectedAt:          { type: Date,   default: null },
    rejectionReason:     { type: String, default: '' },
    deliveryPartnerName: { type: String, default: '' },

    // ── Stock deduction audit (P1-9: asymmetric clamp fix) ───────────────────
    // Records the ACTUAL quantity deducted per ingredient (may be less than
    // recipe demand if stock was insufficient). Used on cancellation to restore
    // exactly what was taken rather than the full recipe amount.
    ingredientDeltas: { type: Map, of: Number },
  },
  { timestamps: true }
);

// Compound indexes for common query patterns
OrderSchema.index({ hotelId: 1, orderNumber: 1 }, { unique: true });        // per-hotel unique order numbers — two hotels can share the same ORD-YYYYMMDD-NNN format without collision
OrderSchema.index({ hotelId: 1, createdAt: -1 });                           // order list per hotel
OrderSchema.index({ hotelId: 1, status: 1, createdAt: -1 });                // filtered order list
OrderSchema.index({ hotelId: 1, orderSource: 1, createdAt: -1 });           // source filter (Swiggy/Zomato analytics)
OrderSchema.index({ hotelId: 1, customerPhone: 1, createdAt: -1 });         // customer aggregation — skips null/empty phones efficiently
OrderSchema.index({ createdAt: -1 });                                        // admin-wide report
// M-8: cross-hotel revenue aggregations filter { status: {$ne:'cancelled'}, createdAt: {$gte:..} }.
// Adding status to the index lets MongoDB apply the status filter from the index without
// fetching each document, reducing the effective scan size for the SA dashboard aggregations.
OrderSchema.index({ createdAt: -1, status: 1 });
// Per-hotel unique index for offline orders: only indexes documents where offlineId is a
// string (partialFilterExpression excludes null/missing). Two hotels can share the same
// mobile-generated id; a global unique index was incorrect. sparse:true cannot be used on
// a compound index when hotelId is always present — explicit nulls are not excluded.
OrderSchema.index(
  { hotelId: 1, offlineId: 1 },
  { unique: true, partialFilterExpression: { offlineId: { $type: 'string' } } },
);
// ── Table Session indexes (Architecture v1.1) ────────────────────────────
// Find all orders in a session (used by guest bill aggregation and cashier merged bill)
OrderSchema.index({ sessionId: 1 }, { sparse: true });
// Find orders for a specific guest (used by guest bill view — hot path)
OrderSchema.index({ guestId: 1 }, { sparse: true });
// Combined: all orders for a session filtered by guest (most common guest bill query)
OrderSchema.index({ sessionId: 1, guestId: 1 }, { sparse: true });
// Legacy table bill: menuRoutes filters by hotelId + tableNumber + createdAt (today's orders)
OrderSchema.index({ hotelId: 1, tableNumber: 1, createdAt: -1 });
// ── Aggregator / delivery index ───────────────────────────────────────────
// Unique per-hotel aggregator order reference — prevents Swiggy/Zomato webhook
// retries from creating duplicate orders. partialFilterExpression excludes normal
// POS/QR/Kiosk orders where platformOrderId is '' (the default). The old
// single-field sparse index is superseded by this compound index.
OrderSchema.index(
  { hotelId: 1, platformOrderId: 1 },
  {
    unique: true,
    partialFilterExpression: { platformOrderId: { $type: 'string', $gt: '' } },
  },
);
// ── AI analytics indexes ──────────────────────────────────────────────────
// Kitchen analytics: filters by status IN ['completed','served'] + completedAt != null.
// Without completedAt in the index, MongoDB must fetch every doc in the date window
// to apply the completedAt predicate after the status filter.
OrderSchema.index({ hotelId: 1, status: 1, createdAt: -1, completedAt: 1 });
// Staff analytics: filters by cashierId != null across the 30-day window.
// The existing { hotelId:1, status:1, createdAt:-1 } covers status but not cashierId,
// leaving the cashierId predicate as an in-memory post-scan filter.
OrderSchema.index({ hotelId: 1, cashierId: 1, createdAt: -1 }, { sparse: true });
// Cross-tenant status count for Super Admin live monitoring (no hotelId filter)
OrderSchema.index({ status: 1 });

export default mongoose.model<IOrder>('Order', OrderSchema);
