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
  s: { hotelName?: string; address?: string; phone?: string } | null | undefined,
  c: SetupCounts,
): SetupStep[] {
  return [
    {
      key: 'details', title: 'Add your hotel details',
      detail: 'Name, address and phone for your bills (GSTIN and FSSAI too, if you have them).',
      done: !!(s?.hotelName?.trim() && s?.address?.trim() && s?.phone?.trim()),
      to: '/settings', action: 'Open settings',
    },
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

/** The hotel-detail boxes still empty, in the order they sit on the Settings page. */
export function missingDetails(s: DetailsLike): string[] {
  const out: string[] = [];
  if (!s?.hotelName?.trim()) out.push('Hotel name');
  if (!s?.phone?.trim()) out.push('Phone');
  if (!s?.address?.trim()) out.push('Address');
  return out;
}

/** One plain line saying exactly what this step still needs. */
export function stepNeed(step: SetupStep, s: DetailsLike): string {
  if (step.done) return 'Done';
  switch (step.key) {
    case 'details': {
      const miss = missingDetails(s);
      return miss.length ? `Fill in: ${miss.join(', ')}` : 'Press Save and continue';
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
export function stepOnPage(steps: SetupStep[], pathname: string): SetupStep | null {
  const here = steps.filter(s => pathname === stepPage(s) || pathname.startsWith(`${stepPage(s)}/`));
  return here.find(s => !s.done) ?? here[here.length - 1] ?? null;
}

/** The first unfinished step, or null when all are done. */
export function nextStep(steps: SetupStep[]): SetupStep | null {
  return steps.find(s => !s.done) ?? null;
}
