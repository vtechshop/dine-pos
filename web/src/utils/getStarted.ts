// The "Get started" steps and whether each is done. Pure — tested in
// components/dashboard/__tests__/getStarted.test.ts and utils/__tests__/setupLock.test.ts.

export interface SetupCounts {
  tables: number;
  categories: number;
  items: number;
  cashiers: number;
  orders: number;
}

export interface SetupStep {
  key: string;
  title: string;
  detail: string;
  done: boolean;
  to: string;
  action: string;
}

/** The steps, in order, with whether each is done. Pure — tested in utils/__tests__/getStarted.test.ts. */
export function setupSteps(
  s: (DetailsLike & LegalLike) | null | undefined,
  c: SetupCounts,
  opts: { legal?: boolean } = {},
): SetupStep[] {
  return [
    {
      key: 'details', title: 'Add your hotel details',
      detail: 'Name, address and phone for your bills (GSTIN and FSSAI too, if you have them).',
      done: !!(s?.hotelName?.trim() && s?.address?.trim() && s?.phone?.trim()),
      to: '/settings', action: 'Open settings',
    },
    // Owner, 21 Dec 2026: FSSAI and PAN (and the bank details) are a must before Super Admin
    // approves; GST is optional (owner, 22 Dec 2026: "gst is not mandatory"), and bank details
    // are needed only for online payments (see bankNeeded). Only a hotel
    // still waiting for approval gets this step; approved hotels are never locked by it.
    ...(opts.legal ? [{
      key: 'legal', title: 'Add your legal details',
      detail: 'FSSAI and PAN numbers (GST if registered, bank details if you take online payments). Needed before your registration is approved.',
      done: missingLegal(s).length === 0,
      to: '/settings?tab=legal', action: 'Open legal details',
    }] : []),
    {
      key: 'tables', title: 'Add your tables',
      detail: 'Name and number the tables guests sit at, so dine-in orders go to the right table.',
      done: c.tables > 0, to: '/tables', action: 'Add tables',
    },
    {
      key: 'categories', title: 'Build your menu',
      detail: 'Start with categories like Starters, Biryani or Drinks.',
      done: c.categories > 0, to: '/products?tab=categories', action: 'Add categories',
    },
    {
      key: 'items', title: 'Add items to your menu',
      detail: 'Add each dish with its price, tax and a photo.',
      done: c.items > 0, to: '/products', action: 'Add items',
    },
    {
      key: 'cashier', title: 'Add a cashier',
      detail: 'Give your counter staff their own login PIN.',
      done: c.cashiers > 0, to: '/settings?tab=staff', action: 'Add cashier',
    },
    {
      key: 'order', title: 'Take your first order',
      detail: 'Try a bill end to end: pick dishes, take payment and print.',
      done: c.orders > 0, to: '/cashier', action: 'New order',
    },
  ];
}

/** Show the card only while the hotel is still setting up: no order yet, and a step left to do. */
export function showGetStarted(steps: SetupStep[], c: SetupCounts): boolean {
  if (c.orders > 0) return false;            // already taking orders = up and running
  return steps.some(s => !s.done);
}

// ── Guided setup (owner, 21 Dec 2026: "mention what is needed, one by one, walk everyone
// through it, don't make them go here and there — take them to the next step") ──────────

type DetailsLike = { hotelName?: string; address?: string; phone?: string } | null | undefined;
type LegalLike = {
  gstNumber?: string; fssaiNumber?: string; panNumber?: string;
  bankName?: string; bankAccountHolder?: string; bankAccountNumber?: string; bankIfscCode?: string;
  features?: { payment?: boolean; kiosk?: boolean } | null;
} | null | undefined;

export const BANK_FIELDS = ['bankName', 'bankAccountHolder', 'bankAccountNumber', 'bankIfscCode'] as const;

/**
 * Bank details are needed only when the hotel takes money online: Payment Processing (Razorpay
 * and the other gateways) or Kiosk Mode is switched on (owner, 22 Dec 2026: "bank details are not
 * mandatory, mandatory when they have razorpay and kiosk"). Both are off unless Super Admin turns them on.
 */
export function bankNeeded(s: LegalLike): boolean {
  return !!(s?.features?.payment || s?.features?.kiosk);
}

/** The required legal details still empty: FSSAI and PAN, plus bank details when bankNeeded. GST is optional. */
export function missingLegal(s: LegalLike): string[] {
  const out: string[] = [];
  if (!s?.fssaiNumber?.trim()) out.push('FSSAI');
  if (!s?.panNumber?.trim()) out.push('PAN');
  if (bankNeeded(s) && BANK_FIELDS.some(k => !s?.[k]?.trim())) out.push('Bank details');
  return out;
}

/** The hotel-detail boxes still empty, in the order they sit on the Settings page. */
export function missingDetails(s: DetailsLike): string[] {
  const out: string[] = [];
  if (!s?.hotelName?.trim()) out.push('Hotel name');
  if (!s?.phone?.trim()) out.push('Phone');
  if (!s?.address?.trim()) out.push('Address');
  return out;
}

/** One plain line saying exactly what this step still needs. */
export function stepNeed(step: SetupStep, s: DetailsLike & LegalLike): string {
  if (step.done) return 'Done';
  switch (step.key) {
    case 'details': {
      const miss = missingDetails(s);
      return miss.length ? `Fill in: ${miss.join(', ')}` : 'Press Save and continue';
    }
    case 'legal': {
      const miss = missingLegal(s as LegalLike);
      return miss.length ? `Fill in: ${miss.join(', ')}` : 'Press Save';
    }
    case 'tables':     return 'Add at least 1 table';
    case 'categories': return 'Add at least 1 category, for example Starters';
    case 'items':      return 'Add at least 1 dish with its price';
    default:           return step.detail;
  }
}

/** The page a step lives on (its link without the ?query). */
export function stepPage(step: SetupStep): string {
  return step.to.split('?')[0];
}

/**
 * The step the admin is working on, given the page they are on: the first unfinished step that
 * lives on this page, else the last finished step on it (so its "Next" button shows), else null.
 */
export function stepOnPage(steps: SetupStep[], pathname: string, search = ''): SetupStep | null {
  // The step whose own link is this exact page and tab comes first, done or not, so a step just
  // finished shows "Done" with its Next button (e.g. Categories → "Next: Add items").
  const query = new URLSearchParams(search).get('tab');
  const exact = steps.find(s => {
    const [path, q = ''] = s.to.split('?');
    return path === pathname && (new URLSearchParams(q).get('tab') ?? null) === (query ?? null);
  });
  const here = steps.filter(s => pathname === stepPage(s) || pathname.startsWith(`${stepPage(s)}/`));
  const firstOpen = here.find(s => !s.done);
  // …unless an earlier step on this page is still open (Items tab before any category exists).
  if (exact && (exact.done || exact === firstOpen)) return exact;
  return firstOpen ?? here[here.length - 1] ?? null;
}

/** The first unfinished step, or null when all are done. */
export function nextStep(steps: SetupStep[]): SetupStep | null {
  return steps.find(s => !s.done) ?? null;
}

/**
 * The sticky notes for a step (owner, 21 Dec 2026: "teach them how to do everything"), first
 * choice first: what to press and where. Each points at an element marked data-coach="…".
 * The first one whose target is showing is used (e.g. the Categories tab when the Items tab is open).
 */
export function coachNotes(step: SetupStep, s: DetailsLike & LegalLike): { sel: string; text: string }[] {
  if (step.done) return [];
  switch (step.key) {
    case 'details': {
      const keys: Record<string, string> = { 'Hotel name': 'hotelName', Phone: 'phone', Address: 'address' };
      return missingDetails(s).map(label => ({
        sel: `[data-coach="details-${keys[label]}"]`,
        text: `Type your ${label.toLowerCase()} here. It prints on every bill. Then press "Save and continue" at the bottom.`,
      }));
    }
    case 'legal': {
      const keys: Record<string, [string, string]> = {
        FSSAI: ['fssaiNumber', 'FSSAI licence number (14 digits)'],
        PAN: ['panNumber', 'PAN number (10 letters and numbers)'],
        'Bank details': ['bankName', 'bank details (needed for online payments: Razorpay, Kiosk)'],
      };
      return [
        ...missingLegal(s).map(k => ({
          sel: `[data-coach="legal-${keys[k][0]}"]`,
          text: `Type your ${keys[k][1]} here, then press Save at the bottom.`,
        })),
        { sel: '[data-coach="tab-legal"]', text: 'Open Legal to fill in your FSSAI and PAN numbers (GST only if registered).' },
      ];
    }
    case 'tables':
      return [{ sel: '[data-coach="tables"]', text: 'Tap here to add a table. Give it a number and the seats, then save.' }];
    case 'categories':
      return [
        { sel: '[data-coach="categories"]', text: 'Tap here to add your first category, like Starters, Biryani or Drinks.' },
        { sel: '[data-coach="tab-categories"]', text: 'Open Categories first to add your menu groups.' },
      ];
    case 'items':
      return [
        { sel: '[data-coach="items"]', text: 'Tap here to add a dish: its name, price and category. Add a photo if you like.' },
        { sel: '[data-coach="tab-items"]', text: 'Open Items to add your first dish.' },
      ];
    default:
      return [];
  }
}
