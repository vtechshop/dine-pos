// Setup lock (owner, 19 Dec 2026): "everything should be locked until they finish their setup".
// Steps 1–4 (details, tables, categories, items) unlock DinePOS; cashier and first order are optional.
import { describe, it, expect } from 'vitest';
import { setupSteps, type SetupCounts } from '../getStarted';
import { isSetupLocked, lockSteps, pathOpenWhileLocked } from '../setupLock';

const details = { hotelName: 'Bava Hotel', address: 'Main Rd', phone: '9123556683' };
const ready: SetupCounts = { tables: 5, categories: 2, items: 10, cashiers: 0, orders: 0 };

describe('setup lock', () => {
  it('a brand-new hotel is locked; the 4 required steps are the ones listed', () => {
    const steps = setupSteps({ hotelName: 'Bava Hotel' }, { tables: 0, categories: 0, items: 0, cashiers: 0, orders: 0 });
    expect(isSetupLocked(steps)).toBe(true);
    expect(lockSteps(steps).map(s => s.key)).toEqual(['details', 'tables', 'categories', 'items']);
  });

  it('unlocks when steps 1–4 are done, even with no cashier and no order yet', () => {
    expect(isSetupLocked(setupSteps(details, ready))).toBe(false);
  });

  it('each of the 4 steps on its own keeps it locked', () => {
    expect(isSetupLocked(setupSteps({ ...details, address: '' }, ready))).toBe(true);
    expect(isSetupLocked(setupSteps(details, { ...ready, tables: 0 }))).toBe(true);
    expect(isSetupLocked(setupSteps(details, { ...ready, categories: 0 }))).toBe(true);
    expect(isSetupLocked(setupSteps(details, { ...ready, items: 0 }))).toBe(true);
  });

  it('a hotel whose plan has Tables turned off is not held back by the tables step', () => {
    const steps = setupSteps(details, { ...ready, tables: 0 });
    expect(isSetupLocked(steps, { tables: false })).toBe(false);
    expect(lockSteps(steps, { tables: false }).map(s => s.key)).not.toContain('tables');
    expect(isSetupLocked(steps, { tables: true })).toBe(true);
  });

  it('a live hotel that already takes orders is still locked if a step is missing (owner: all hotels)', () => {
    expect(isSetupLocked(setupSteps({ ...details, address: '' }, { ...ready, orders: 120 }))).toBe(true);
  });

  it('only the setup pages stay open', () => {
    for (const p of ['/dashboard', '/tables', '/products', '/settings', '/help', '/subscription', '/modifiers', '/ai-menu-import']) {
      expect(pathOpenWhileLocked(p)).toBe(true);
    }
    for (const p of ['/orders', '/cashier', '/kitchen', '/customers', '/reports', '/inventory', '/inventory-intelligence', '/coupons', '/ai', '/ai/chat', '/productsx']) {
      expect(pathOpenWhileLocked(p)).toBe(false);
    }
  });
});
