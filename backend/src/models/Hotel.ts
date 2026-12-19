import mongoose, { Schema, Document } from 'mongoose';

export type CustomerIdentificationMode = 'disabled' | 'name_only' | 'name_mobile';

export interface IFeatureFlags {
  // ── Existing flags (never change defaults) ───────────────────────────────
  payment: boolean;
  reservations: boolean;
  customerChat: boolean;
  qrOrdering: boolean;
  expenses: boolean;
  reports: boolean;
  tables: boolean;
  ingredients: boolean;
  waste: boolean;
  aggregator: boolean;

  // ── Table Session & Guest Billing (Architecture v1.1) ────────────────────
  tableSessions: boolean;

  // ── Customer & Loyalty (Architecture v1.1) ───────────────────────────────
  // Dependency graph enforced in super-admin UI:
  //   tableSessions → customerIdentification → customerDatabase
  //   customerDatabase + name_mobile → loyaltyProgram
  customerIdentification: CustomerIdentificationMode;
  customerDatabase: boolean;
  loyaltyProgram: boolean;
  birthdayOffers: boolean;
  whatsappNotifications: boolean;
  smsNotifications: boolean;
  digitalReceipts: boolean;
  customerOrderHistory: boolean;
  marketingCampaigns: boolean;

  // ── Operations (v1.2) ────────────────────────────────────────────────────
  shift: boolean;       // shift management with backend persistence
  kiosk: boolean;       // self-service kiosk mode (premium)
  ai: boolean;          // AI suite — analytics, alerts, forecasting, chat, OCR (premium)
  supplyChain: boolean; // GRN, PO, vendors, purchase invoices, vendor returns

  // ── Accounting Integrations (v1.3) ───────────────────────────────────────
  tally: boolean;       // Tally Direct Sync — outbox → Local Bridge → TallyPrime

  // ── Multi-Branch (v1.4) ───────────────────────────────────────────────────
  multiBranch: boolean; // org-level branch management — each branch is a separate Hotel doc

  // ── Org Loyalty (v1.5) ────────────────────────────────────────────────────
  orgLoyalty:        boolean; // HQ master switch — enables org-wide loyalty
  orgLoyaltyEnabled: boolean; // per-branch switch (HQ admin only; default true)
}

export type BusinessType =
  | 'restaurant' | 'hotel' | 'bakery' | 'cafe' | 'sweet-shop'
  | 'juice-shop' | 'fast-food' | 'cloud-kitchen' | 'food-court' | 'mess' | 'catering'
  | 'veg' | 'non-veg' | 'both';

export interface IHotel extends Document {
  // Basic Info
  hotelName: string;
  ownerName: string;
  businessType: BusinessType;
  referralCode: string;

  // Contact
  phone: string;
  email: string;
  address: string;
  city: string;
  state: string;
  pincode: string;

  // Legal
  fssaiNumber: string;
  fssaiVerified: boolean;
  gstNumber: string;
  gstVerified: boolean;
  panNumber: string;
  panVerified: boolean;

  // Bank
  bankName: string;
  bankBranch: string;
  bankAccountHolder: string;
  bankAccountNumber: string;
  bankIfscCode: string;
  ifscVerified: boolean;

  // Auth credentials (set by super admin on approval)
  adminId: string;
  adminPasswordHash: string;
  // Login the owner chose on the registration form; becomes adminId / adminPasswordHash on approval
  requestedAdminId: string;
  requestedPasswordHash: string;

  // Status — 'trial' = approved + within trial period
  status: 'pending' | 'trial' | 'active' | 'expired' | 'suspended' | 'rejected';
  rejectionReason: string;
  approvedAt: Date | null;

  // Credential reset
  resetRequested: boolean;
  resetRequestedAt: Date | null;
  resetFulfilledAt: Date | null;

  // Trial management
  trialStartDate: Date | null;
  trialEndDate: Date | null;
  trialReminder7SentAt: Date | null;
  trialReminder12SentAt: Date | null;

  // Subscription
  subscriptionPlan: 'none' | 'starter' | 'professional' | 'enterprise' | 'standard';
  planStartDate: Date | null;
  planExpiryDate: Date | null;

  // New subscription fields (canonical)
  subscriptionType: 'trial' | 'starter' | 'professional' | 'enterprise' | 'standard';
  subscriptionStartDate: Date | null;
  subscriptionEndDate: Date | null;

  // ── DinePOS SaaS Billing (Razorpay Subscriptions) ──────────────────────────
  saasAnnualPrice:         number | null;     // null = standard ₹14,000/year; set by SA for custom pricing (in INR)
  rzpCustomPlanId:         string;            // plan_xxx created for custom price; empty = standard plan set in Super Admin
  rzpSubscriptionId:       string;            // sub_xxx — current Razorpay subscription
  rzpSubscriptionStatus:   string;            // mirrors Razorpay status: created|authenticated|active|pending|halted|cancelled|completed
  rzpNextBillingAt:        Date | null;       // next charge timestamp from Razorpay charge_at

  // ── Printer Entitlement (one-time on first subscription) ───────────────────
  printerEntitlementGranted:     boolean;     // true after first subscription activation (never reset)
  printerEntitlementFulfilledAt: Date | null; // SA stamps when 2 printers physically shipped
  printerEntitlementSkipped:     boolean;     // SA marks "not applicable" for this hotel

  // Feature flags (per-hotel capability toggles)
  features: IFeatureFlags;

  // Legacy Premium / Subscription (kept for backwards compat)
  isPremium: boolean;
  premiumPlan: string;
  premiumExpiry: Date | null;
  trialEndsAt: Date | null;

  // Super admin internal note
  saNote: string;
  saNotedAt: Date | null;
  timezone: string;

  // Bootstrap status — tracks whether initial setup completed after approval
  bootstrapStatus: 'pending' | 'completed' | 'failed' | null;

  // ── Multi-Branch (v1.4) ───────────────────────────────────────────────────
  // null = standalone hotel (default) or a headquarters org.
  // set  = this Hotel is a branch; parentHotelId points to the HQ Hotel.
  parentHotelId:  mongoose.Types.ObjectId | null;
  branchCode:     string;     // short unique code within the org (e.g. "NORTH", "MALL")
  branchName:     string;     // display name for this branch location
  isHeadquarters: boolean;    // true once the first child branch is created under this Hotel
  maxBranches:    number;     // subscription-enforced branch limit (default 1)
  maxCashierDiscountPercent: number; // 0 = cashiers cannot discount; 1-100 = cap in % of subtotal

  createdAt: Date;
  updatedAt: Date;
}

const HotelSchema: Schema = new Schema(
  {
    hotelName:        { type: String, required: true },
    ownerName:        { type: String, required: true },
    businessType: {
      type: String,
      enum: ['restaurant', 'hotel', 'bakery', 'cafe', 'sweet-shop', 'juice-shop', 'fast-food',
             'cloud-kitchen', 'food-court', 'mess', 'catering', 'veg', 'non-veg', 'both'],
      default: 'restaurant',
    },
    referralCode:     { type: String, default: '' },

    phone:            { type: String, required: true },
    email:            { type: String, default: '' },
    address:          { type: String, default: '' },
    city:             { type: String, default: '' },
    state:            { type: String, default: '' },
    pincode:          { type: String, default: '' },

    fssaiNumber:      { type: String, default: '' },
    fssaiVerified:    { type: Boolean, default: false },
    gstNumber:        { type: String, default: '' },
    gstVerified:      { type: Boolean, default: false },
    panNumber:        { type: String, default: '' },
    panVerified:      { type: Boolean, default: false },

    bankName:         { type: String, default: '' },
    bankBranch:       { type: String, default: '' },
    bankAccountHolder:{ type: String, default: '' },
    bankAccountNumber:{ type: String, default: '' },
    bankIfscCode:     { type: String, default: '' },
    ifscVerified:     { type: Boolean, default: false },

    adminId:          { type: String, default: '' },
    adminPasswordHash:{ type: String, default: '' },
    requestedAdminId:     { type: String, default: '' },
    requestedPasswordHash:{ type: String, default: '', select: false },

    status:             { type: String, enum: ['pending', 'trial', 'active', 'expired', 'suspended', 'rejected'], default: 'pending' },
    rejectionReason:    { type: String, default: '' },
    approvedAt:         { type: Date, default: null },

    resetRequested:     { type: Boolean, default: false },
    resetRequestedAt:   { type: Date, default: null },
    resetFulfilledAt:   { type: Date, default: null },

    // Trial management
    trialStartDate:       { type: Date, default: null },
    trialEndDate:         { type: Date, default: null },
    trialReminder7SentAt: { type: Date, default: null },
    trialReminder12SentAt:{ type: Date, default: null },

    // Subscription (legacy)
    subscriptionPlan:   { type: String, enum: ['none', 'starter', 'professional', 'enterprise', 'standard'], default: 'none' },
    planStartDate:      { type: Date, default: null },
    planExpiryDate:     { type: Date, default: null },

    // Subscription (canonical)
    subscriptionType:       { type: String, enum: ['trial', 'starter', 'professional', 'enterprise', 'standard'], default: 'trial' },
    subscriptionStartDate:  { type: Date, default: null },
    subscriptionEndDate:    { type: Date, default: null },

    // ── DinePOS SaaS Billing (Razorpay Subscriptions) ──────────────────────────
    saasAnnualPrice:         { type: Number, default: null },
    rzpCustomPlanId:         { type: String, default: '' },
    rzpSubscriptionId:       { type: String, default: '' },
    rzpSubscriptionStatus:   { type: String, default: '' },
    rzpNextBillingAt:        { type: Date,   default: null },

    // ── Printer Entitlement ───────────────────────────────────────────────────
    printerEntitlementGranted:     { type: Boolean, default: false },
    printerEntitlementFulfilledAt: { type: Date,    default: null  },
    printerEntitlementSkipped:     { type: Boolean, default: false },

    // Feature flags
    features: {
      // ── Existing (defaults unchanged) ──────────────────────────────────
      payment:        { type: Boolean, default: false },
      reservations:   { type: Boolean, default: true },
      customerChat:   { type: Boolean, default: true },
      qrOrdering:     { type: Boolean, default: true },
      expenses:       { type: Boolean, default: true },
      reports:        { type: Boolean, default: true },
      tables:         { type: Boolean, default: true },
      ingredients:    { type: Boolean, default: false },
      waste:          { type: Boolean, default: false },
      aggregator:     { type: Boolean, default: false },

      // ── Table Sessions (Architecture v1.1) — default false ─────────────
      tableSessions:           { type: Boolean, default: false },

      // ── Customer & Loyalty (Architecture v1.1) — all opt-in ────────────
      customerIdentification:  {
        type: String,
        enum: ['disabled', 'name_only', 'name_mobile'],
        default: 'disabled',
      },
      customerDatabase:        { type: Boolean, default: false },
      loyaltyProgram:          { type: Boolean, default: false },
      birthdayOffers:          { type: Boolean, default: false },
      whatsappNotifications:   { type: Boolean, default: false },
      smsNotifications:        { type: Boolean, default: false },
      digitalReceipts:         { type: Boolean, default: false },
      customerOrderHistory:    { type: Boolean, default: false },
      marketingCampaigns:      { type: Boolean, default: false },

      // ── Operations (v1.2) ──────────────────────────────────────────────
      shift:       { type: Boolean, default: true  },
      kiosk:       { type: Boolean, default: false },
      ai:          { type: Boolean, default: false },
      supplyChain: { type: Boolean, default: true  }, // default ON for existing hotels

      // ── Accounting Integrations (v1.3) ─────────────────────────────────
      tally:       { type: Boolean, default: false },

      // ── Multi-Branch (v1.4) ───────────────────────────────────────────
      multiBranch: { type: Boolean, default: false },

      // ── Org Loyalty (v1.5) ─────────────────────────────────────────────
      orgLoyalty:        { type: Boolean, default: false },
      orgLoyaltyEnabled: { type: Boolean, default: true  },
    },

    // ── Multi-Branch fields (v1.4) ────────────────────────────────────────
    parentHotelId:  { type: Schema.Types.ObjectId, ref: 'Hotel', default: null },
    branchCode:     { type: String, default: '' },
    branchName:     { type: String, default: '' },
    isHeadquarters:            { type: Boolean, default: false },
    maxBranches:               { type: Number, default: 1 },
    maxCashierDiscountPercent: { type: Number, default: 0, min: 0, max: 100 },

    // Legacy premium fields (backwards compat)
    isPremium:          { type: Boolean, default: false },
    premiumPlan:        { type: String, default: 'free' },
    premiumExpiry:      { type: Date, default: null },
    trialEndsAt:        { type: Date, default: null },

    // Super admin internal note
    saNote:             { type: String, default: '' },
    saNotedAt:          { type: Date, default: null },
    timezone:           { type: String, default: 'Asia/Kolkata' },

    // Bootstrap status — tracks initial setup after approval; null = legacy/unknown
    bootstrapStatus:    { type: String, enum: ['pending', 'completed', 'failed'], default: null },
  },
  { timestamps: true }
);

HotelSchema.index({ phone: 1 });                    // login + registration lookup
HotelSchema.index({ status: 1 });                   // super admin hotel list filter
// Partial filter excludes empty-string adminId (set during registration before approval assigns credentials)
// sparse:true alone would still index "" and cause E11000 when multiple hotels register concurrently
HotelSchema.index({ adminId: 1 }, { unique: true, partialFilterExpression: { adminId: { $gt: '' } } });
HotelSchema.index({ status: 1, trialEndDate: 1 });  // churn risk query
HotelSchema.index({ status: 1, subscriptionEndDate: 1 }); // pending renewals query
HotelSchema.index({ rzpSubscriptionId: 1 }, { sparse: true }); // O(1) lookup by Razorpay subscription ID in webhook handler
HotelSchema.index({ printerEntitlementGranted: 1, printerEntitlementFulfilledAt: 1 }, { sparse: true }); // SA printer fulfillment queue
HotelSchema.index({ createdAt: -1 });               // latest registrations
// H-8: text index for SA hotel search — replaces per-field regex full scans
HotelSchema.index({ hotelName: 'text', ownerName: 'text', phone: 'text', fssaiNumber: 'text' }, { name: 'hotel_search_text' });
// M-13: sparse index on resetRequested — SA dashboard polls this field every 30s
HotelSchema.index({ resetRequested: 1 }, { sparse: true });
// Multi-Branch v1.4 — list all branches of an HQ hotel efficiently
HotelSchema.index({ parentHotelId: 1 }, { sparse: true });
// branchCode must be unique within an org; exclude standalone hotels (parentHotelId:null)
HotelSchema.index(
  { parentHotelId: 1, branchCode: 1 },
  // No `sparse`: MongoDB rejects sparse + partialFilterExpression, so the index was
  // never built and branch-code uniqueness was not enforced. The partial filter alone
  // already excludes standalone hotels and empty codes.
  { unique: true, partialFilterExpression: { parentHotelId: { $type: 'objectId' }, branchCode: { $gt: '' } } },
);

export default mongoose.model<IHotel>('Hotel', HotelSchema);
