// Aggregator Reports — CSV downloads
// Data: GET /superadmin/aggregator/reports/generate?type=&from=&to=&format=csv

import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowDownToLine, Ban, Calendar, CircleAlert, CircleCheck, Files, IndianRupee, LoaderCircle,
  Percent, RefreshCcw, Undo2, Webhook, X,
} from 'lucide-react';
import { SAPageHeader } from '../../components/ui/SAShared';
import { getAggReport } from '../../api/saAggregator';
import { istDateString } from '../../utils/istDate';

const today = () => istDateString();   // IST day, not the UTC date
const daysAgo = (n: number) => istDateString(new Date(Date.now() - n * 86_400_000));

// ── Report catalogue ──────────────────────────────────────────────────────────

interface ReportDef { type: string; label: string; desc: string; icon: ReactNode }

const FULL_REPORT: ReportDef = {
  type: 'aggregator', label: 'Full Report', desc: 'All of the reports below in one file',
  icon: <Files size={18} strokeWidth={1.75} />,
};

const REPORT_TYPES: ReportDef[] = [
  { type: 'revenue',      label: 'Sales',         desc: 'Sales, commission and net amount per platform per hotel', icon: <IndianRupee size={16} strokeWidth={1.75} /> },
  { type: 'commission',   label: 'Commission',    desc: 'Commission charged by Swiggy and Zomato',                 icon: <Percent     size={16} strokeWidth={1.75} /> },
  { type: 'cancellation', label: 'Cancellations', desc: 'Cancelled orders with reasons and lost sales',            icon: <Ban         size={16} strokeWidth={1.75} /> },
  { type: 'refund',       label: 'Refunds',       desc: 'Refunds by hotel, platform and amount',                   icon: <Undo2       size={16} strokeWidth={1.75} /> },
  { type: 'menu-sync',    label: 'Menu Sync',     desc: 'Menu sync history per hotel',                             icon: <RefreshCcw  size={16} strokeWidth={1.75} /> },
  { type: 'webhook',      label: 'Webhooks',      desc: 'Order messages received from Swiggy and Zomato',          icon: <Webhook     size={16} strokeWidth={1.75} /> },
];

// ── Date presets (IST days) ───────────────────────────────────────────────────

const PRESETS: { key: string; label: string; range: () => [string, string] }[] = [
  { key: 'today',     label: 'Today',        range: () => [today(), today()] },
  { key: 'yesterday', label: 'Yesterday',    range: () => [daysAgo(1), daysAgo(1)] },
  { key: '7d',        label: 'Last 7 days',  range: () => [daysAgo(6), today()] },
  { key: '30d',       label: 'Last 30 days', range: () => [daysAgo(29), today()] },
  { key: 'month',     label: 'This month',   range: () => [today().slice(0, 8) + '01', today()] },
];

/** Days in an inclusive YYYY-MM-DD range (0 when invalid). */
function dayCount(from: string, to: string): number {
  const a = Date.parse(from + 'T00:00:00Z');
  const b = Date.parse(to + 'T00:00:00Z');
  if (isNaN(a) || isNaN(b) || a > b) return 0;
  return Math.round((b - a) / 86_400_000) + 1;
}

function fmtDay(ymd: string): string {
  const d = new Date(ymd + 'T00:00:00Z');
  return isNaN(d.getTime()) ? ymd : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

// ── Small parts ───────────────────────────────────────────────────────────────

function DateField({ label, value, min, max, onChange }: {
  label: string; value: string; min?: string; max?: string; onChange: (v: string) => void;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-ink/45">{label}</span>
      <span className="relative block">
        <Calendar size={14} strokeWidth={1.75} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink/40" aria-hidden="true" />
        <input
          type="date"
          value={value}
          min={min}
          max={max}
          onChange={e => onChange(e.target.value)}
          // One calendar icon (ours); clicking anywhere in the field opens the browser's date picker
          onClick={e => { try { (e.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.(); } catch { /* not supported */ } }}
          className="h-9 w-full min-w-0 rounded-md border border-border bg-canvas pl-9 pr-3 text-sm tabular-nums text-ink transition-colors hover:border-ink/25 focus:border-brand/50 focus:outline-none focus:ring-2 focus:ring-brand/15 sm:w-[10.5rem] [&::-webkit-calendar-picker-indicator]:hidden"
        />
      </span>
    </label>
  );
}

function DownloadButton({ label, busy, disabled, primary, onClick }: {
  label: string; busy: boolean; disabled: boolean; primary?: boolean; onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-busy={busy}
      aria-label={busy ? `Preparing ${label} CSV` : `Download ${label} as CSV`}
      className={`inline-flex h-8 w-[6.5rem] shrink-0 items-center justify-center gap-1.5 rounded-md text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/30 disabled:cursor-not-allowed ${
        primary
          ? 'bg-brand text-white hover:bg-brand/90 disabled:bg-brand/40'
          : 'border border-border bg-canvas text-ink/75 hover:border-ink/25 hover:bg-mist hover:text-ink disabled:text-ink/35 disabled:hover:border-border disabled:hover:bg-canvas'
      }`}
    >
      {busy
        ? <><LoaderCircle size={13} className="animate-spin" aria-hidden="true" />Preparing</>
        : <><ArrowDownToLine size={13} aria-hidden="true" />CSV</>}
    </button>
  );
}

type Notice = { kind: 'success' | 'error'; text: string };

// ── Page ──────────────────────────────────────────────────────────────────────

export function AggregatorReportsPage() {
  const [from,        setFrom]        = useState(daysAgo(6));
  const [to,          setTo]          = useState(today());
  const [downloading, setDownloading] = useState<string | null>(null);
  const [errors,      setErrors]      = useState<Record<string, string>>({});
  const [notice,      setNotice]      = useState<Notice | null>(null);
  // Guards against a second click landing before React re-renders the disabled buttons
  const busyRef = useRef(false);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), notice.kind === 'success' ? 4000 : 7000);
    return () => clearTimeout(t);
  }, [notice]);

  const download = async (rt: ReportDef) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setDownloading(rt.type);
    setNotice(null);
    setErrors(prev => ({ ...prev, [rt.type]: '' }));
    try {
      const blob = await getAggReport(rt.type, from, to);
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href     = url;
      a.download = `aggregator-${rt.type}-${from}-to-${to}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice({ kind: 'success', text: `${rt.label} report downloaded (${fmtDay(from)} – ${fmtDay(to)}).` });
    } catch (err) {
      const timedOut = (err as Error)?.name === 'TimeoutError' || (err as Error)?.name === 'AbortError';
      const msg = timedOut
        ? 'The report took too long to prepare. Try a shorter date range.'
        : "Couldn't download this report. Please try again.";
      setErrors(prev => ({ ...prev, [rt.type]: msg }));
      setNotice({ kind: 'error', text: `${rt.label}: ${msg}` });
    } finally {
      busyRef.current = false;
      setDownloading(null);
    }
  };

  const badRange    = !from || !to || from > to;
  const days        = dayCount(from, to);
  const activeKey   = PRESETS.find(p => { const [f, t] = p.range(); return f === from && t === to; })?.key;
  const isBusy      = downloading !== null;

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <SAPageHeader
        title="Aggregator Reports"
        sub="Download Swiggy & Zomato reports as CSV files"
      />

      <div className="flex-1 overflow-y-auto overflow-x-hidden px-4 py-5 sm:px-6 lg:px-8 lg:py-6">
        <div className="mx-auto max-w-5xl space-y-6">

          {/* ── Date range ─────────────────────────────────────────────── */}
          <section aria-labelledby="agg-range" className="rounded-lg border border-border bg-canvas">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border px-4 py-3">
              <h2 id="agg-range" className="text-sm font-semibold text-ink">Date range</h2>
              <p className={`text-xs tabular-nums ${badRange ? 'text-red-600' : 'text-ink/50'}`} aria-live="polite">
                {badRange
                  ? 'Pick a valid date range.'
                  : `${days} ${days === 1 ? 'day' : 'days'} · ${fmtDay(from)}${from === to ? '' : ` – ${fmtDay(to)}`} (IST)`}
              </p>
            </div>
            <div className="flex flex-col gap-4 px-4 py-4 lg:flex-row lg:items-end lg:justify-between">
              <div className="min-w-0">
                <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-ink/45">Quick select</span>
                <div role="group" aria-label="Quick date ranges" className="flex flex-wrap gap-1.5">
                  {PRESETS.map(p => {
                    const active = p.key === activeKey;
                    return (
                      <button
                        key={p.key}
                        type="button"
                        aria-pressed={active}
                        disabled={isBusy}
                        onClick={() => { const [f, t] = p.range(); setFrom(f); setTo(t); }}
                        className={`h-8 rounded-md border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/30 disabled:cursor-not-allowed disabled:opacity-50 ${
                          active
                            ? 'border-brand/30 bg-brand/10 text-brand'
                            : 'border-border bg-canvas text-ink/70 hover:border-ink/25 hover:text-ink'
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:flex sm:items-end">
                <DateField label="From" value={from} max={to || today()} onChange={setFrom} />
                <DateField label="To"   value={to}   min={from} max={today()} onChange={setTo} />
              </div>
            </div>
          </section>

          {/* ── Full report ────────────────────────────────────────────── */}
          <section aria-label="Full report" className="flex flex-col gap-3 rounded-lg border border-brand/20 bg-brand/[0.04] px-4 py-4 sm:flex-row sm:items-center sm:gap-4">
            <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-brand/10 text-brand" aria-hidden="true">
                {FULL_REPORT.icon}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink">{FULL_REPORT.label}</p>
                <p className="mt-0.5 text-xs text-ink/55">{FULL_REPORT.desc}</p>
                {errors[FULL_REPORT.type] && (
                  <p role="alert" className="mt-1 text-xs text-red-600">{errors[FULL_REPORT.type]}</p>
                )}
              </div>
            </div>
            <div className="sm:ml-auto">
              <DownloadButton
                label={FULL_REPORT.label}
                primary
                busy={downloading === FULL_REPORT.type}
                disabled={isBusy || badRange}
                onClick={() => void download(FULL_REPORT)}
              />
            </div>
          </section>

          {/* ── Individual reports ─────────────────────────────────────── */}
          <section aria-labelledby="agg-reports">
            <h2 id="agg-reports" className="mb-2.5 text-[11px] font-semibold uppercase tracking-wide text-ink/45">
              Individual reports
            </h2>
            <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {REPORT_TYPES.map(rt => (
                <li
                  key={rt.type}
                  className="flex min-h-[4.5rem] items-center gap-3 rounded-lg border border-border bg-canvas px-4 py-3 transition-colors hover:border-ink/20"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-mist text-ink/60" aria-hidden="true">
                    {rt.icon}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-ink">{rt.label}</p>
                    <p className="mt-0.5 text-xs leading-snug text-ink/55">{rt.desc}</p>
                    {errors[rt.type] && (
                      <p role="alert" className="mt-1 text-xs text-red-600">{errors[rt.type]}</p>
                    )}
                  </div>
                  <DownloadButton
                    label={rt.label}
                    busy={downloading === rt.type}
                    disabled={isBusy || badRange}
                    onClick={() => void download(rt)}
                  />
                </li>
              ))}
            </ul>
          </section>

          <p className="text-xs text-ink/45">
            Reports never include Swiggy or Zomato passwords or keys.
          </p>
        </div>
      </div>

      {/* ── Download feedback ─────────────────────────────────────────── */}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex justify-end sm:left-auto">
        {notice && (
          <div
            role={notice.kind === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-lg border bg-canvas px-3.5 py-3 text-sm shadow-sm ${
              notice.kind === 'success' ? 'border-green-200' : 'border-red-200'
            }`}
          >
            {notice.kind === 'success'
              ? <CircleCheck size={16} className="mt-0.5 shrink-0 text-green-700" aria-hidden="true" />
              : <CircleAlert size={16} className="mt-0.5 shrink-0 text-red-600" aria-hidden="true" />}
            <p className="min-w-0 flex-1 text-ink/80">{notice.text}</p>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dismiss"
              className="shrink-0 rounded p-0.5 text-ink/40 transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/30"
            >
              <X size={14} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
