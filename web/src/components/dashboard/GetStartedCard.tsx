// "Get started" checklist for a NEW hotel, on the admin Dashboard. Every step ticks itself from the
// hotel's own data (nothing is stored for it). Only for hotels still setting up: once the hotel has
// taken any order it is up and running and the card never shows again (owner, 10 Dec 2026). It also
// hides once every step is done, or when the admin dismisses it on this device.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, X, ArrowRight } from 'lucide-react';
import { useSettings } from '../../context/SettingsContext';
import { useAuth } from '../../context/AuthContext';
import { useCashier } from '../../context/CashierContext';
import { useSetupLock } from '../../context/SetupLockContext';

import { setupSteps, showGetStarted, missingDetails } from '../../utils/getStarted';
export { setupSteps, showGetStarted } from '../../utils/getStarted';
export type { SetupCounts, SetupStep } from '../../utils/getStarted';

const dismissKey = (hotelId: string | null) => `pos_getstarted_dismissed_${hotelId ?? 'x'}`;

export function GetStartedCard() {
  const { settings } = useSettings();
  const { hotelId } = useAuth();
  const { setActiveTab } = useCashier();
  // Counts come from the setup lock (loaded once for the whole app, see SetupLockContext).
  const { counts, locked, required, approvalPending } = useSetupLock();
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem(dismissKey(hotelId)) === '1'; } catch { return false; }
  });


  if (!counts) return null;
  // Locked: only the steps that unlock DinePOS, always shown, no Hide button.
  const steps = locked ? required : setupSteps(settings, counts);
  if (!locked && (dismissed || !showGetStarted(steps, counts))) return null;
  const doneCount = steps.filter(s => s.done).length;
  const next = steps.find(s => !s.done)!;
  const who = settings?.ownerName?.trim() || settings?.hotelName?.trim() || 'there';

  return (
    <section aria-label="Get started" className="mx-4 mt-4 rounded-xl border border-border bg-canvas p-5 sm:mx-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-ink">Hello {who}!</h2>
          <p className="mt-1 text-sm font-medium text-ink/70">
            {approvalPending && required.every(s => s.done)
              ? 'Setup done — DinePOS opens as soon as your registration is approved'
              : locked ? 'Finish these steps to unlock DinePOS' : 'Complete these steps to get started'}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="whitespace-nowrap text-xs font-medium text-ink/55">{doneCount} of {steps.length} done</span>
          {!locked && <button
            type="button"
            onClick={() => { setDismissed(true); try { localStorage.setItem(dismissKey(hotelId), '1'); } catch { /* private mode */ } }}
            aria-label="Hide the get started steps"
            title="Hide"
            className="rounded-md p-1 text-ink/35 hover:bg-mist hover:text-ink/70"
          >
            <X size={16} />
          </button>}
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
              {!s.done && s.key === 'details' && missingDetails(settings).length > 0 && (
                <p className="mt-0.5 text-xs font-semibold text-brand" data-testid="setup-missing">
                  Missing: {missingDetails(settings).join(', ')}
                </p>
              )}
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
      {locked && (
        <p className="mt-2 text-xs text-ink/50" data-testid="setup-optional">
          After that, you can also add a cashier and take your first order.
        </p>
      )}
    </section>
  );
}
