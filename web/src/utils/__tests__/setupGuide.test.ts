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

describe('legal details before approval (owner, 21 Dec 2026: "this is mandatory")', () => {
  it('only a hotel waiting for approval gets the legal step; it needs FSSAI, GST and PAN are optional', async () => {
    const { bankNeeded, missingLegal } = await import('../getStarted');
    const d = { hotelName: 'A', phone: '1', address: 'x' };
    const c = { ...none, tables: 5, categories: 1, items: 1 };
    expect(lockSteps(setupSteps(d, c)).map(s => s.key)).toEqual(['details', 'tables', 'categories', 'items']);
    const pending = lockSteps(setupSteps(d, c, { legal: true }));
    expect(pending.map(s => s.key)).toEqual(['details', 'legal', 'tables', 'categories', 'items']);
    expect(nextStep(pending)?.key).toBe('legal');
    expect(stepNeed(pending[1], { ...d, gstNumber: '33AABCU9603R1ZX' })).toBe('Fill in: FSSAI');
    expect(stepNeed(pending[1], { ...d, features: { payment: true } })).toBe('Fill in: FSSAI, Bank details');
    expect(missingLegal({ gstNumber: 'x', fssaiNumber: 'y', panNumber: 'z' })).toEqual([]);
    // Owner, 22 Dec 2026: "gst is not mandatory".
    expect(missingLegal({ fssaiNumber: 'y', panNumber: 'z' })).toEqual([]);
    expect(missingLegal({ gstNumber: 'x' })).toEqual(['FSSAI']);
    // Owner, 28 Dec 2026: "pan card for new hotel not mandatory".
    expect(missingLegal({ fssaiNumber: 'y' })).toEqual([]);
    // Owner, 22 Dec 2026: bank details only when the hotel takes online payments (Payment Processing / Kiosk).
    const bank = { bankName: 'HDFC', bankAccountHolder: 'P', bankAccountNumber: '123456789', bankIfscCode: 'HDFC0001234' };
    expect(bankNeeded({})).toBe(false);
    expect(bankNeeded({ features: { payment: false, kiosk: false } })).toBe(false);
    expect(missingLegal({ fssaiNumber: 'y', panNumber: 'z', features: { payment: true } })).toEqual(['Bank details']);
    expect(missingLegal({ fssaiNumber: 'y', panNumber: 'z', features: { kiosk: true }, ...bank, bankIfscCode: ' ' })).toEqual(['Bank details']);
    expect(missingLegal({ fssaiNumber: 'y', panNumber: 'z', features: { kiosk: true }, ...bank })).toEqual([]);
    expect(lockSteps(setupSteps({ ...d, fssaiNumber: 'y', panNumber: 'z' }, c, { legal: true })).find(s => s.key === 'legal')?.done).toBe(true);
    const filled = lockSteps(setupSteps({ ...d, gstNumber: 'x', fssaiNumber: 'y', panNumber: 'z' }, c, { legal: true }));
    expect(nextStep(filled)).toBeNull();
  });
});

describe('sticky notes on each step (owner, 21 Dec 2026: "teach them how to do everything")', () => {
  it('point at the empty box or the button to press, with a fallback tab', async () => {
    const { coachNotes } = await import('../getStarted');
    const steps = lockSteps(setupSteps({ hotelName: 'A', phone: '', address: '' }, none, { legal: true }));
    const by = (k: string) => steps.find(s => s.key === k)!;
    expect(coachNotes(by('details'), { hotelName: 'A' }).map(n => n.sel))
      .toEqual(['[data-coach="details-phone"]', '[data-coach="details-address"]']);
    expect(coachNotes(by('legal'), {}).map(n => n.sel)).toEqual([
      '[data-coach="legal-fssaiNumber"]', '[data-coach="tab-legal"]',
    ]);
    expect(coachNotes(by('tables'), {}).map(n => n.sel)).toEqual(['[data-coach="tables"]']);
    expect(coachNotes(by('categories'), {}).map(n => n.sel)).toEqual(['[data-coach="categories"]', '[data-coach="tab-categories"]']);
    expect(coachNotes(by('items'), {}).map(n => n.sel)).toEqual(['[data-coach="items"]', '[data-coach="tab-items"]']);
    for (const s of steps) for (const n of coachNotes(s, {})) expect(n.text.length).toBeLessThan(120); // a quick read
  });
});

describe('the step shown for the exact page and tab', () => {
  it('a step just done on its own tab shows Done (with Next); an earlier open step on the page wins', () => {
    const d = { hotelName: 'A', phone: '1', address: 'x' };
    const catsDone = lockSteps(setupSteps(d, { ...none, tables: 5, categories: 1 }));
    expect(stepOnPage(catsDone, '/products', '?tab=categories')?.key).toBe('categories'); // done → Next: items
    expect(stepOnPage(catsDone, '/products', '')?.key).toBe('items');
    const noCats = lockSteps(setupSteps(d, { ...none, tables: 5 }));
    expect(stepOnPage(noCats, '/products', '')?.key).toBe('categories');                  // Items tab, no category yet
    const legalOpen = lockSteps(setupSteps(d, { ...none, tables: 5 }, { legal: true }));
    expect(stepOnPage(legalOpen, '/settings', '')?.key).toBe('details');                  // done → Next: legal
    expect(stepOnPage(legalOpen, '/settings', '?tab=legal')?.key).toBe('legal');
    expect(stepOnPage(legalOpen, '/settings', '?tab=staff')?.key).toBe('legal');
  });
});
