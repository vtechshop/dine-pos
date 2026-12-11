// "Get started" checklist for a NEW hotel, on the admin Dashboard. Every step ticks itself from the
// hotel's own data (nothing is stored for it). Only for hotels still setting up: once the hotel has
// taken any order it is up and running and the card never shows again (owner, 10 Dec 2026). It also
// hides once every step is done, or when the admin dismisses it on this device.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, X, ArrowRight } from 'lucide-react';
import { useSettings } from '../../context/SettingsContext';
import { useAuth } from '../../context/AuthContext';
import { useCashier } from '../../context/CashierContext';
import { fetchTables } from '../../api/tables';
import { fetchCategories, fetchProducts } from '../../api/products';
import { fetchCashiers } from '../../api/staff';
import { fetchOrders } from '../../api/orders';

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

const dismissKey = (hotelId: string | null) => `pos_getstarted_dismissed_${hotelId ?? 'x'}`;

export function GetStartedCard() {
  const { settings } = useSettings();
  const { hotelId } = useAuth();
  const { setActiveTab } = useCashier();
  const [counts, setCounts] = useState<SetupCounts | null>(null);
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem(dismissKey(hotelId)) === '1'; } catch { return false; }
  });

  useEffect(() => {
    if (dismissed) return;
    let live = true;
    const n = <T,>(p: Promise<T[]>) => p.then(a => a.length).catch(() => 0);
    void Promise.all([
      n(fetchTables()),
      n(fetchCategories()),
      n(fetchProducts()),
      n(fetchCashiers()),
      fetchOrders({ limit: 1 }).then(r => r.total).catch(() => 0),
    ]).then(([tables, categories, items, cashiers, orders]) => {
      if (live) setCounts({ tables, categories, items, cashiers, orders });
    });
    return () => { live = false; };
  }, [dismissed]);

  if (dismissed || !counts) return null;
  const steps = setupSteps(settings, counts);
  if (!showGetStarted(steps, counts)) return null;
  const doneCount = steps.filter(s => s.done).length;
  const next = steps.find(s => !s.done)!;
  const who = settings?.ownerName?.trim() || settings?.hotelName?.trim() || 'there';

  return (
    <section aria-label="Get started" className="mx-4 mt-4 rounded-xl border border-border bg-canvas p-5 sm:mx-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-ink">Hello {who}!</h2>
          <p className="mt-1 text-sm font-medium text-ink/70">Complete these steps to get started</p>
        </div>
        <div className="flex items-center gap-3">
          <span className="whitespace-nowrap text-xs font-medium text-ink/55">{doneCount} of {steps.length} done</span>
          <button
            type="button"
            onClick={() => { setDismissed(true); try { localStorage.setItem(dismissKey(hotelId), '1'); } catch { /* private mode */ } }}
            aria-label="Hide the get started steps"
            title="Hide"
            className="rounded-md p-1 text-ink/35 hover:bg-mist hover:text-ink/70"
          >
            <X size={16} />
          </button>
        </div>
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-mist" aria-hidden>
        <div className="h-full rounded-full bg-green-600 transition-all" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
      </div>

      <ol className="mt-4 grid gap-x-8 gap-y-1 md:grid-cols-2">
        {steps.map((s, i) => (
          <li key={s.key} className="relative flex gap-3 py-2">
            <span
              aria-hidden
              className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${
                s.done ? 'border-green-600 bg-green-600 text-white' : s === next ? 'border-ink text-ink' : 'border-border text-ink/40'
              }`}
            >
              {s.done ? <Check size={14} strokeWidth={3} /> : i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className={`text-sm font-semibold ${s.done ? 'text-ink/45 line-through decoration-ink/20' : 'text-ink'}`}>
                {s.title}
                <span className="sr-only">{s.done ? ' (done)' : ' (to do)'}</span>
              </p>
              <p className="text-xs leading-snug text-ink/55">{s.detail}</p>
              {!s.done && (
                <Link
                  to={s.to}
                  onClick={s.key === 'order' ? () => setActiveTab('new-order') : undefined}
                  className={`mt-1.5 inline-flex items-center gap-1 text-xs font-semibold ${
                    s === next ? 'rounded-lg bg-brand px-3 py-1.5 text-white hover:bg-brand/90' : 'text-brand hover:underline'
                  }`}
                >
                  {s.action} <ArrowRight size={12} />
                </Link>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
