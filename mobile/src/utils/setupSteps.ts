// Step-by-step setup for a newly registered hotel. Same steps and rules as the web app
// (web/src/utils/getStarted.ts and setupLock.ts); each step ticks itself from the hotel's own data.
import type { Settings } from '../types';

export interface SetupCounts { tables: number; categories: number; items: number }

export type SetupStepKey = 'details' | 'legal' | 'tables' | 'categories' | 'items';

export interface SetupStep {
  key: SetupStepKey;
  title: string;
  detail: string;
  /** What is still needed, in one line. */
  need: string;
  action: string;
  done: boolean;
  /** The screen this step is done on. */
  route: string;
  /** The Settings section to open, for the steps done in Settings. */
  section?: 'hotel' | 'legal' | 'bank';
}

const empty = (v?: string) => !v?.trim();

function missingDetails(s: Settings): string[] {
  const out: string[] = [];
  if (empty(s.hotelName)) out.push('Hotel name');
  if (empty(s.phone)) out.push('Phone');
  if (empty(s.address)) out.push('Address');
  return out;
}

/** What Super Admin needs before approving. Bank details only when the hotel takes online payments. */
function missingLegal(s: Settings): string[] {
  const f = s.features as { payment?: boolean; kiosk?: boolean } | undefined;
  const out: string[] = [];
  if (empty(s.fssaiNumber)) out.push('FSSAI');
  if (empty(s.panNumber)) out.push('PAN');
  if ((f?.payment || f?.kiosk)
    && [s.bankName, s.bankAccountHolder, s.bankAccountNumber, s.bankIfscCode].some(empty)) out.push('Bank details');
  return out;
}

/** The steps in order. Legal details only while waiting for approval; tables only when the plan has them. */
export function setupSteps(s: Settings, c: SetupCounts, pending: boolean): SetupStep[] {
  const details = missingDetails(s);
  const legal = missingLegal(s);
  const steps: SetupStep[] = [{
    key: 'details', title: 'Add your hotel details', detail: 'Name, address and phone for your bills.',
    need: `Fill in: ${details.join(', ')}`, action: 'Add details',
    done: details.length === 0, route: 'Settings', section: 'hotel',
  }];
  if (pending) steps.push({
    key: 'legal', title: 'Add your legal details',
    detail: 'FSSAI and PAN numbers (GST only if registered). Needed before we can approve you.',
    need: `Fill in: ${legal.join(', ')}`, action: 'Add legal details',
    done: legal.length === 0, route: 'Settings', section: legal[0] === 'Bank details' ? 'bank' : 'legal',
  });
  if (s.features?.tables !== false) steps.push({
    key: 'tables', title: 'Add your tables', detail: 'So dine-in orders go to the right table.',
    need: 'Add at least 1 table', action: 'Add tables', done: c.tables > 0, route: 'TableLayout',
  });
  steps.push({
    key: 'categories', title: 'Add menu categories', detail: 'Like Starters, Biryani or Drinks.',
    need: 'Add at least 1 category', action: 'Add categories', done: c.categories > 0, route: 'Categories',
  }, {
    key: 'items', title: 'Add items to your menu', detail: 'Each dish with its price and a photo.',
    need: 'Add at least 1 dish with its price', action: 'Add items', done: c.items > 0, route: 'Products',
  });
  return steps;
}

/** The step to show on a screen: its own step, or the next one to do. Null when all are done. */
export function stepForRoute(steps: SetupStep[], route: string): SetupStep | null {
  const next = steps.find(s => !s.done) ?? null;
  if (!next) return null;
  // A dish needs a category first.
  if (route === 'Products' && next.key === 'categories') return next;
  const here = steps.filter(s => s.route === route);
  return here.find(s => !s.done) ?? here[here.length - 1] ?? next;
}

const OPEN_ROUTES = new Set([
  'MainTabs', 'Home', 'Settings', 'TableLayout', 'Categories', 'Products', 'AddProduct', 'ModifierGroups',
  'Support', 'HotelStatus', 'SubscriptionExpired', 'RazorpayOAuth',
]);

/** Screens that work while locked. The paid menu import also waits for approval (the server blocks it). */
export function routeOpenWhileLocked(route: string, pending: boolean): boolean {
  return OPEN_ROUTES.has(route) || (!pending && (route === 'AIMenuImport' || route === 'BulkImageAssign'));
}
