// Step-by-step setup guide (owner, 21 Dec 2026: "mention what is needed, one by one, walk
// everyone through it, don't make them go here and there — take them to the next step").
// While the hotel's setup is unfinished, a bar on top of each setup page says which step this is,
// exactly what it still needs, and — once it is done — a "Next" button to the next step's page.
// When the last step is done it says "All set" once and offers the first order.
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, Check, Clock, PartyPopper, X } from 'lucide-react';
import { useSetupLock } from '../../context/SetupLockContext';
import { useSettings } from '../../context/SettingsContext';
import { useCashier } from '../../context/CashierContext';
import { nextStep, stepNeed, stepOnPage, stepPage } from '../../utils/getStarted';

export function SetupGuideBar() {
  const { locked, required } = useSetupLock();
  const { settings } = useSettings();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  if (!locked || required.length === 0) return null;

  const here = stepOnPage(required, pathname, search);
  const step = here ?? nextStep(required);
  if (!step) return null;
  const index = required.indexOf(step);
  // The step to go to after this one: the first unfinished step other than this one.
  const after = required.find(s => !s.done && s !== step) ?? null;
  // On the step's own page (and tab, for Menu: /products?tab=categories vs /products)?
  const query = step.to.includes('?') ? `?${step.to.split('?')[1]}` : null;
  const onItsPage = pathname === stepPage(step)
    && (query === null ? !new URLSearchParams(search).get('tab') : search === query);
  const isDetails = step.key === 'details';

  let button: { label: string; to: string } | null = null;
  if (step.done && after) button = { label: `Next: ${after.title}`, to: after.to };
  else if (!step.done && !onItsPage) button = { label: `Go to: ${step.title}`, to: step.to };

  return (
    <div
      data-print-hide
      data-testid="setup-guide"
      data-step={step.key}
      data-done={step.done ? 'true' : 'false'}
      className="shrink-0 border-b border-brand/20 bg-brand/5 px-5 py-3"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-1.5" aria-label={`Step ${index + 1} of ${required.length}`}>
          {required.map((s, i) => (
            <span
              key={s.key}
              aria-hidden
              className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold ${
                s.done ? 'bg-green-600 text-white' : s === step ? 'bg-brand text-white' : 'border border-border bg-canvas text-ink/40'
              }`}
            >
              {s.done ? <Check size={12} strokeWidth={3} /> : i + 1}
            </span>
          ))}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-ink/50">
            Setup · Step {index + 1} of {required.length}
          </p>
          <p className="text-sm font-semibold text-ink">
            {step.title}
            {step.done
              ? <span className="ml-2 inline-flex items-center gap-1 text-green-700"><Check size={13} strokeWidth={3} /> Done</span>
              : <span className="ml-2 font-medium text-brand" data-testid="setup-guide-need">— {stepNeed(step, settings)}</span>}
          </p>
          {!step.done && isDetails && onItsPage && (
            <p className="text-xs text-ink/60">Then press <b>Save and continue</b> at the bottom of this page.</p>
          )}
          {!step.done && !isDetails && onItsPage && (
            <p className="text-xs text-ink/60">The Next button appears here as soon as it is added.</p>
          )}
        </div>
        {button && (
          <button
            type="button"
            data-testid="setup-guide-next"
            onClick={() => navigate(button.to)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand/90"
          >
            {button.label} <ArrowRight size={14} />
          </button>
        )}
      </div>
    </div>
  );
}

/** Shown once, right after the last setup step is done. */
export function SetupDoneBar() {
  const { justUnlocked, clearJustUnlocked } = useSetupLock();
  const { setActiveTab } = useCashier();
  const navigate = useNavigate();
  if (!justUnlocked) return null;
  return (
    <div data-print-hide data-testid="setup-done" className="shrink-0 border-b border-green-600/20 bg-green-50 px-5 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <PartyPopper size={20} className="text-green-700" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">All set! DinePOS is unlocked.</p>
          <p className="text-xs text-ink/60">Every page is open now. Try a first bill to check the printer.</p>
        </div>
        <button
          type="button"
          onClick={() => { clearJustUnlocked(); setActiveTab('new-order'); navigate('/cashier'); }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand/90"
        >
          Take your first order <ArrowRight size={14} />
        </button>
        <button
          type="button"
          onClick={clearJustUnlocked}
          aria-label="Close"
          className="rounded-md p-1 text-ink/40 hover:bg-ink/5 hover:text-ink/70"
        >
          <X size={16} />
        </button>
      </div>
    </div>
  );
}

/** Owner signed in before approval: say what is going on, on every page, until approved. */
export function PendingApprovalBar() {
  const { required } = useSetupLock();
  const allDone = required.length > 0 && required.every(s => s.done);
  return (
    <div data-print-hide data-testid="pending-approval" className="shrink-0 border-b border-amber-300/60 bg-amber-50 px-5 py-2.5">
      <div className="flex items-center gap-3">
        <Clock size={18} className="shrink-0 text-amber-700" aria-hidden />
        <p className="text-sm text-ink">
          <b>Waiting for approval.</b>{' '}
          {allDone
            ? 'Your setup is done — DinePOS opens as soon as your registration is approved. We will message you on WhatsApp.'
            : 'You can set up your hotel meanwhile: details, tables and menu. Orders and bills open once you are approved.'}
        </p>
      </div>
    </div>
  );
}
