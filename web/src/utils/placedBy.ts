// Owner (28 Dec 2026, Live Orders): "waiter ah customer ah therila — orderporathu waiter ah customer ah
// panathu nu kaatu". Who placed an order, from what the server saves on it.
export type PlacedByKind = 'waiter' | 'customer' | 'counter' | 'online';

export function placedByLabel(o: {
  placedBy?: unknown; placedByName?: unknown; orderSource?: unknown;
}): { kind: PlacedByKind; text: string } | null {
  const by   = String(o.placedBy ?? '');
  const name = String(o.placedByName ?? '').trim();
  const src  = String(o.orderSource ?? '').toLowerCase();
  if (by === 'waiter' || (!by && src === 'waiter')) return { kind: 'waiter', text: name ? `Waiter · ${name}` : 'Waiter' };
  if (src === 'qr')    return { kind: 'customer', text: 'Customer · QR' };
  if (src === 'kiosk') return { kind: 'customer', text: 'Customer · Kiosk' };
  if (src === 'swiggy' || src === 'zomato' || src === 'online') return { kind: 'online', text: 'Online order' };
  if (by === 'cashier') return { kind: 'counter', text: name ? `Cashier · ${name}` : 'Cashier' };
  if (by === 'admin')   return { kind: 'counter', text: 'Admin' };
  return null;   // older orders: not recorded
}
