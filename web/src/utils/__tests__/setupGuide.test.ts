// Guided setup (owner, 21 Dec 2026): "mention what is needed one by one, walk everyone through it,
// don't make them go here and there — take them to the next step".
import { describe, it, expect } from 'vitest';
import { missingDetails, nextStep, setupSteps, stepNeed, stepOnPage, type SetupCounts } from '../getStarted';
import { lockSteps } from '../setupLock';

const none: SetupCounts = { tables: 0, categories: 0, items: 0, cashiers: 0, orders: 0 };

describe('guided setup', () => {
  it('names exactly the hotel-detail boxes still empty', () => {
    expect(missingDetails({ hotelName: 'Bava hotal', phone: '9123556683', address: '' })).toEqual(['Address']);
    expect(missingDetails({ hotelName: ' ', phone: '', address: '  ' })).toEqual(['Hotel name', 'Phone', 'Address']);
    expect(missingDetails({ hotelName: 'A', phone: '1', address: 'x' })).toEqual([]);
    expect(missingDetails(null)).toEqual(['Hotel name', 'Phone', 'Address']);
  });

  it('says what each step still needs, in plain words', () => {
    const s = { hotelName: 'Bava hotal', phone: '9123556683', address: '' };
    const steps = lockSteps(setupSteps(s, none));
    expect(steps.map(x => stepNeed(x, s))).toEqual([
      'Fill in: Address',
      'Add at least 1 table',
      'Add at least 1 category, for example Starters',
      'Add at least 1 dish with its price',
    ]);
    const done = setupSteps({ hotelName: 'A', phone: '1', address: 'x' }, none)[0];
    expect(stepNeed(done, null)).toBe('Done');
  });

  it('finds the step for the page the admin is on (Menu holds categories, then items)', () => {
    const s = { hotelName: 'A', phone: '1', address: 'x' };
    const steps = lockSteps(setupSteps(s, { ...none, tables: 5 }));
    expect(stepOnPage(steps, '/settings')?.key).toBe('details');       // done: its Next button shows
    expect(stepOnPage(steps, '/tables')?.key).toBe('tables');
    expect(stepOnPage(steps, '/products')?.key).toBe('categories');    // first unfinished on Menu
    const withCats = lockSteps(setupSteps(s, { ...none, tables: 5, categories: 7 }));
    expect(stepOnPage(withCats, '/products')?.key).toBe('items');
    expect(stepOnPage(steps, '/help')).toBeNull();
  });

  it('the next step is the first unfinished one; none when all are done', () => {
    const s = { hotelName: 'A', phone: '1', address: '' };
    expect(nextStep(lockSteps(setupSteps(s, { ...none, tables: 5, categories: 7 })))?.key).toBe('details');
    const all = lockSteps(setupSteps({ ...s, address: 'x' }, { ...none, tables: 5, categories: 7, items: 1 }));
    expect(nextStep(all)).toBeNull();
  });
});

describe('setting up before approval (owner, 21 Dec 2026)', () => {
  it('only the setup pages open; AI menu import and the plan page wait for approval', async () => {
    const { pathOpenWhilePending } = await import('../setupLock');
    for (const p of ['/dashboard', '/settings', '/tables', '/products', '/modifiers', '/help']) {
      expect([p, pathOpenWhilePending(p)]).toEqual([p, true]);
    }
    for (const p of ['/ai-menu-import', '/subscription', '/orders', '/cashier', '/reports', '/kitchen']) {
      expect([p, pathOpenWhilePending(p)]).toEqual([p, false]);
    }
  });
});
