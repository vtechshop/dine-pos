// Owner (28 Dec 2026): Live Orders must say whether a waiter or the customer placed the order.
import { describe, it, expect } from 'vitest';
import { placedByLabel } from '../placedBy';

describe('placedByLabel', () => {
  it('names the waiter', () => {
    expect(placedByLabel({ placedBy: 'waiter', placedByName: 'Bava', orderSource: 'dine-in' }))
      .toEqual({ kind: 'waiter', text: 'Waiter · Bava' });
    expect(placedByLabel({ orderSource: 'waiter' })).toEqual({ kind: 'waiter', text: 'Waiter' });
  });

  it('marks customer orders from QR and kiosk', () => {
    expect(placedByLabel({ orderSource: 'qr' })).toEqual({ kind: 'customer', text: 'Customer · QR' });
    expect(placedByLabel({ orderSource: 'kiosk' })).toEqual({ kind: 'customer', text: 'Customer · Kiosk' });
  });

  it('marks counter and online orders', () => {
    expect(placedByLabel({ placedBy: 'cashier', placedByName: 'Ravi', orderSource: 'dine-in' }))
      .toEqual({ kind: 'counter', text: 'Cashier · Ravi' });
    expect(placedByLabel({ placedBy: 'admin', orderSource: 'dine-in' })).toEqual({ kind: 'counter', text: 'Admin' });
    expect(placedByLabel({ orderSource: 'swiggy' })?.kind).toBe('online');
  });

  it('shows nothing for older orders that never recorded it', () => {
    expect(placedByLabel({ orderSource: 'dine-in' })).toBeNull();
  });
});
