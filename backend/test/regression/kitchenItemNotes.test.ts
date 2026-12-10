/**
 * Kitchen display: the cashier's note on a dish ("extra crispy") must reach the kitchen.
 * GET /orders/kitchen picks the fields it returns, and item notes were not among them,
 * so the kitchen card could never show them.
 */
import fs from 'fs';
import path from 'path';

const src = fs.readFileSync(path.join(__dirname, '../../src/routes/orderRoutes.ts'), 'utf8');

function kitchenRoute(): string {
  const start = src.indexOf("router.get('/kitchen'");
  expect(start).toBeGreaterThan(-1);
  const end = src.indexOf('router.', start + 20);
  return src.slice(start, end > start ? end : undefined);
}

describe('GET /orders/kitchen — fields sent to the kitchen display', () => {
  it('includes each item\'s notes', () => {
    expect(kitchenRoute()).toMatch(/'items\.notes':\s*1/);
  });

  it('still sends the order note, item names, quantities and add-ons', () => {
    const r = kitchenRoute();
    for (const f of ["notes: 1", "'items.productName': 1", "'items.quantity': 1", "'items.selectedModifiers': 1"]) {
      expect(r).toContain(f);
    }
  });

  it('does not send prices or payment details to the kitchen', () => {
    const r = kitchenRoute();
    for (const f of ['items.price', 'grandTotal', 'paymentMethod', 'customerPhone']) {
      expect(r).not.toContain(f);
    }
  });
});
