import { describe, it, expect } from 'vitest';
import { isSale, saleValue } from '../salesDefinitions';

// Owner decisions: a sale is a PAID order (27 Nov 2026); its value includes the part paid by
// gift voucher or wallet, less any refund (28 Nov 2026). Mirrors the server's SALE_VALUE.
describe('salesDefinitions', () => {
  it('counts the gift voucher and wallet part of a bill', () => {
    expect(saleValue({ grandTotal: 152, giftVoucherAmount: 100 })).toBe(252);
    expect(saleValue({ grandTotal: 102.4, giftVoucherAmount: 100, walletAmount: 49.6, refundAmount: 50.25 })).toBe(201.75);
  });

  it('keeps the bill value for orders without voucher, wallet or refund fields', () => {
    expect(saleValue({ grandTotal: 294 })).toBe(294);
    expect(saleValue({ grandTotal: 294, giftVoucherAmount: null, walletAmount: null, refundAmount: null })).toBe(294);
  });

  it('paid orders only, never cancelled', () => {
    expect(isSale({ status: 'completed' })).toBe(true);
    expect(isSale({ status: 'preparing', paymentTime: '2026-11-28T08:00:00Z' })).toBe(true);
    expect(isSale({ status: 'served' })).toBe(false);
    expect(isSale({ status: 'cancelled', paymentTime: '2026-11-28T08:00:00Z' })).toBe(false);
  });
});
