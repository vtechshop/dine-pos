// Get started steps tick themselves from the hotel's own data.
import { describe, it, expect, vi } from 'vitest';
vi.mock('../../../api/client', () => ({ apiFetch: vi.fn() }));
import { setupSteps, showGetStarted } from '../GetStartedCard';

const zero = { tables: 0, categories: 0, items: 0, cashiers: 0, orders: 0 };

describe('Get started steps', () => {
  it('a brand-new hotel has six steps, none done, in order', () => {
    const s = setupSteps({ hotelName: 'Malu Hotel' }, zero);
    expect(s.map(x => x.key)).toEqual(['details', 'tables', 'categories', 'items', 'cashier', 'order']);
    expect(s.every(x => !x.done)).toBe(true);
  });

  it('hotel details need name, address and phone (GSTIN optional)', () => {
    expect(setupSteps({ hotelName: 'Malu', address: 'Main Rd', phone: '' }, zero)[0].done).toBe(false);
    expect(setupSteps({ hotelName: 'Malu', address: 'Main Rd', phone: '9876500000' }, zero)[0].done).toBe(true);
  });

  it('each other step is done once the hotel has at least one', () => {
    const s = setupSteps(null, { tables: 3, categories: 2, items: 10, cashiers: 1, orders: 1 });
    expect(s.slice(1).every(x => x.done)).toBe(true);
  });

  it('links go to the page that does the step', () => {
    const to = Object.fromEntries(setupSteps(null, zero).map(x => [x.key, x.to]));
    expect(to).toEqual({
      details: '/settings', tables: '/tables', categories: '/products?tab=categories',
      items: '/products', cashier: '/settings?tab=staff', order: '/cashier',
    });
  });
});

describe('Get started shows only for a hotel still setting up', () => {
  const setUp = { tables: 3, categories: 2, items: 10, cashiers: 1 };
  it('new hotel with no orders and steps left: shown', () => {
    const c = { ...setUp, orders: 0 };
    expect(showGetStarted(setupSteps({ hotelName: 'Malu' }, c), c)).toBe(true);
  });
  it('a running hotel (has orders) never sees it, even with hotel details missing', () => {
    const c = { ...setUp, orders: 1 };
    expect(showGetStarted(setupSteps({ hotelName: 'Malu' }, c), c)).toBe(false);
  });
  it('all steps done: hidden', () => {
    const c = { ...setUp, orders: 0 };
    const steps = setupSteps({ hotelName: 'Malu', address: 'Main Rd', phone: '9876500000' }, c).map(s => ({ ...s, done: true }));
    expect(showGetStarted(steps, c)).toBe(false);
  });
});
