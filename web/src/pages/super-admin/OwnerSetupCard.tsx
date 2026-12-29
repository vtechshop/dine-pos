// Super Admin sees what the owner has set up (owner, 22 Dec 2026: "approve aagurathuku munadiyu
// aanathuku apramu show panu" — show it before approval and after). Uses the same step rules as
// the owner's own setup guide, so both screens always agree.
import { useCallback, useEffect, useState } from 'react';
import { Check, Circle, ClipboardCheck, RefreshCw } from 'lucide-react';
import { getHotelSetup, type HotelSetup } from '../../api/superAdmin';
import { missingDetails, missingLegal, setupSteps, stepNeed } from '../../utils/getStarted';
import { lockSteps } from '../../utils/setupLock';

export function OwnerSetupCard({ hotelId, pending, ownerChoseLogin }: {
  hotelId: string;
  /** Registration still waiting for approval. */
  pending: boolean;
  /** The owner chose their own login, so they can set up (and must add legal details) before approval. */
  ownerChoseLogin: boolean;
}) {
  const [data, setData] = useState<HotelSetup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await getHotelSetup(hotelId)); setError(null); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not load the setup'); }
    finally { setLoading(false); }
  }, [hotelId]);
  useEffect(() => { void load(); }, [load]);

  const flat = data ? {
    ...data.details,
    ...data.legal,
    bankAccountNumber: data.legal.bankAccountLast4,
    features: data.features,
  } : null;
  const steps = data && flat
    ? lockSteps(setupSteps(flat, { ...data.counts, cashiers: 0, orders: 0 }, { legal: true }), data.features)
    : [];
  const done = steps.filter(s => s.done).length;
  const legalMissing = flat ? missingLegal(flat) : [];
  const detailsMissing = flat ? missingDetails(flat) : [];
  const countText: Record<string, string> = data ? {
    tables: `${data.counts.tables} table${data.counts.tables === 1 ? '' : 's'}`,
    categories: `${data.counts.categories} categor${data.counts.categories === 1 ? 'y' : 'ies'}`,
    items: `${data.counts.items} item${data.counts.items === 1 ? '' : 's'}`,
  } : {};

  const bankNeeded = !!data && (data.features.payment || data.features.kiosk);
  const legalRows: { label: string; value: string; empty: string; needed: boolean }[] = data ? [
    { label: 'GST', value: data.legal.gstNumber, empty: 'Not registered', needed: false },
    { label: 'FSSAI', value: data.legal.fssaiNumber, empty: 'Not added', needed: true },
    { label: 'PAN', value: data.legal.panNumber, empty: 'Not added', needed: false },
    {
      label: 'Bank',
      value: data.legal.bankName
        ? [data.legal.bankName, data.legal.bankAccountHolder, data.legal.bankAccountLast4 && `A/c ••••${data.legal.bankAccountLast4}`, data.legal.bankIfscCode].filter(Boolean).join(' · ')
        : '',
      empty: bankNeeded ? 'Not added' : 'Not added (optional)',
      needed: bankNeeded,
    },
  ] : [];

  return (
    <div className="mt-4 rounded-xl border border-border bg-canvas p-5" data-testid="owner-setup">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ClipboardCheck size={15} className="text-ink/40" />
          <p className="text-xs font-semibold uppercase tracking-wider text-ink/40">Owner's setup</p>
          {data && (
            <span
              data-testid="owner-setup-count"
              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${done === steps.length ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-800'}`}
            >
              {done} of {steps.length} done
            </span>
          )}
        </div>
        <button
          onClick={() => void load()}
          disabled={loading}
          className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1 text-xs font-medium text-ink/60 transition hover:bg-mist disabled:opacity-50"
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {!data && !error && <p className="text-sm text-ink/40">Loading…</p>}

      {data && (
        <>
          {pending && (
            <p
              data-testid="owner-setup-ready"
              className={`mb-4 rounded-lg px-3 py-2 text-sm ${
                !ownerChoseLogin ? 'bg-mist text-ink/60'
                  : legalMissing.length ? 'bg-amber-50 text-amber-800' : 'bg-green-50 text-green-700'}`}
            >
              {!ownerChoseLogin
                ? 'This owner did not choose a login, so they can only start setting up after approval.'
                : legalMissing.length
                  ? `Not ready to approve: the owner still has to add ${legalMissing.join(', ')}.`
                  : 'Ready to approve: the legal details are in.'}
            </p>
          )}

          <ul className="grid gap-2 sm:grid-cols-2">
            {steps.map(s => {
              const need = s.key === 'details' ? (detailsMissing.length ? `Missing: ${detailsMissing.join(', ')}` : '')
                : s.key === 'legal' ? (legalMissing.length ? `Missing: ${legalMissing.join(', ')}` : '')
                : s.done ? '' : stepNeed(s, flat ?? {});
              return (
                <li key={s.key} data-testid={`owner-step-${s.key}`} data-done={s.done} className="flex items-start gap-2.5 rounded-lg border border-border px-3 py-2">
                  {s.done
                    ? <Check size={16} className="mt-0.5 shrink-0 text-green-600" />
                    : <Circle size={16} className="mt-0.5 shrink-0 text-ink/25" />}
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink">
                      {s.title}
                      {countText[s.key] && <span className="ml-1.5 font-normal text-ink/45">({countText[s.key]})</span>}
                    </p>
                    {need && <p className="text-xs text-amber-700">{need}</p>}
                  </div>
                </li>
              );
            })}
          </ul>

          <dl className="mt-4 grid gap-x-6 gap-y-2 border-t border-border pt-4 text-sm sm:grid-cols-2">
            <div className="flex justify-between gap-2 sm:col-span-2">
              <dt className="shrink-0 text-ink/50">Address (owner's)</dt>
              <dd className="text-right font-medium text-ink">{data.details.address || <span className="text-ink/35">Not added</span>}</dd>
            </div>
            {legalRows.map(r => (
              <div key={r.label} className={`flex justify-between gap-2 ${r.label === 'Bank' ? 'sm:col-span-2' : ''}`}>
                <dt className="shrink-0 text-ink/50">{r.label}</dt>
                <dd className="text-right font-mono text-[13px] font-medium text-ink" data-testid={`owner-legal-${r.label.toLowerCase()}`}>
                  {r.value || <span className={`font-sans ${r.needed ? 'text-amber-700' : 'text-ink/35'}`}>{r.empty}</span>}
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </div>
  );
}
