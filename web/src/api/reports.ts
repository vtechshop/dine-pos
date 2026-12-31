import { apiFetch } from './client';
import type {
  SalesReport,
  ProductSalesReport,
  GSTReport,
  ExpensePnL,
  TallyReport,
  ModifierReport,
  GiftVoucherReport,
  CouponReport,
  VendorProcurementReport,
  CancellationReport,
  DeliveryAppReport,
} from '../types/reports';

function qs(params: Record<string, string>): string {
  return new URLSearchParams(params).toString();
}

export async function fetchSalesReport(from: string, to: string): Promise<SalesReport> {
  if (from === to) {
    return apiFetch(`/orders/reports/daily?date=${from}`);
  }
  return apiFetch(`/orders/reports/range?${qs({ from, to })}`);
}

export async function fetchProductSalesReport(date: string): Promise<ProductSalesReport> {
  return apiFetch(`/orders/reports/products?date=${date}`);
}

export async function fetchGSTReport(from: string, to: string): Promise<GSTReport> {
  return apiFetch(`/reports/gst?${qs({ from, to })}`);
}

export async function fetchTallyReport(from: string, to: string): Promise<TallyReport> {
  return apiFetch(`/reports/tally?${qs({ from, to })}`);
}

export interface GSTR1File { gstin: string; fp: string; b2cs: unknown[]; hsn: { hsn_b2c: unknown[] } }

export async function fetchGSTR1(from: string, to: string): Promise<{ file: GSTR1File; notes: string[] }> {
  const res = await apiFetch<{ file: GSTR1File; notes: string[] } | GSTR1File>(`/reports/gstr1-json?${qs({ from, to, notes: '1' })}`);
  return 'file' in res ? res : { file: res, notes: [] };   // a server without notes sends the file itself
}

export async function fetchExpensePnL(date: string): Promise<ExpensePnL> {
  return apiFetch(`/expenses/pnl?date=${date}`);
}

export async function fetchOrdersForHourly(
  date: string,
): Promise<{ orders: Array<{ grandTotal: number; createdAt: string }> }> {
  return apiFetch(`/orders?date=${date}&limit=200`);
}

export async function fetchModifierReport(from: string, to: string): Promise<ModifierReport> {
  return apiFetch(`/reports/modifiers?${qs({ from, to })}`);
}

export async function fetchGiftVoucherReport(from: string, to: string): Promise<GiftVoucherReport> {
  return apiFetch(`/reports/gift-vouchers?${qs({ from, to })}`);
}

export async function fetchCouponReport(from: string, to: string): Promise<CouponReport> {
  return apiFetch(`/reports/coupons?${qs({ from, to })}`);
}

export async function fetchVendorProcurementReport(from: string, to: string): Promise<VendorProcurementReport> {
  return apiFetch(`/reports/vendor-procurement?${qs({ from, to })}`);
}

export async function fetchCancellationReport(from: string, to: string): Promise<CancellationReport> {
  return apiFetch(`/reports/cancellations?${qs({ from, to })}`);
}

export async function fetchDeliveryAppReport(from: string, to: string): Promise<DeliveryAppReport> {
  return apiFetch(`/reports/delivery-apps?${qs({ from, to })}`);
}
