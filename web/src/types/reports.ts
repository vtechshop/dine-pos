export interface SalesReport {
  date?: string;
  from?: string;
  to?: string;
  totalSales: number;
  totalTax: number;
  totalDiscount: number;
  totalOrders: number;
  parcelOrders: number;
  parcelRevenue: number;
  cancelledOrders?: number;
  /** Bill totals before refunds (totalSales is net of refunds). */
  grossSales?: number;
  totalRefunds?: number;
  refundedOrders?: number;
  paymentBreakdown: {
    cash: number;
    upi: number;
    upi_intent?: number;
    upi_qr?: number;
    upi_collect?: number;
    card: number;
    split: number;
  };
  sourceBreakdown: Record<string, { orders: number; revenue: number }>;
}

export interface ProductSalesRow {
  productName: string;
  totalQuantity: number;
  totalRevenue: number;
}

export interface ProductSalesReport {
  date: string;
  products: ProductSalesRow[];
}

export interface GSTRow {
  taxPercent: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  totalTax: number;
  totalValue: number;
  totalItems: number;
}

export interface GSTReport {
  from: string;
  to: string;
  rows: GSTRow[];
  totalTaxableValue: number;
  totalCGST: number;
  totalSGST: number;
  totalTax: number;
  totalValue: number;
}

export interface ExpensePnL {
  date: string;
  revenue: number;
  orders: number;
  expenses: number;
  profit: number;
  profitMargin: string;
  breakdown: Array<{ _id: string; total: number; count: number }>;
}

export interface TallyRow {
  date: string;
  voucherNo: string;
  party: string;
  paymentMode: string;
  subtotal: number;
  cgst: number;
  sgst: number;
  discount: number;
  grandTotal: number;
  narration: string;
}

export interface TallyReport {
  from: string;
  to: string;
  rows: TallyRow[];
  totalOrders: number;
  totalRevenue: number;
  totalTax: number;
}

export interface HourlyBucket {
  hour: number;
  orders: number;
  revenue: number;
}

// Phase 5 · Batch 7 (P4-CATALOG-08): field names as GET /api/reports/modifiers returns them
// (the screen read modifierOptionName / totalQuantity, which the API never sent).
export interface ModifierTopRow {
  optionId:     string;
  optionName:   string;
  groupName:    string;
  totalQty:     number;
  totalRevenue: number;
  orderCount:   number;
}

export interface ModifierGroupRow {
  groupId:      string;
  groupName:    string;
  totalRevenue: number;
  totalQty:     number;
  orderCount:   number;
}

export interface ModifierReport {
  from:                 string;
  to:                   string;
  topModifiers:         ModifierTopRow[];
  groupRevenue:         ModifierGroupRow[];
  totalModifierRevenue: number;
  totalModifierOrders:  number;
}

export type DatePreset =
  | 'today'
  | 'yesterday'
  | 'week'
  | 'last_week'
  | 'month'
  | 'last_month'
  | 'custom';

export interface FinanceDashboard {
  period: { from: string; to: string };
  revenue: number;
  orderCount: number;
  cogs: number;
  foodCostPct: number;
  grossProfit: number;
  grossMarginPct: number;
  totalExpenses: number;
  wasteTotal: number;
  netProfit: number;
  netMarginPct: number;
}

export interface MenuProfitabilityItem {
  productId: string;
  productName: string;
  qtySold: number;
  revenue: number;
  totalCOGS: number;
  grossProfit: number;
  avgSellingPrice: number;
  avgRecipeCostPerUnit: number;
  grossProfitPerUnit: number;
  marginPct: number;
  contributionMarginPerUnit: number;
}

export interface MenuProfitabilityReport {
  items: MenuProfitabilityItem[];
  total: number;
  summary: {
    totalRevenue: number;
    totalCOGS: number;
    totalGrossProfit: number;
    overallMarginPct: number;
  };
}

export interface CogsTrendPoint {
  period: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  grossMarginPct: number;
  orders: number;
}

export interface GiftVoucherReport {
  from: string;
  to: string;
  issued:   { count: number; amount: number };
  redeemed: { count: number; amount: number };
  restored: { count: number; amount: number };
  expired:  { count: number; amount: number };
  outstanding: { balance: number; activeVouchers: number };
}

export interface CouponReportRow {
  couponCode:    string;
  usageCount:    number;
  totalDiscount: number;
}

export interface CouponReport {
  from:          string;
  to:            string;
  rows:          CouponReportRow[];
  totalUsage:    number;
  totalDiscount: number;
  uniqueCoupons: number;
}

export interface VendorProcurementReport {
  from: string;
  to:   string;
  purchaseOrders: { count: number; totalValue:  number };
  grns:           { count: number; totalValue:  number };
  vendorPayments: { count: number; totalAmount: number };
  vendorReturns:  { count: number; totalValue:  number };
  outstanding:    { totalOutstanding: number; vendorCount: number };
}

// ── Cancelled orders report (/reports/cancellations) ─────────────────────────
export interface CancellationReport {
  from: string;
  to: string;
  count: number;
  value: number;
  avgValue: number;
  bySource: Array<{ source: string; count: number; value: number }>;
  byReason: Array<{ reason: string; count: number; value: number }>;
  byDay:    Array<{ date: string; count: number; value: number }>;
  orders: Array<{
    _id: string; orderNumber: string; orderSource: string; tableNumber: string | null; customerName: string;
    createdAt: string; cancelledAt: string | null; reason: string; cancelledBy: string; itemCount: number; value: number;
  }>;
  truncated: boolean;
}

// ── Delivery apps report (/reports/delivery-apps) ────────────────────────────
export interface DeliveryAppFigures {
  placed: number;
  salesCount: number;
  sales: number;
  commission: number;
  salesLessCommission: number;
  refunds: number;
  avgOrderValue: number;
  unpaidCount: number;
  unpaidValue: number;
  cancelledCount: number;
  cancelledValue: number;
}
export interface DeliveryAppReport {
  from: string;
  to: string;
  totals: DeliveryAppFigures;
  platforms: Array<DeliveryAppFigures & { platform: 'swiggy' | 'zomato' }>;
  byDay: Array<{ date: string; platform: 'swiggy' | 'zomato'; count: number; sales: number; commission: number }>;
  orders: Array<{
    _id: string; orderNumber: string; platformOrderId: string; platform: 'swiggy' | 'zomato'; status: string;
    createdAt: string; customerName: string; isSale: boolean; value: number; commission: number; refund: number; reason: string;
  }>;
  truncated: boolean;
}
