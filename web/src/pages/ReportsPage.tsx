import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  BarChart2,
  Package,
  FileText,
  TrendingDown,
  Download,
  Printer,
  RefreshCw,
  Plus,
  Trash2,
  X,
  Layers,
  Pencil,
  Gift,
  Tag,
  Truck,
  Bike,
} from 'lucide-react';
import type {
  SalesReport,
  ProductSalesReport,
  GSTReport,
  ExpensePnL,
  HourlyBucket,
  DatePreset,
  ModifierReport,
  FinanceDashboard,
  MenuProfitabilityReport,
  CogsTrendPoint,
  GiftVoucherReport,
  CouponReport,
  VendorProcurementReport,
  CancellationReport,
  DeliveryAppReport,
} from '../types/reports';
import type { Expense } from '../types';
import {
  fetchSalesReport,
  fetchProductSalesReport,
  fetchGSTReport,
  fetchTallyReport,
  fetchGSTR1,
  fetchExpensePnL,
  fetchOrdersForHourly,
  fetchModifierReport,
  fetchGiftVoucherReport,
  fetchCouponReport,
  fetchVendorProcurementReport,
  fetchCancellationReport,
  fetchDeliveryAppReport,
} from '../api/reports';
import {
  fetchExpenses as apiFetchExpenses,
  createExpense as apiCreateExpense,
  updateExpense as apiUpdateExpense,
  deleteExpense as apiDeleteExpense,
} from '../api/expenses';
import {
  fetchFinanceDashboard,
  fetchMenuProfitability,
  fetchCogsTrend,
} from '../api/finance';
import { fetchGiftVoucherStats, type GiftVoucherStats } from '../api/giftVouchers';
import { ApiError } from '../api/client';
import { Spinner } from '../components/ui/Spinner';
import { useSettings } from '../context/SettingsContext';
import { CHART_COLORS } from '../theme/palette';
import { isSale, saleTime, saleValue } from '../utils/salesDefinitions';
import { formatMoney } from '../utils/money';

// ── Types ─────────────────────────────────────────────────────────────────────

type Tab = 'overview' | 'products' | 'gst' | 'expenses' | 'modifiers' | 'foodcost' | 'giftvouchers' | 'coupons' | 'vendor' | 'cancelled' | 'delivery';

// ── Date helpers ──────────────────────────────────────────────────────────────

function todayStr(): string {
  return new Date().toLocaleDateString('en-CA');
}

function getRange(
  preset: DatePreset,
  customFrom: string,
  customTo: string,
): { from: string; to: string } {
  const now = new Date();
  const fmt = (d: Date) => d.toLocaleDateString('en-CA');

  switch (preset) {
    case 'today':
      return { from: todayStr(), to: todayStr() };

    case 'yesterday': {
      const y = new Date(now);
      y.setDate(y.getDate() - 1);
      return { from: fmt(y), to: fmt(y) };
    }

    case 'week': {
      const day = now.getDay();
      const mon = new Date(now);
      mon.setDate(now.getDate() - (day === 0 ? 6 : day - 1));
      return { from: fmt(mon), to: todayStr() };
    }

    case 'last_week': {
      const day = now.getDay();
      const thisMon = new Date(now);
      thisMon.setDate(now.getDate() - (day === 0 ? 6 : day - 1));
      const lastMon = new Date(thisMon);
      lastMon.setDate(thisMon.getDate() - 7);
      const lastSun = new Date(thisMon);
      lastSun.setDate(thisMon.getDate() - 1);
      return { from: fmt(lastMon), to: fmt(lastSun) };
    }

    case 'month': {
      const mon = new Date(now.getFullYear(), now.getMonth(), 1);
      return { from: fmt(mon), to: todayStr() };
    }

    case 'last_month': {
      const firstOfLast = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const lastOfLast  = new Date(now.getFullYear(), now.getMonth(), 0);
      return { from: fmt(firstOfLast), to: fmt(lastOfLast) };
    }

    case 'custom':
      return { from: customFrom, to: customTo };
  }
}

function fmtDisplayDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
  });
}

function daysBetween(from: string, to: string): number {
  return Math.round(
    (new Date(to).getTime() - new Date(from).getTime()) / 86_400_000,
  );
}

// ── Export helpers ────────────────────────────────────────────────────────────

function downloadCSV(
  filename: string,
  headers: string[],
  rows: (string | number)[][][],
): void {
  const all = [headers, ...rows.flat()];
  const content = all
    .map(row =>
      row.map(cell => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','),
    )
    .join('\n');
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

function downloadJSON(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a   = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

// ── Inline chart components ───────────────────────────────────────────────────

// Batch 3 (owner rule): money is shown to the paisa, never rounded to the rupee.
function fmtCur(value: number, sym: string): string {
  return formatMoney(sym, value);
}

/** Soft colour by what the figure means (look only; the figure itself is unchanged). */
function kpiTone(label: string): string {
  const l = label.toLowerCase();
  if (/cancel|discount|refund|waste|loss|expense|cogs|return/.test(l))   return 'bg-rose-50 border-rose-100 text-rose-700';
  if (/outstanding|pending|due|expired/.test(l))                            return 'bg-amber-50 border-amber-100 text-amber-700';
  if (/tax|gst|cgst|sgst/.test(l))                                         return 'bg-violet-50 border-violet-100 text-violet-700';
  if (/cash|upi|card|payment|redeemed|restored|profit|margin/.test(l))     return 'bg-emerald-50 border-emerald-100 text-emerald-700';
  if (/sales|revenue|issued|order|uses/.test(l))                          return 'bg-brand/5 border-brand/15 text-brand';
  return 'bg-sky-50 border-sky-100 text-sky-700';
}

function KPICard({
  label, value, sub, accent = false, stripe,
}: {
  label: string; value: string; sub?: string; accent?: boolean; stripe?: string;
}) {
  const tone = kpiTone(label);
  const [bg, border, text] = tone.split(' ');
  return (
    <div className={`rounded-xl border ${bg} ${border} px-5 py-4 ${stripe ? `border-l-4 ${stripe}` : ''}`}>
      <p className={`text-xs font-semibold ${text}`}>
        {label}
      </p>
      <p className={`mt-1.5 text-2xl font-bold tabular-nums ${accent ? 'text-brand' : 'text-ink'}`}>
        {value}
      </p>
      {sub && <p className="mt-0.5 text-xs text-ink/50">{sub}</p>}
    </div>
  );
}

function HorizBars({
  data,
  sym,
}: {
  data: Array<{ label: string; value: number; sub?: string }>;
  sym: string;
}) {
  const max = Math.max(...data.map(d => d.value), 1);
  const total = data.reduce((s, d) => s + d.value, 0);
  return (
    <div className="space-y-3">
      {data
        .filter(d => d.value > 0)
        .map(d => (
          <div key={d.label} className="flex items-center gap-3">
            <span className="w-20 shrink-0 text-right text-xs capitalize text-ink/50">
              {d.label}
            </span>
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-ink/5">
              <div
                className="h-2 rounded-full bg-brand transition-all duration-300"
                style={{ width: `${(d.value / max) * 100}%` }}
              />
            </div>
            <span className="w-28 shrink-0 text-right text-xs font-semibold tabular-nums text-ink">
              {fmtCur(d.value, sym)}
            </span>
            <span className="w-9 shrink-0 text-right text-[10px] tabular-nums text-ink/40">
              {total > 0 ? `${Math.round((d.value / total) * 100)}%` : '—'}
            </span>
          </div>
        ))}
    </div>
  );
}

function VertBars({
  data,
  sym,
  height = 120,
}: {
  data: Array<{ label: string; value: number }>;
  sym?: string;
  height?: number;
}) {
  const max = Math.max(...data.map(d => d.value), 1);
  return (
    <div className="flex items-end gap-px overflow-hidden" style={{ height }}>
      {data.map((d, i) => {
        const pct = Math.max((d.value / max) * 85, d.value > 0 ? 3 : 0);
        return (
          <div
            key={i}
            className="group relative flex flex-1 flex-col items-center justify-end"
            style={{ height: '100%' }}
            title={`${d.label}: ${sym ?? ''}${d.value.toLocaleString('en-IN')}`}
          >
            <div
              className="w-full rounded-sm bg-brand/70 transition-all group-hover:bg-brand"
              style={{ height: `${pct}%`, minHeight: d.value > 0 ? 3 : 0 }}
            />
            <span className="mt-1 block w-full truncate text-center text-[8px] text-ink/40">
              {d.label}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ── Section header ────────────────────────────────────────────────────────────

function SectionHead({ title, action }: { title: string; action?: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-center justify-between">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-ink/40">
        {title}
      </h3>
      {action}
    </div>
  );
}

function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`rounded-xl border border-border bg-canvas p-5 ${className}`}>
      {children}
    </div>
  );
}

// ── Cancelled orders + delivery apps tabs (owner request, 10 Dec 2026) ─────────
// Figures come from the server (/reports/cancellations, /reports/delivery-apps), already
// rounded to the paisa; nothing is added up here except per-row display.

const SOURCE_LABEL: Record<string, string> = {
  'dine-in': 'Dine-in', takeaway: 'Takeaway', swiggy: 'Swiggy', zomato: 'Zomato',
  qr: 'QR', kiosk: 'Kiosk', waiter: 'Waiter', admin: 'Admin',
};
const sourceLabel = (s: string) => SOURCE_LABEL[s] ?? s;
const istDateTime = (iso: string | null) => iso
  ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
  : '—';
const istDayLabel = (ymd: string) =>
  new Date(`${ymd}T12:00:00+05:30`).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', weekday: 'short' });
const TH = 'px-5 py-2 text-[10px] font-semibold uppercase tracking-wide text-ink/40';

function useRangeReport<T>(enabled: boolean, from: string, to: string, load: (f: string, t: string) => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let stale = false;
    setLoading(true);
    setError(null);
    load(from, to)
      .then(d => { if (!stale) setData(d); })
      .catch(e => { if (!stale) setError(e instanceof Error ? e.message : 'Failed to load'); })
      .finally(() => { if (!stale) setLoading(false); });
    return () => { stale = true; };
  }, [enabled, from, to, load]);
  return { data, loading, error };
}

function ReportShell({ loading, error, children }: { loading: boolean; error: string | null; children: React.ReactNode }) {
  return (
    <div className="p-5 space-y-5">
      {error && (
        <div role="alert" className="rounded-lg border border-brand/20 bg-brand/10 px-4 py-3 text-sm text-brand">{error}</div>
      )}
      {loading ? <div className="flex items-center justify-center py-20"><Spinner size="lg" /></div> : children}
    </div>
  );
}

function TableCard({ title, onCSV, note, children }: { title: string; onCSV?: () => void; note?: string; children: React.ReactNode }) {
  return (
    <Card className="overflow-hidden !p-0">
      <div className="flex items-center justify-between border-b border-border px-5 py-3">
        <div>
          <h3 className="text-sm font-semibold text-ink">{title}</h3>
          {note && <p className="text-[11px] text-ink/45">{note}</p>}
        </div>
        {onCSV && (
          <button onClick={onCSV} className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs text-ink/50 hover:bg-ink/5">
            <Download size={11} /> CSV
          </button>
        )}
      </div>
      <div className="overflow-x-auto">{children}</div>
    </Card>
  );
}

function CountList({ label, rows, sym }: { label: string; rows: Array<{ label: string; count: number; value: number }>; sym: string }) {
  const max = Math.max(...rows.map(r => r.count), 1);
  return (
    <ul aria-label={label} className="space-y-2.5">
      {rows.map(r => (
        <li key={r.label}>
          <div className="flex items-baseline justify-between gap-3 text-xs">
            <span className="min-w-0 truncate text-ink/75" title={r.label}>{r.label}</span>
            <span className="shrink-0 tabular-nums text-ink/50">
              {r.count} {r.count === 1 ? "order" : "orders"} · <span className="font-semibold text-ink">{fmtCur(r.value, sym)}</span>
            </span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-ink/5">
            <div className="h-1.5 rounded-full bg-rose-400" style={{ width: `${(r.count / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function cancellationsCSV(r: CancellationReport) {
  downloadCSV(`cancelled-orders-${r.from}-to-${r.to}.csv`,
    ['Order #', 'Placed', 'Cancelled', 'Source', 'Table', 'Customer', 'Items', 'Bill value', 'Reason', 'Cancelled by'],
    [r.orders.map(o => [o.orderNumber, istDateTime(o.createdAt), istDateTime(o.cancelledAt), sourceLabel(o.orderSource),
      o.tableNumber ?? '', o.customerName, o.itemCount, o.value.toFixed(2), o.reason, o.cancelledBy])]);
}

function CancellationsTab({ active, from, to, sym, csvRef }: {
  active: boolean; from: string; to: string; sym: string; csvRef: React.MutableRefObject<(() => void) | null>;
}) {
  const { data: r, loading, error } = useRangeReport(active, from, to, fetchCancellationReport);
  useEffect(() => {
    if (!active) return;
    csvRef.current = r ? () => cancellationsCSV(r) : null;
    return () => { csvRef.current = null; };
  }, [active, r, csvRef]);
  if (!active) return null;
  const top = r?.byReason[0];
  return (
    <ReportShell loading={loading} error={error}>
      {r && (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <KPICard label="Cancelled orders" value={String(r.count)} sub={`${r.from === r.to ? istDayLabel(r.from) : `${istDayLabel(r.from)} – ${istDayLabel(r.to)}`}`} />
            <KPICard label="Cancelled value"  value={fmtCur(r.value, sym)} sub="Bill value of cancelled orders" />
            <KPICard label="Average cancelled bill" value={fmtCur(r.avgValue, sym)} />
            <KPICard label="Top reason" value={top ? String(top.count) : '0'} sub={top ? (top.reason || 'No reason given') : 'No cancellations'} />
          </div>

          {r.count === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center text-center">
              <X size={36} className="mb-3 text-ink/10" />
              <p className="text-sm text-ink/40">No cancelled orders in this period</p>
            </div>
          ) : (
            <>
              <div className="grid gap-5 lg:grid-cols-2">
                <Card>
                  <SectionHead title="By source" />
                  <CountList label="Cancelled by source" sym={sym} rows={r.bySource.map(s => ({ label: sourceLabel(s.source), count: s.count, value: s.value }))} />
                </Card>
                <Card>
                  <SectionHead title="By reason" />
                  <CountList label="Cancelled by reason" sym={sym} rows={r.byReason.map(s => ({ label: s.reason || "No reason given", count: s.count, value: s.value }))} />
                </Card>
              </div>

              {r.byDay.length > 1 && (
                <TableCard title="By day">
                  <table className="w-full border-collapse text-sm" aria-label="Cancelled orders by day">
                    <thead><tr className="bg-mist">
                      <th className={`${TH} text-left`}>Day</th><th className={`${TH} text-right`}>Orders</th><th className={`${TH} text-right`}>Value</th>
                    </tr></thead>
                    <tbody className="divide-y divide-border">
                      {r.byDay.map(d => (
                        <tr key={d.date} className="hover:bg-mist">
                          <td className="px-5 py-2.5 text-ink/70">{istDayLabel(d.date)}</td>
                          <td className="px-5 py-2.5 text-right tabular-nums text-ink/70">{d.count}</td>
                          <td className="px-5 py-2.5 text-right font-semibold tabular-nums text-ink">{fmtCur(d.value, sym)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableCard>
              )}

              <TableCard title="Cancelled orders" onCSV={() => cancellationsCSV(r)}
                note={r.truncated ? `Showing the latest ${r.orders.length} of ${r.count}. Narrow the dates to see the rest.` : undefined}>
                <table className="w-full border-collapse text-sm" aria-label="Cancelled orders list">
                  <thead><tr className="bg-mist">
                    <th className={`${TH} text-left`}>Order</th>
                    <th className={`${TH} text-left`}>Placed</th>
                    <th className={`${TH} text-left`}>Cancelled</th>
                    <th className={`${TH} text-left`}>Source</th>
                    <th className={`${TH} text-left`}>Reason</th>
                    <th className={`${TH} text-left`}>By</th>
                    <th className={`${TH} text-right`}>Bill value</th>
                  </tr></thead>
                  <tbody className="divide-y divide-border">
                    {r.orders.map(o => (
                      <tr key={o._id} className="hover:bg-mist">
                        <td className="px-5 py-2.5">
                          <p className="font-mono text-xs font-semibold text-ink">{o.orderNumber}</p>
                          <p className="text-[11px] text-ink/45">
                            {[o.tableNumber ? `Table ${o.tableNumber}` : '', o.customerName, `${o.itemCount} ${o.itemCount === 1 ? 'item' : 'items'}`].filter(Boolean).join(' · ')}
                          </p>
                        </td>
                        <td className="px-5 py-2.5 text-xs tabular-nums text-ink/60">{istDateTime(o.createdAt)}</td>
                        <td className="px-5 py-2.5 text-xs tabular-nums text-ink/60">{istDateTime(o.cancelledAt)}</td>
                        <td className="px-5 py-2.5 text-xs text-ink/70">{sourceLabel(o.orderSource)}</td>
                        <td className="max-w-[16rem] px-5 py-2.5 text-xs text-ink/70">{o.reason || <span className="text-ink/35">No reason given</span>}</td>
                        <td className="px-5 py-2.5 text-xs text-ink/60">{o.cancelledBy || '—'}</td>
                        <td className="px-5 py-2.5 text-right font-semibold tabular-nums text-rose-700">{fmtCur(o.value, sym)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableCard>
            </>
          )}
        </>
      )}
    </ReportShell>
  );
}

const PLATFORM_STYLE: Record<'swiggy' | 'zomato', { name: string; dot: string; bar: string }> = {
  swiggy: { name: 'Swiggy', dot: 'bg-orange-500', bar: 'border-l-orange-500' },
  zomato: { name: 'Zomato', dot: 'bg-red-600',    bar: 'border-l-red-600' },
};
const STATUS_LABEL: Record<string, string> = {
  pending: 'Pending', payment_pending: 'Awaiting payment', preparing: 'Preparing', ready: 'Ready',
  served: 'Served', completed: 'Completed', cancelled: 'Cancelled',
};

function deliveryCSV(r: DeliveryAppReport) {
  downloadCSV(`delivery-apps-${r.from}-to-${r.to}.csv`,
    ['Order #', 'Platform order ID', 'Platform', 'Placed', 'Status', 'Counted in sales', 'Bill value', 'Commission', 'Refund', 'Reason'],
    [r.orders.map(o => [o.orderNumber, o.platformOrderId, PLATFORM_STYLE[o.platform].name, istDateTime(o.createdAt),
      STATUS_LABEL[o.status] ?? o.status, o.isSale ? 'Yes' : 'No', o.value.toFixed(2), o.commission.toFixed(2), o.refund.toFixed(2), o.reason])]);
}

function DeliveryAppsTab({ active, from, to, sym, csvRef }: {
  active: boolean; from: string; to: string; sym: string; csvRef: React.MutableRefObject<(() => void) | null>;
}) {
  const { data: r, loading, error } = useRangeReport(active, from, to, fetchDeliveryAppReport);
  useEffect(() => {
    if (!active) return;
    csvRef.current = r ? () => deliveryCSV(r) : null;
    return () => { csvRef.current = null; };
  }, [active, r, csvRef]);
  if (!active) return null;
  const t = r?.totals;
  return (
    <ReportShell loading={loading} error={error}>
      {r && t && (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <KPICard label="Delivery sales" value={fmtCur(t.sales, sym)} sub={`${t.salesCount} paid ${t.salesCount === 1 ? 'order' : 'orders'}`} />
            <KPICard label="Commission" value={fmtCur(t.commission, sym)} sub="As recorded on each order" />
            <KPICard label="Sales less commission" value={fmtCur(t.salesLessCommission, sym)} sub="Before platform GST / TDS" />
            <KPICard label="Average order" value={fmtCur(t.avgOrderValue, sym)} sub={`${t.placed} placed in total`} />
          </div>

          {t.placed === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center text-center">
              <Truck size={36} className="mb-3 text-ink/10" />
              <p className="text-sm text-ink/40">No Swiggy or Zomato orders in this period</p>
            </div>
          ) : (
            <>
              <div className="grid gap-5 lg:grid-cols-2">
                {r.platforms.map(p => {
                  const st = PLATFORM_STYLE[p.platform];
                  const rows: Array<[string, string, string?]> = [
                    ['Orders placed', String(p.placed)],
                    ['Paid orders (sales)', `${p.salesCount}`, fmtCur(p.sales, sym)],
                    ['Commission', '', fmtCur(p.commission, sym)],
                    ['Sales less commission', '', fmtCur(p.salesLessCommission, sym)],
                    ['Refunds (already taken off sales)', '', fmtCur(p.refunds, sym)],
                    ['Not yet paid', `${p.unpaidCount}`, fmtCur(p.unpaidValue, sym)],
                    ['Cancelled', `${p.cancelledCount}`, fmtCur(p.cancelledValue, sym)],
                  ];
                  return (
                    <section key={p.platform} aria-label={`${st.name} summary`} className={`rounded-xl border border-border border-l-4 ${st.bar} bg-canvas p-5`}>
                      <div className="mb-3 flex items-center justify-between">
                        <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
                          <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${st.dot}`} />{st.name}
                        </h3>
                        <span className="text-lg font-bold tabular-nums text-ink">{fmtCur(p.sales, sym)}</span>
                      </div>
                      <dl className="divide-y divide-border/60 text-sm">
                        {rows.map(([k, n, v]) => (
                          <div key={k} className="flex items-center justify-between py-1.5">
                            <dt className="text-ink/60">{k}</dt>
                            <dd className="flex items-center gap-3 tabular-nums">
                              {n && <span className="text-xs text-ink/45">{n}</span>}
                              {v && <span className="font-semibold text-ink">{v}</span>}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </section>
                  );
                })}
              </div>

              {r.byDay.length > 0 && (
                <TableCard title="Sales by day">
                  <table className="w-full border-collapse text-sm" aria-label="Delivery sales by day">
                    <thead><tr className="bg-mist">
                      <th className={`${TH} text-left`}>Day</th><th className={`${TH} text-left`}>Platform</th>
                      <th className={`${TH} text-right`}>Paid orders</th><th className={`${TH} text-right`}>Sales</th><th className={`${TH} text-right`}>Commission</th>
                    </tr></thead>
                    <tbody className="divide-y divide-border">
                      {r.byDay.map(d => (
                        <tr key={`${d.date}-${d.platform}`} className="hover:bg-mist">
                          <td className="px-5 py-2.5 text-ink/70">{istDayLabel(d.date)}</td>
                          <td className="px-5 py-2.5 text-ink/70">{PLATFORM_STYLE[d.platform].name}</td>
                          <td className="px-5 py-2.5 text-right tabular-nums text-ink/70">{d.count}</td>
                          <td className="px-5 py-2.5 text-right font-semibold tabular-nums text-ink">{fmtCur(d.sales, sym)}</td>
                          <td className="px-5 py-2.5 text-right tabular-nums text-ink/60">{fmtCur(d.commission, sym)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableCard>
              )}

              <TableCard title="Delivery orders" onCSV={() => deliveryCSV(r)}
                note={r.truncated ? `Showing the latest ${r.orders.length} of ${t.placed}. Narrow the dates to see the rest.` : 'Only paid orders count in sales; unpaid and cancelled orders are listed for checking.'}>
                <table className="w-full border-collapse text-sm" aria-label="Delivery orders list">
                  <thead><tr className="bg-mist">
                    <th className={`${TH} text-left`}>Order</th>
                    <th className={`${TH} text-left`}>Platform</th>
                    <th className={`${TH} text-left`}>Placed</th>
                    <th className={`${TH} text-left`}>Status</th>
                    <th className={`${TH} text-right`}>Bill value</th>
                    <th className={`${TH} text-right`}>Commission</th>
                    <th className={`${TH} text-right`}>Refund</th>
                  </tr></thead>
                  <tbody className="divide-y divide-border">
                    {r.orders.map(o => (
                      <tr key={o._id} className="hover:bg-mist">
                        <td className="px-5 py-2.5">
                          <p className="font-mono text-xs font-semibold text-ink">{o.orderNumber}</p>
                          {o.platformOrderId && <p className="text-[11px] text-ink/45">{PLATFORM_STYLE[o.platform].name} #{o.platformOrderId}</p>}
                        </td>
                        <td className="px-5 py-2.5 text-xs text-ink/70">
                          <span className="inline-flex items-center gap-1.5">
                            <span aria-hidden="true" className={`h-2 w-2 rounded-full ${PLATFORM_STYLE[o.platform].dot}`} />{PLATFORM_STYLE[o.platform].name}
                          </span>
                        </td>
                        <td className="px-5 py-2.5 text-xs tabular-nums text-ink/60">{istDateTime(o.createdAt)}</td>
                        <td className="px-5 py-2.5 text-xs">
                          <span className={`rounded-md px-1.5 py-0.5 font-semibold ${
                            o.status === 'cancelled' ? 'bg-rose-50 text-rose-700' : o.isSale ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
                          }`}>
                            {o.status === 'cancelled' ? 'Cancelled' : o.isSale ? 'Paid' : 'Not yet paid'}
                          </span>
                          {o.reason && <p className="mt-0.5 text-[11px] text-ink/45">{o.reason}</p>}
                        </td>
                        <td className={`px-5 py-2.5 text-right font-semibold tabular-nums ${o.isSale ? 'text-ink' : 'text-ink/40'}`}>{fmtCur(o.value, sym)}</td>
                        <td className="px-5 py-2.5 text-right tabular-nums text-ink/60">{fmtCur(o.commission, sym)}</td>
                        <td className="px-5 py-2.5 text-right tabular-nums text-ink/60">{o.refund > 0 ? fmtCur(o.refund, sym) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableCard>
            </>
          )}
        </>
      )}
    </ReportShell>
  );
}

// ── Expense categories ────────────────────────────────────────────────────────

const EXP_CATEGORIES: Array<{ id: Expense['category']; label: string; color: string }> = [
  { id: 'ingredients', label: 'Ingredients', color: CHART_COLORS[0] },
  { id: 'utilities',   label: 'Utilities',   color: CHART_COLORS[1] },
  { id: 'staff',       label: 'Staff',       color: CHART_COLORS[3] },
  { id: 'maintenance', label: 'Maintenance', color: CHART_COLORS[6] },
  { id: 'rent',        label: 'Rent',        color: CHART_COLORS[2] },
  { id: 'other',       label: 'Other',       color: CHART_COLORS[7] },
];

// ── Main page ─────────────────────────────────────────────────────────────────

export function ReportsPage() {
  const { settings }   = useSettings();
  const sym            = settings?.currencySymbol ?? '₹';

  // ── Tabs & date range ───────────────────────────────────────────────────────

  const [tab, setTab]               = useState<Tab>('overview');
  const tabCsv = useRef<(() => void) | null>(null);   // CSV for the cancelled / delivery tabs
  const aggregatorOn = settings?.features?.aggregator === true;
  const [preset, setPreset]         = useState<DatePreset>('today');
  const [customFrom, setCustomFrom] = useState(todayStr);
  const [customTo, setCustomTo]     = useState(todayStr);

  // Products and expenses use their own per-tab date (single day)
  const [productDate, setProductDate] = useState(todayStr);
  const [expenseDate, setExpenseDate] = useState(todayStr);

  const { from, to } = useMemo(
    () => getRange(preset, customFrom, customTo),
    [preset, customFrom, customTo],
  );
  const isSingleDay = from === to;
  const days        = daysBetween(from, to);

  // ── Overview state ──────────────────────────────────────────────────────────

  const [sales, setSales]               = useState<SalesReport | null>(null);
  const [hourly, setHourly]             = useState<HourlyBucket[]>([]);
  const [overviewLoading, setOvLoading] = useState(false);
  const [overviewError, setOvError]     = useState<string | null>(null);
  const [gvStats, setGvStats]           = useState<GiftVoucherStats | null>(null);

  // ── Products state ──────────────────────────────────────────────────────────

  const [products, setProducts]         = useState<ProductSalesReport | null>(null);
  const [prodLoading, setProdLoading]   = useState(false);
  const [prodError, setProdError]       = useState<string | null>(null);

  // ── GST state ───────────────────────────────────────────────────────────────

  const [gst, setGst]                   = useState<GSTReport | null>(null);
  const [gstLoading, setGstLoading]     = useState(false);
  const [gstError, setGstError]         = useState<string | null>(null);
  const [exportingTally, setExpTally]   = useState(false);
  const [exportingGSTR, setExpGSTR]     = useState(false);
  const [gstr1Result, setGstr1Result]   = useState<{ error?: string; file?: string; notes: string[] } | null>(null);

  // ── Expenses state ──────────────────────────────────────────────────────────

  const [pnl, setPnl]                   = useState<ExpensePnL | null>(null);
  const [pnlLoading, setPnlLoading]     = useState(false);
  const [pnlError, setPnlError]         = useState<string | null>(null);
  const [expFeature, setExpFeature]     = useState(true);
  const [expenses, setExpenses]         = useState<Expense[]>([]);
  const [showExpModal, setShowExpModal] = useState(false);
  const [expSaving, setExpSaving]       = useState(false);
  const [expDeleting, setExpDeleting]   = useState<string | null>(null);
  const [expEditId, setExpEditId]       = useState<string | null>(null);
  const [expUpdating, setExpUpdating]   = useState(false);
  const [expForm, setExpForm]           = useState({
    description: '',
    amount:      '',
    category:    'other' as Expense['category'],
    notes:       '',
  });

  // ── Modifiers state ─────────────────────────────────────────────────────────

  const [modifiers, setModifiers]       = useState<ModifierReport | null>(null);
  const [modLoading, setModLoading]     = useState(false);
  const [modError, setModError]         = useState<string | null>(null);

  // ── Food Cost state ─────────────────────────────────────────────────────────

  const [finDash,    setFinDash]        = useState<FinanceDashboard | null>(null);
  const [menuProfit, setMenuProfit]     = useState<MenuProfitabilityReport | null>(null);
  const [cogsTrend,  setCogsTrend]      = useState<CogsTrendPoint[]>([]);
  const [fcLoading,  setFcLoading]      = useState(false);
  const [fcError,    setFcError]        = useState<string | null>(null);
  const [menuSort,   setMenuSort]       = useState<'margin' | 'revenue' | 'qty'>('revenue');

  // ── Gift Voucher report state ────────────────────────────────────────────────

  const [gvReport,     setGvReport]     = useState<GiftVoucherReport | null>(null);
  const [gvRptLoading, setGvRptLoading] = useState(false);
  const [gvRptError,   setGvRptError]   = useState<string | null>(null);

  // ── Coupon report state ──────────────────────────────────────────────────────

  const [couponReport,   setCouponReport]   = useState<CouponReport | null>(null);
  const [couponLoading,  setCouponLoading]  = useState(false);
  const [couponError,    setCouponError]    = useState<string | null>(null);

  // ── Vendor / Procurement report state ───────────────────────────────────────

  const [vendorReport,  setVendorReport]  = useState<VendorProcurementReport | null>(null);
  const [vendorLoading, setVendorLoading] = useState(false);
  const [vendorError,   setVendorError]   = useState<string | null>(null);

  // ── Load overview ───────────────────────────────────────────────────────────

  useEffect(() => {
    if (tab !== 'overview') return;
    let cancelled = false;
    setOvLoading(true);
    setOvError(null);

    void (async () => {
      try {
        const [salesData, ordersForHourly, gvData] = await Promise.all([
          fetchSalesReport(from, to),
          isSingleDay
            ? fetchOrdersForHourly(from)
            : Promise.resolve({ orders: [] as Array<{ grandTotal: number; createdAt: string }> }),
          fetchGiftVoucherStats().catch(() => null),
        ]);

        if (cancelled) return;
        setSales(salesData);
        if (gvData) setGvStats(gvData);

        if (isSingleDay) {
          const buckets: HourlyBucket[] = Array.from({ length: 24 }, (_, h) => ({
            hour: h,
            orders: 0,
            revenue: 0,
          }));
          // Hourly SALES — paid orders (owner decision 27 Nov 2026) on the hour they were created,
          // with their voucher / wallet part, net of refunds (utils/salesDefinitions.ts).
          for (const o of ordersForHourly.orders) {
            if (!isSale(o as any)) continue;
            const h = saleTime(o as any).getHours();
            buckets[h].orders++;
            buckets[h].revenue = Math.round((buckets[h].revenue + saleValue(o as any)) * 100) / 100;
          }
          setHourly(buckets);
        } else {
          setHourly([]);
        }
      } catch (e) {
        if (!cancelled)
          setOvError(e instanceof Error ? e.message : 'Failed to load');
      } finally {
        if (!cancelled) setOvLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [tab, from, to, isSingleDay]);

  // ── Load products ───────────────────────────────────────────────────────────

  useEffect(() => {
    if (tab !== 'products') return;
    let cancelled = false;
    setProdLoading(true);
    setProdError(null);

    void (async () => {
      try {
        const data = await fetchProductSalesReport(productDate);
        if (!cancelled) setProducts(data);
      } catch (e) {
        if (!cancelled) setProdError(e instanceof Error ? e.message : 'Failed to load');
      } finally {
        if (!cancelled) setProdLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [tab, productDate]);

  // ── Load GST ────────────────────────────────────────────────────────────────

  useEffect(() => {
    if (tab !== 'gst') return;
    let cancelled = false;
    setGstLoading(true);
    setGstError(null);

    void (async () => {
      try {
        const data = await fetchGSTReport(from, to);
        if (!cancelled) setGst(data);
      } catch (e) {
        if (!cancelled) setGstError(e instanceof Error ? e.message : 'Failed to load');
      } finally {
        if (!cancelled) setGstLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [tab, from, to]);

  // ── Load expenses ───────────────────────────────────────────────────────────

  useEffect(() => {
    if (tab !== 'expenses') return;
    let cancelled = false;
    setPnlLoading(true);
    setPnlError(null);

    void (async () => {
      try {
        const [pnlData, { expenses: list }] = await Promise.all([
          fetchExpensePnL(expenseDate),
          apiFetchExpenses(expenseDate),
        ]);
        if (!cancelled) {
          setPnl(pnlData);
          setExpenses(list);
        }
      } catch (e) {
        if (e instanceof ApiError && e.status === 403) {
          if (!cancelled) setExpFeature(false);
        } else if (!cancelled) {
          setPnlError(e instanceof Error ? e.message : 'Failed to load');
        }
      } finally {
        if (!cancelled) setPnlLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [tab, expenseDate]);

  // ── Load modifiers ──────────────────────────────────────────────────────────

  useEffect(() => {
    if (tab !== 'modifiers') return;
    let cancelled = false;
    setModLoading(true);
    setModError(null);

    void (async () => {
      try {
        const data = await fetchModifierReport(from, to);
        if (!cancelled) setModifiers(data);
      } catch (e) {
        if (!cancelled) setModError(e instanceof Error ? e.message : 'Failed to load');
      } finally {
        if (!cancelled) setModLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [tab, from, to]);

  // ── Load food cost ──────────────────────────────────────────────────────────

  useEffect(() => {
    if (tab !== 'foodcost') return;
    let cancelled = false;
    setFcLoading(true);
    setFcError(null);

    void (async () => {
      try {
        const [dash, menu, trend] = await Promise.all([
          fetchFinanceDashboard(from, to),
          fetchMenuProfitability({ from, to, sort: menuSort, dir: 'desc', limit: 50 }),
          fetchCogsTrend(from, to, days <= 31 ? 'day' : days <= 90 ? 'week' : 'month'),
        ]);
        if (cancelled) return;
        setFinDash(dash);
        setMenuProfit(menu);
        setCogsTrend(trend);
      } catch (e) {
        if (!cancelled) setFcError(e instanceof Error ? e.message : 'Failed to load');
      } finally {
        if (!cancelled) setFcLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [tab, from, to, days, menuSort]);

  // ── Load gift voucher report ─────────────────────────────────────────────────

  useEffect(() => {
    if (tab !== 'giftvouchers') return;
    let cancelled = false;
    setGvRptLoading(true);
    setGvRptError(null);

    void (async () => {
      try {
        const data = await fetchGiftVoucherReport(from, to);
        if (!cancelled) setGvReport(data);
      } catch (e) {
        if (!cancelled) setGvRptError(e instanceof Error ? e.message : 'Failed to load');
      } finally {
        if (!cancelled) setGvRptLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [tab, from, to]);

  // ── Load coupon report ───────────────────────────────────────────────────────

  useEffect(() => {
    if (tab !== 'coupons') return;
    let cancelled = false;
    setCouponLoading(true);
    setCouponError(null);

    void (async () => {
      try {
        const data = await fetchCouponReport(from, to);
        if (!cancelled) setCouponReport(data);
      } catch (e) {
        if (!cancelled) setCouponError(e instanceof Error ? e.message : 'Failed to load');
      } finally {
        if (!cancelled) setCouponLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [tab, from, to]);

  // ── Load vendor / procurement report ────────────────────────────────────────

  useEffect(() => {
    if (tab !== 'vendor') return;
    let cancelled = false;
    setVendorLoading(true);
    setVendorError(null);

    void (async () => {
      try {
        const data = await fetchVendorProcurementReport(from, to);
        if (!cancelled) setVendorReport(data);
      } catch (e) {
        if (!cancelled) setVendorError(e instanceof Error ? e.message : 'Failed to load');
      } finally {
        if (!cancelled) setVendorLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [tab, from, to]);

  // ── Expense create / delete ─────────────────────────────────────────────────

  const reloadExpenses = useCallback(async (date: string) => {
    const [pnlData, { expenses: list }] = await Promise.all([
      fetchExpensePnL(date),
      apiFetchExpenses(date),
    ]);
    setPnl(pnlData);
    setExpenses(list);
  }, []);

  const handleCreateExpense = useCallback(async () => {
    if (!expForm.description.trim() || !expForm.amount) return;
    setExpSaving(true);
    try {
      await apiCreateExpense({
        description: expForm.description.trim(),
        amount:      parseFloat(expForm.amount),
        category:    expForm.category,
        date:        expenseDate,
        notes:       expForm.notes.trim(),
      });
      setShowExpModal(false);
      setExpForm({ description: '', amount: '', category: 'other', notes: '' });
      await reloadExpenses(expenseDate);
    } catch { /* silent — user can retry */ } finally {
      setExpSaving(false);
    }
  }, [expForm, expenseDate, reloadExpenses]);

  const handleDeleteExpense = useCallback(async (id: string) => {
    if (!confirm('Delete this expense?')) return;
    setExpDeleting(id);
    try {
      await apiDeleteExpense(id);
      await reloadExpenses(expenseDate);
    } catch { /* silent */ } finally {
      setExpDeleting(null);
    }
  }, [expenseDate, reloadExpenses]);

  const handleUpdateExpense = useCallback(async (id: string) => {
    if (!expForm.description.trim() || !expForm.amount) return;
    setExpUpdating(true);
    try {
      await apiUpdateExpense(id, {
        description: expForm.description.trim(),
        amount:      parseFloat(expForm.amount),
        category:    expForm.category,
        notes:       expForm.notes.trim(),
      });
      setShowExpModal(false);
      setExpEditId(null);
      setExpForm({ description: '', amount: '', category: 'other', notes: '' });
      await reloadExpenses(expenseDate);
    } catch { /* silent */ } finally {
      setExpUpdating(false);
    }
  }, [expForm, expenseDate, reloadExpenses]);

  // ── CSV exports ─────────────────────────────────────────────────────────────

  const exportSalesCSV = useCallback(() => {
    if (!sales) return;
    const pb = sales.paymentBreakdown;
    downloadCSV(`sales-${from}-${to}.csv`, [
      'Period', 'Sales', 'Orders', 'Tax', 'Discount',
      'Cash', 'UPI', 'UPI Intent', 'UPI QR', 'UPI Collect', 'Card', 'Split (not itemised)', 'Refunds', 'Parcel Orders', 'Parcel Revenue',
    ], [[
      [isSingleDay ? from : `${from} to ${to}`,
       sales.totalSales, sales.totalOrders, sales.totalTax, sales.totalDiscount,
       pb.cash, pb.upi, pb.upi_intent ?? 0, pb.upi_qr ?? 0, pb.upi_collect ?? 0, pb.card, pb.split, sales.totalRefunds ?? 0,
       sales.parcelOrders, sales.parcelRevenue],
    ]]);
  }, [sales, from, to, isSingleDay]);

  const exportProductsCSV = useCallback(() => {
    if (!products) return;
    downloadCSV(`products-${productDate}.csv`,
      ['Product', 'Quantity', 'Revenue'],
      [products.products.map(p => [p.productName, p.totalQuantity, p.totalRevenue])],
    );
  }, [products, productDate]);

  const exportGSTCSV = useCallback(() => {
    if (!gst) return;
    downloadCSV(`gst-${from}-${to}.csv`,
      ['Tax %', 'Taxable Value', 'CGST', 'SGST', 'Total Tax', 'Total Value', 'Items'],
      [[
        ...gst.rows.map(r => [r.taxPercent, r.taxableValue, r.cgst, r.sgst, r.totalTax, r.totalValue, r.totalItems]),
        ['TOTAL', gst.totalTaxableValue, gst.totalCGST, gst.totalSGST, gst.totalTax, gst.totalValue, ''],
      ]],
    );
  }, [gst, from, to]);

  const exportTallyCSV = useCallback(async () => {
    setExpTally(true);
    try {
      const data = await fetchTallyReport(from, to);
      downloadCSV(`tally-${from}-${to}.csv`,
        ['Date', 'Voucher No', 'Party', 'Payment Mode', 'Subtotal', 'CGST', 'SGST', 'Discount', 'Grand Total', 'Narration'],
        [data.rows.map(r => [r.date, r.voucherNo, r.party, r.paymentMode, r.subtotal, r.cgst, r.sgst, r.discount, r.grandTotal, r.narration])],
      );
    } catch { /* silent */ } finally { setExpTally(false); }
  }, [from, to]);

  const exportGSTR1 = useCallback(async () => {
    setExpGSTR(true);
    setGstr1Result(null);
    try {
      const { file, notes } = await fetchGSTR1(from, to);
      if (!file.gstin) {
        setGstr1Result({ error: 'Add your GSTIN in Settings → Legal before exporting GSTR-1.', notes: [] });
      } else if (file.b2cs.length === 0 && file.hsn.hsn_b2c.length === 0) {
        setGstr1Result({ error: 'No file was made: there are no sales to report for these dates.', notes });
      } else {
        const name = `GSTR1_${file.gstin}_${file.fp}.json`;
        downloadJSON(name, file);
        setGstr1Result({ file: name, notes });
      }
    } catch (e) {
      setGstr1Result({ error: e instanceof Error ? e.message : 'Could not export GSTR-1. Try again.', notes: [] });
    } finally { setExpGSTR(false); }
  }, [from, to]);

  // The result belongs to the dates it was made for.
  useEffect(() => { setGstr1Result(null); }, [from, to]);

  const exportExpensesCSV = useCallback(() => {
    if (!pnl) return;
    downloadCSV(`expenses-${expenseDate}.csv`,
      ['Category', 'Count', 'Total Amount'],
      [pnl.breakdown.map(b => [b._id, b.count, b.total])],
    );
  }, [pnl, expenseDate]);

  const exportModifiersCSV = useCallback(() => {
    if (!modifiers) return;
    downloadCSV(`modifiers-${from}-${to}.csv`,
      ['Modifier Option', 'Group', 'Qty Sold', 'Revenue', 'Orders'],
      [modifiers.topModifiers.map(m => [
        m.optionName,
        m.groupName ?? '',
        m.totalQty,
        m.totalRevenue,
        m.orderCount,
      ])],
    );
  }, [modifiers, from, to]);

  const exportFoodCostCSV = useCallback(() => {
    if (!menuProfit) return;
    downloadCSV(`food-cost-${from}-${to}.csv`,
      ['Product', 'Qty Sold', 'Revenue', 'COGS', 'Gross Profit', 'Margin %', 'Avg Selling Price', 'Avg Recipe Cost'],
      [menuProfit.items.map(i => [
        i.productName,
        i.qtySold,
        i.revenue,
        i.totalCOGS,
        i.grossProfit,
        i.marginPct,
        i.avgSellingPrice,
        i.avgRecipeCostPerUnit,
      ])],
    );
  }, [menuProfit, from, to]);

  const exportGiftVouchersCSV = useCallback(() => {
    if (!gvReport) return;
    downloadCSV(`gift-vouchers-${from}-${to}.csv`,
      ['Type', 'Count', 'Amount'],
      [[
        ['Issued',   gvReport.issued.count,   gvReport.issued.amount],
        ['Redeemed', gvReport.redeemed.count, gvReport.redeemed.amount],
        ['Restored', gvReport.restored.count, gvReport.restored.amount],
        ['Expired',  gvReport.expired.count,  gvReport.expired.amount],
        ['Outstanding Balance', gvReport.outstanding.activeVouchers, gvReport.outstanding.balance],
      ]],
    );
  }, [gvReport, from, to]);

  const exportCouponsCSV = useCallback(() => {
    if (!couponReport) return;
    downloadCSV(`coupons-${from}-${to}.csv`,
      ['Coupon Code', 'Uses', 'Total Discount'],
      [couponReport.rows.map(r => [r.couponCode, r.usageCount, r.totalDiscount])],
    );
  }, [couponReport, from, to]);

  const exportVendorCSV = useCallback(() => {
    if (!vendorReport) return;
    downloadCSV(`vendor-procurement-${from}-${to}.csv`,
      ['Category', 'Count', 'Amount'],
      [[
        ['Purchase Orders', vendorReport.purchaseOrders.count, vendorReport.purchaseOrders.totalValue],
        ['GRNs Received',  vendorReport.grns.count,           vendorReport.grns.totalValue],
        ['Vendor Payments', vendorReport.vendorPayments.count, vendorReport.vendorPayments.totalAmount],
        ['Vendor Returns',  vendorReport.vendorReturns.count,  vendorReport.vendorReturns.totalValue],
        ['Outstanding (all vendors)', vendorReport.outstanding.vendorCount, vendorReport.outstanding.totalOutstanding],
      ]],
    );
  }, [vendorReport, from, to]);

  // ── Current tab CSV handler ─────────────────────────────────────────────────

  const handleCSV = () => {
    if (tab === 'overview')      exportSalesCSV();
    if (tab === 'products')      exportProductsCSV();
    if (tab === 'gst')           exportGSTCSV();
    if (tab === 'expenses')      exportExpensesCSV();
    if (tab === 'modifiers')     exportModifiersCSV();
    if (tab === 'foodcost')      exportFoodCostCSV();
    if (tab === 'giftvouchers')  exportGiftVouchersCSV();
    if (tab === 'coupons')       exportCouponsCSV();
    if (tab === 'vendor')        exportVendorCSV();
    if (tab === 'cancelled' || tab === 'delivery') tabCsv.current?.();
  };

  // ── Hourly chart data (trim to 7–22) ────────────────────────────────────────

  const hourlyChartData = useMemo(() => {
    if (!isSingleDay || hourly.length === 0) return [];
    return hourly
      .slice(7, 23)
      .map(b => ({ label: `${b.hour > 12 ? b.hour - 12 : b.hour}${b.hour >= 12 ? 'p' : 'a'}`, value: b.revenue }));
  }, [hourly, isSingleDay]);

  // ── Tabs config ─────────────────────────────────────────────────────────────

  const TABS: Array<{ id: Tab; label: string; icon: React.ReactNode }> = [
    { id: 'overview',     label: 'Overview',     icon: <BarChart2 size={12} />    },
    { id: 'products',     label: 'Products',     icon: <Package size={12} />      },
    { id: 'gst',          label: 'GST / Tax',    icon: <FileText size={12} />     },
    { id: 'expenses',     label: 'Expenses',     icon: <TrendingDown size={12} /> },
    { id: 'modifiers',    label: 'Modifiers',    icon: <Layers size={12} />       },
    { id: 'foodcost',     label: 'Food Cost',    icon: <RefreshCw size={12} />    },
    { id: 'giftvouchers', label: 'Gift Vouchers', icon: <Gift size={12} />        },
    { id: 'coupons',      label: 'Coupons',      icon: <Tag size={12} />          },
    { id: 'vendor',       label: 'Procurement',  icon: <Truck size={12} />        },
    { id: 'cancelled',    label: 'Cancelled Orders', icon: <X size={12} />        },
    ...(aggregatorOn ? [{ id: 'delivery' as Tab, label: 'Delivery Apps', icon: <Bike size={12} /> }] : []),
  ];

  const PRESETS: Array<{ id: DatePreset; label: string }> = [
    { id: 'today',     label: 'Today'      },
    { id: 'yesterday', label: 'Yesterday'  },
    { id: 'week',      label: 'This Week'  },
    { id: 'last_week', label: 'Last Week'  },
    { id: 'month',     label: 'This Month' },
    { id: 'last_month',label: 'Last Month' },
    { id: 'custom',    label: 'Custom'     },
  ];

  // ── Render ───────────────────────────────────────────────────────────────────

  return (
    <div data-print-expand className="flex h-full flex-col">
      {/* ── Top bar ── */}
      <div className="shrink-0 border-b border-border bg-canvas">
        {/* Tab row + actions */}
        <div className="flex items-center border-b border-border overflow-x-auto">
          <div className="flex shrink-0 items-center pl-5">
            {TABS.map(t => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-4 py-3 text-xs font-semibold transition-colors ${
                  tab === t.id
                    ? 'border-brand text-brand'
                    : 'border-transparent text-ink/40 hover:text-ink'
                }`}
              >
                {t.icon}
                {t.label}
              </button>
            ))}
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-2 px-5 py-2">
            <button
              onClick={handleCSV}
              className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs text-ink/50 hover:bg-ink/5 hover:text-ink"
            >
              <Download size={12} />
              CSV
            </button>
            <button
              onClick={() => window.print()}
              className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs text-ink/50 hover:bg-ink/5 hover:text-ink"
            >
              <Printer size={12} />
              Print / PDF
            </button>
          </div>
        </div>

        {/* Date range bar — shown for all range-based tabs */}
        {(tab === 'overview' || tab === 'gst' || tab === 'modifiers' || tab === 'foodcost' || tab === 'giftvouchers' || tab === 'coupons' || tab === 'vendor' || tab === 'cancelled' || tab === 'delivery') && (
          <div className="flex flex-wrap items-center gap-1.5 px-4 py-2.5">
            {PRESETS.map(p => (
              <button
                key={p.id}
                onClick={() => setPreset(p.id)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                  preset === p.id
                    ? 'bg-brand text-white'
                    : 'bg-ink/5 text-ink/50 hover:bg-ink/10'
                }`}
              >
                {p.label}
              </button>
            ))}
            {preset === 'custom' && (
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={customFrom}
                  onChange={e => setCustomFrom(e.target.value)}
                  className="h-7 rounded-lg border border-border bg-mist px-2 text-xs text-ink outline-none focus:border-brand/50 focus:ring-1 focus:ring-brand/20"
                />
                <span className="text-xs text-ink/30">—</span>
                <input
                  type="date"
                  value={customTo}
                  min={customFrom}
                  onChange={e => setCustomTo(e.target.value)}
                  className="h-7 rounded-lg border border-border bg-mist px-2 text-xs text-ink outline-none focus:border-brand/50 focus:ring-1 focus:ring-brand/20"
                />
              </div>
            )}
            {preset !== 'custom' && (
              <span className="ml-2 text-xs text-ink/30">
                {isSingleDay
                  ? fmtDisplayDate(from)
                  : `${fmtDisplayDate(from)} – ${fmtDisplayDate(to)} (${days + 1}d)`}
              </span>
            )}
          </div>
        )}
      </div>

      {/* ── Content ── */}
      {/* P4-RPT-10: printed in full, not cut at the screen height */}
      <div data-print-expand className="flex-1 overflow-y-auto bg-mist">

        {/* ════════════════ OVERVIEW TAB ════════════════ */}
        {tab === 'overview' && (
          <div className="p-5 space-y-5">
            {overviewError && (
              <div className="rounded-lg border border-brand/20 bg-brand/10 px-4 py-3 text-sm text-brand">
                {overviewError}
              </div>
            )}

            {overviewLoading ? (
              <div className="flex items-center justify-center py-20">
                <Spinner size="lg" />
              </div>
            ) : sales ? (
              <>
                {/* KPI row */}
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                  <KPICard
                    label="Total Sales"
                    value={fmtCur(sales.totalSales, sym)}
                    sub={sales.totalRefunds
                      ? `${sales.totalOrders} orders · ${fmtCur(sales.totalRefunds, sym)} refunded`
                      : `${sales.totalOrders} orders`}
                    accent
                    stripe="border-l-brand"
                  />
                  <KPICard
                    label="Tax Collected"
                    value={fmtCur(sales.totalTax, sym)}
                    sub="GST total"
                    stripe="border-l-blue-500"
                  />
                  <KPICard
                    label="Discounts"
                    value={fmtCur(sales.totalDiscount, sym)}
                    sub="Total given"
                    stripe="border-l-purple-500"
                  />
                  <KPICard
                    label="Avg Order"
                    value={
                      sales.totalOrders > 0
                        ? fmtCur(Math.round((sales.totalSales / sales.totalOrders) * 100) / 100, sym)
                        : `${sym}0`
                    }
                    sub={`${sales.parcelOrders} parcels`}
                    stripe="border-l-green-500"
                  />
                  {(sales.cancelledOrders ?? 0) > 0 && (
                    <KPICard
                      label="Cancelled"
                      value={String(sales.cancelledOrders)}
                      sub="orders voided"
                      stripe="border-l-red-500"
                    />
                  )}
                </div>

                {/* Payment breakdown + Source breakdown */}
                <div className="grid gap-5 lg:grid-cols-2">
                  <Card>
                    <SectionHead title="Payment Breakdown" />
                    <HorizBars
                      sym={sym}
                      data={[
                        { label: 'Cash',       value: sales.paymentBreakdown.cash  },
                        { label: 'UPI',        value: sales.paymentBreakdown.upi   },
                        ...(sales.paymentBreakdown.upi_intent  ? [{ label: 'UPI Intent',  value: sales.paymentBreakdown.upi_intent  }] : []),
                        ...(sales.paymentBreakdown.upi_qr      ? [{ label: 'UPI QR',      value: sales.paymentBreakdown.upi_qr      }] : []),
                        ...(sales.paymentBreakdown.upi_collect  ? [{ label: 'UPI Collect', value: sales.paymentBreakdown.upi_collect  }] : []),
                        { label: 'Card',       value: sales.paymentBreakdown.card  },
                        // Split bills are counted under Cash/UPI/Card when their parts are known;
                        // this row is only split bills settled per guest or table.
                        ...(sales.paymentBreakdown.split ? [{ label: 'Split (not itemised)', value: sales.paymentBreakdown.split }] : []),
                      ]}
                    />
                  </Card>

                  <Card>
                    <SectionHead title="Order Source" />
                    <HorizBars
                      sym={sym}
                      data={Object.entries(sales.sourceBreakdown)
                        .map(([key, val]) => ({
                          label: key === 'dine-in' ? 'Dine-In' : key,
                          value: typeof val === 'object' ? val.revenue : (val as number),
                        }))
                        .filter(d => d.value > 0)
                        .sort((a, b) => b.value - a.value)}
                    />
                  </Card>
                </div>

                {/* Hourly chart — single day only */}
                {isSingleDay && hourlyChartData.length > 0 && (
                  <Card>
                    <SectionHead title="Hourly Sales (7 am – 10 pm)" />
                    <VertBars data={hourlyChartData} sym={sym} height={140} />
                  </Card>
                )}

                {/* Parcel summary */}
                {sales.parcelOrders > 0 && (
                  <Card>
                    <SectionHead title="Parcel Orders" />
                    <div className="flex gap-8">
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-ink/40">Orders</p>
                        <p className="mt-0.5 text-xl font-bold tabular-nums text-ink">
                          {sales.parcelOrders}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-ink/40">Revenue</p>
                        <p className="mt-0.5 text-xl font-bold tabular-nums text-ink">
                          {fmtCur(sales.parcelRevenue, sym)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-ink/40">% of Total</p>
                        <p className="mt-0.5 text-xl font-bold tabular-nums text-ink">
                          {sales.totalSales > 0
                            ? `${Math.round((sales.parcelRevenue / sales.totalSales) * 100)}%`
                            : '—'}
                        </p>
                      </div>
                    </div>
                  </Card>
                )}

                {/* Gift voucher liability (snapshot — all active vouchers, not date-filtered) */}
                {gvStats && (
                  <Card>
                    <SectionHead title="Gift Voucher Liability" />
                    <div className="flex flex-wrap gap-8">
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-ink/40">Outstanding Balance</p>
                        <p className="mt-0.5 text-xl font-bold tabular-nums text-brand">
                          {fmtCur(gvStats.outstandingLiability, sym)}
                        </p>
                        <p className="text-[10px] text-ink/30">{gvStats.active} active vouchers</p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-ink/40">Issued (All-time)</p>
                        <p className="mt-0.5 text-xl font-bold tabular-nums text-ink">
                          {fmtCur(gvStats.totalIssuedValue, sym)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-ink/40">Redeemed (All-time)</p>
                        <p className="mt-0.5 text-xl font-bold tabular-nums text-ink">
                          {fmtCur(gvStats.totalRedeemedValue, sym)}
                        </p>
                      </div>
                      {gvStats.totalRestoredValue > 0 && (
                        <div>
                          <p className="text-[10px] uppercase tracking-wider text-ink/40">Restored (Refunds)</p>
                          <p className="mt-0.5 text-xl font-bold tabular-nums text-ink">
                            {fmtCur(gvStats.totalRestoredValue, sym)}
                          </p>
                        </div>
                      )}
                    </div>
                  </Card>
                )}
              </>
            ) : null}
          </div>
        )}

        {/* ════════════════ PRODUCTS TAB ════════════════ */}
        {tab === 'products' && (
          <div className="p-5 space-y-5">
            {/* Date picker */}
            <div className="flex items-center gap-3">
              <span className="text-xs text-ink/50">Date</span>
              <input
                type="date"
                value={productDate}
                onChange={e => setProductDate(e.target.value)}
                className="h-8 rounded-lg border border-border bg-canvas px-3 text-xs text-ink outline-none focus:border-brand/50 focus:ring-1 focus:ring-brand/20"
              />
              <button
                onClick={() => setProductDate(todayStr())}
                className="rounded-lg border border-border px-3 py-1.5 text-xs text-ink/50 hover:bg-ink/5"
              >
                Today
              </button>
              {prodLoading && <Spinner size="sm" />}
            </div>

            {prodError && (
              <div className="rounded-lg border border-brand/20 bg-brand/10 px-4 py-3 text-sm text-brand">
                {prodError}
              </div>
            )}

            {prodLoading && !products ? (
              <div className="flex items-center justify-center py-20"><Spinner size="lg" /></div>
            ) : products ? (
              <>
                {/* Mini bar chart of top 10 */}
                {products.products.length > 0 && (
                  <Card>
                    <SectionHead title="Top 10 by Revenue" />
                    <VertBars
                      height={140}
                      sym={sym}
                      data={products.products.slice(0, 10).map(p => ({
                        label: p.productName.split(' ')[0] ?? p.productName,
                        value: p.totalRevenue,
                      }))}
                    />
                  </Card>
                )}

                {/* Full table */}
                <Card className="overflow-hidden !p-0">
                  <div className="flex items-center justify-between border-b border-border px-5 py-3">
                    <h3 className="text-sm font-semibold text-ink">
                      Top Products — {fmtDisplayDate(productDate)}
                    </h3>
                    <span className="text-xs text-ink/40">
                      {products.products.length} items
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-sm">
                      <thead>
                        <tr className="bg-mist">
                          <th className="px-5 py-2 text-left text-[10px] font-semibold uppercase tracking-wide text-ink/40">#</th>
                          <th className="px-5 py-2 text-left text-[10px] font-semibold uppercase tracking-wide text-ink/40">Product</th>
                          <th className="px-5 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-ink/40">Qty</th>
                          <th className="px-5 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-ink/40">Revenue</th>
                          <th className="px-5 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-ink/40">% Share</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {products.products.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-5 py-8 text-center text-xs text-ink/30">
                              No orders on this date
                            </td>
                          </tr>
                        ) : (() => {
                          const totalRevenue = products.products.reduce((s, p) => s + p.totalRevenue, 0);
                          return products.products.map((p, i) => (
                            <tr key={p.productName} className="hover:bg-mist">
                              <td className="px-5 py-2.5 text-xs tabular-nums text-ink/30">{i + 1}</td>
                              <td className="px-5 py-2.5 text-sm text-ink">{p.productName}</td>
                              <td className="px-5 py-2.5 text-right text-sm tabular-nums text-ink">{p.totalQuantity}</td>
                              <td className="px-5 py-2.5 text-right text-sm font-semibold tabular-nums text-ink">
                                {fmtCur(p.totalRevenue, sym)}
                              </td>
                              <td className="px-5 py-2.5 text-right text-xs tabular-nums text-ink/40">
                                {totalRevenue > 0 ? `${Math.round((p.totalRevenue / totalRevenue) * 100)}%` : '—'}
                              </td>
                            </tr>
                          ));
                        })()}
                      </tbody>
                    </table>
                  </div>
                </Card>
              </>
            ) : null}
          </div>
        )}

        {/* ════════════════ GST / TAX TAB ════════════════ */}
        {tab === 'gst' && (
          <div className="p-5 space-y-5">
            {gstError && (
              <div className="rounded-lg border border-brand/20 bg-brand/10 px-4 py-3 text-sm text-brand">
                {gstError}
              </div>
            )}

            {gstLoading ? (
              <div className="flex items-center justify-center py-20"><Spinner size="lg" /></div>
            ) : gst ? (
              <>
                {/* Summary KPIs */}
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                  <KPICard label="Taxable Value"  value={fmtCur(gst.totalTaxableValue, sym)} />
                  <KPICard label="Total CGST"     value={fmtCur(gst.totalCGST, sym)} />
                  <KPICard label="Total SGST"     value={fmtCur(gst.totalSGST, sym)} />
                  <KPICard label="Total Tax"      value={fmtCur(gst.totalTax, sym)} accent />
                </div>

                {gstr1Result && (
                  <div
                    role="status"
                    className={`rounded-lg border px-4 py-3 text-sm ${gstr1Result.error ? 'border-brand/20 bg-brand/10 text-brand' : 'border-border bg-mist text-ink'}`}
                  >
                    <p className="font-semibold">{gstr1Result.error ?? `Downloaded ${gstr1Result.file}`}</p>
                    {gstr1Result.notes.length > 0 && (
                      <>
                        <p className="mt-2 text-ink/70">Check these with your accountant before filing:</p>
                        <ul className="mt-1 list-disc space-y-1 pl-5 text-ink/70">
                          {gstr1Result.notes.map(n => <li key={n}>{n}</li>)}
                        </ul>
                      </>
                    )}
                  </div>
                )}

                {/* Rate-wise table */}
                <Card className="overflow-hidden !p-0">
                  <div className="flex items-center justify-between border-b border-border px-5 py-3">
                    <h3 className="text-sm font-semibold text-ink">
                      Rate-wise GST Breakup
                    </h3>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={exportGSTCSV}
                        className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs text-ink/50 hover:bg-ink/5"
                      >
                        <Download size={11} />
                        GST CSV
                      </button>
                      <button
                        onClick={() => void exportTallyCSV()}
                        disabled={exportingTally}
                        className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs text-ink/50 hover:bg-ink/5 disabled:opacity-40"
                      >
                        {exportingTally ? <RefreshCw size={11} className="animate-spin" /> : <Download size={11} />}
                        Tally CSV
                      </button>
                      <button
                        onClick={() => void exportGSTR1()}
                        disabled={exportingGSTR || days > 91}
                        title={days > 91 ? 'GSTR-1 export is limited to 92 days' : undefined}
                        className="flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand/90 disabled:opacity-40"
                      >
                        {exportingGSTR ? <RefreshCw size={11} className="animate-spin" /> : <Download size={11} />}
                        GSTR-1 JSON
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-sm">
                      <thead>
                        <tr className="bg-mist">
                          {['Tax %', 'Taxable Value', 'CGST', 'SGST', 'Total Tax', 'Total Value', 'Items'].map(h => (
                            <th key={h} className="px-5 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-ink/40 first:text-left">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {gst.rows.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="px-5 py-8 text-center text-xs text-ink/30">
                              No taxable orders in this period
                            </td>
                          </tr>
                        ) : (
                          <>
                            {gst.rows.map(r => (
                              <tr key={r.taxPercent} className="hover:bg-mist">
                                <td className="px-5 py-2.5 text-sm text-ink">{r.taxPercent}%</td>
                                <td className="px-5 py-2.5 text-right tabular-nums">{fmtCur(r.taxableValue, sym)}</td>
                                <td className="px-5 py-2.5 text-right tabular-nums">{fmtCur(r.cgst, sym)}</td>
                                <td className="px-5 py-2.5 text-right tabular-nums">{fmtCur(r.sgst, sym)}</td>
                                <td className="px-5 py-2.5 text-right tabular-nums">{fmtCur(r.totalTax, sym)}</td>
                                <td className="px-5 py-2.5 text-right tabular-nums">{fmtCur(r.totalValue, sym)}</td>
                                <td className="px-5 py-2.5 text-right tabular-nums text-ink/60">{r.totalItems}</td>
                              </tr>
                            ))}
                            <tr className="border-t-2 border-border bg-mist font-semibold">
                              <td className="px-5 py-2.5 text-sm text-ink">Total</td>
                              <td className="px-5 py-2.5 text-right tabular-nums">{fmtCur(gst.totalTaxableValue, sym)}</td>
                              <td className="px-5 py-2.5 text-right tabular-nums">{fmtCur(gst.totalCGST, sym)}</td>
                              <td className="px-5 py-2.5 text-right tabular-nums">{fmtCur(gst.totalSGST, sym)}</td>
                              <td className="px-5 py-2.5 text-right tabular-nums text-brand">{fmtCur(gst.totalTax, sym)}</td>
                              <td className="px-5 py-2.5 text-right tabular-nums">{fmtCur(gst.totalValue, sym)}</td>
                              <td className="px-5 py-2.5" />
                            </tr>
                          </>
                        )}
                      </tbody>
                    </table>
                  </div>
                </Card>

                {days > 91 && (
                  <p className="text-xs text-amber-600">
                    GSTR-1 export is limited to 92 days. Narrow the date range to enable it.
                  </p>
                )}
              </>
            ) : null}
          </div>
        )}

        {/* ════════════════ EXPENSES TAB ════════════════ */}
        {tab === 'expenses' && (
          <div className="p-5 space-y-5">
            {!expFeature ? (
              <div className="flex h-48 flex-col items-center justify-center text-center">
                <TrendingDown size={36} className="mb-3 text-ink/10" />
                <p className="text-sm text-ink/40">Expenses feature not enabled</p>
                <p className="mt-1 text-xs text-ink/25">Enable it in hotel settings.</p>
              </div>
            ) : (
              <>
                {/* Date picker */}
                <div className="flex items-center gap-3">
                  <span className="text-xs text-ink/50">Date</span>
                  <input
                    type="date"
                    value={expenseDate}
                    onChange={e => setExpenseDate(e.target.value)}
                    className="h-8 rounded-lg border border-border bg-canvas px-3 text-xs text-ink outline-none focus:border-brand/50 focus:ring-1 focus:ring-brand/20"
                  />
                  <button
                    onClick={() => setExpenseDate(todayStr())}
                    className="rounded-lg border border-border px-3 py-1.5 text-xs text-ink/50 hover:bg-ink/5"
                  >
                    Today
                  </button>
                  {pnlLoading && <Spinner size="sm" />}
                  <button
                    onClick={() => setShowExpModal(true)}
                    className="ml-auto flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand/90"
                  >
                    <Plus size={12} />
                    Add Expense
                  </button>
                </div>

                {pnlError && (
                  <div className="rounded-lg border border-brand/20 bg-brand/10 px-4 py-3 text-sm text-brand">
                    {pnlError}
                  </div>
                )}

                {pnlLoading && !pnl ? (
                  <div className="flex items-center justify-center py-20"><Spinner size="lg" /></div>
                ) : pnl ? (
                  <>
                    {/* P&L KPIs */}
                    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                      <KPICard
                        label="Revenue"
                        value={fmtCur(pnl.revenue, sym)}
                        sub={`${pnl.orders} orders`}
                        accent
                      />
                      <KPICard
                        label="Expenses"
                        value={fmtCur(pnl.expenses, sym)}
                      />
                      <KPICard
                        label="Net Profit"
                        value={fmtCur(pnl.profit, sym)}
                        sub={`${pnl.profitMargin}% margin`}
                      />
                      <KPICard
                        label="Profit Margin"
                        value={`${pnl.profitMargin}%`}
                      />
                    </div>

                    {/* Individual expense log */}
                    {expenses.length > 0 && (
                      <Card className="overflow-hidden !p-0">
                        <div className="flex items-center justify-between border-b border-border px-5 py-3">
                          <h3 className="text-sm font-semibold text-ink">
                            Expense Log — {fmtDisplayDate(expenseDate)}
                          </h3>
                          <span className="text-xs text-ink/40">{expenses.length} entries</span>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full border-collapse text-sm">
                            <thead>
                              <tr className="bg-mist">
                                <th className="px-5 py-2 text-left text-[10px] font-semibold uppercase tracking-wide text-ink/40">Description</th>
                                <th className="px-5 py-2 text-left text-[10px] font-semibold uppercase tracking-wide text-ink/40">Category</th>
                                <th className="px-5 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-ink/40">Amount</th>
                                <th className="px-5 py-2" />
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border">
                              {expenses.map(e => {
                                const cat = EXP_CATEGORIES.find(c => c.id === e.category) ?? EXP_CATEGORIES[5];
                                return (
                                  <tr key={e._id} className="hover:bg-mist">
                                    <td className="px-5 py-2.5">
                                      <p className="font-medium text-ink">{e.description}</p>
                                      {e.notes && <p className="text-xs text-ink/40">{e.notes}</p>}
                                    </td>
                                    <td className="px-5 py-2.5">
                                      <span
                                        className="rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize"
                                        style={{ background: cat.color + '20', color: cat.color }}
                                      >
                                        {cat.label}
                                      </span>
                                    </td>
                                    <td className="px-5 py-2.5 text-right font-semibold tabular-nums text-ink">
                                      {fmtCur(e.amount, sym)}
                                    </td>
                                    <td className="px-5 py-2.5 text-right">
                                      <div className="flex items-center justify-end gap-2">
                                        <button
                                          onClick={() => {
                                            setExpEditId(e._id);
                                            setExpForm({
                                              description: e.description,
                                              amount:      String(e.amount),
                                              category:    e.category,
                                              notes:       e.notes ?? '',
                                            });
                                            setShowExpModal(true);
                                          }}
                                          className="text-ink/30 hover:text-brand"
                                          title="Edit expense"
                                        >
                                          <Pencil size={13} />
                                        </button>
                                        <button
                                          onClick={() => { void handleDeleteExpense(e._id); }}
                                          disabled={expDeleting === e._id}
                                          className="text-ink/30 hover:text-red-500 disabled:opacity-40"
                                          title="Delete expense"
                                        >
                                          <Trash2 size={13} />
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </Card>
                    )}

                    {/* Expense breakdown */}
                    {pnl.breakdown.length > 0 && (
                      <Card className="overflow-hidden !p-0">
                        <div className="flex items-center justify-between border-b border-border px-5 py-3">
                          <h3 className="text-sm font-semibold text-ink">
                            Expense Breakdown — {fmtDisplayDate(expenseDate)}
                          </h3>
                          <button
                            onClick={exportExpensesCSV}
                            className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs text-ink/50 hover:bg-ink/5"
                          >
                            <Download size={11} />
                            CSV
                          </button>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full border-collapse text-sm">
                            <thead>
                              <tr className="bg-mist">
                                <th className="px-5 py-2 text-left text-[10px] font-semibold uppercase tracking-wide text-ink/40">Category</th>
                                <th className="px-5 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-ink/40">Count</th>
                                <th className="px-5 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-ink/40">Total</th>
                                <th className="px-5 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-ink/40">% of Expenses</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border">
                              {pnl.breakdown.map(b => (
                                <tr key={b._id} className="hover:bg-mist">
                                  <td className="px-5 py-2.5 text-sm capitalize text-ink">{b._id}</td>
                                  <td className="px-5 py-2.5 text-right tabular-nums text-ink/60">{b.count}</td>
                                  <td className="px-5 py-2.5 text-right font-semibold tabular-nums text-ink">
                                    {fmtCur(b.total, sym)}
                                  </td>
                                  <td className="px-5 py-2.5 text-right tabular-nums text-ink/40">
                                    {pnl.expenses > 0
                                      ? `${Math.round((b.total / pnl.expenses) * 100)}%`
                                      : '—'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>

                        {/* Horizontal breakdown bars */}
                        <div className="border-t border-border p-5">
                          <HorizBars
                            sym={sym}
                            data={pnl.breakdown.map(b => ({ label: b._id, value: b.total }))}
                          />
                        </div>
                      </Card>
                    )}
                  </>
                ) : null}
              </>
            )}
          </div>
        )}

        {/* ════════════════ MODIFIERS TAB ════════════════ */}
        {tab === 'modifiers' && (
          <div className="p-5 space-y-5">
            {modError && (
              <div className="rounded-lg border border-brand/20 bg-brand/10 px-4 py-3 text-sm text-brand">
                {modError}
              </div>
            )}

            {modLoading ? (
              <div className="flex items-center justify-center py-20">
                <Spinner size="lg" />
              </div>
            ) : modifiers ? (
              <>
                {/* KPI row */}
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                  <KPICard
                    label="Modifier Revenue"
                    value={fmtCur(modifiers.totalModifierRevenue, sym)}
                    sub="From add-ons"
                    accent
                  />
                  <KPICard
                    label="Orders with Add-ons"
                    value={String(modifiers.totalModifierOrders)}
                    sub="Had modifiers"
                  />
                  <KPICard
                    label="Top Modifier Groups"
                    value={String(modifiers.groupRevenue.length)}
                    sub="Active groups"
                  />
                  <KPICard
                    label="Unique Add-ons"
                    value={String(modifiers.topModifiers.length)}
                    sub="Options ordered"
                  />
                </div>

                {/* Top modifiers horizontal bar chart */}
                {modifiers.topModifiers.length > 0 && (
                  <Card>
                    <SectionHead
                      title="Top Modifier Options by Revenue"
                      action={
                        <button
                          onClick={exportModifiersCSV}
                          className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs text-ink/50 hover:bg-ink/5"
                        >
                          <Download size={11} />
                          CSV
                        </button>
                      }
                    />
                    <HorizBars
                      sym={sym}
                      data={modifiers.topModifiers.slice(0, 10).map(m => ({
                        label: m.optionName,
                        value: m.totalRevenue,
                        sub:   `${m.totalQty} sold`,
                      }))}
                    />
                  </Card>
                )}

                {/* Group revenue breakdown */}
                {modifiers.groupRevenue.length > 0 && (
                  <Card>
                    <SectionHead title="Revenue by Modifier Group" />
                    <HorizBars
                      sym={sym}
                      data={modifiers.groupRevenue.map(g => ({
                        label: g.groupName,
                        value: g.totalRevenue,
                        sub:   `${g.totalQty} sold`,
                      }))}
                    />
                  </Card>
                )}

                {/* Full modifier options table */}
                {modifiers.topModifiers.length > 0 && (
                  <Card className="overflow-hidden !p-0">
                    <div className="flex items-center justify-between border-b border-border px-5 py-3">
                      <h3 className="text-sm font-semibold text-ink">
                        Modifier Options — {isSingleDay ? fmtDisplayDate(from) : `${fmtDisplayDate(from)} – ${fmtDisplayDate(to)}`}
                      </h3>
                      <span className="text-xs text-ink/40">
                        {modifiers.topModifiers.length} options
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-sm">
                        <thead>
                          <tr className="bg-mist">
                            <th className="px-5 py-2 text-left text-[10px] font-semibold uppercase tracking-wide text-ink/40">#</th>
                            <th className="px-5 py-2 text-left text-[10px] font-semibold uppercase tracking-wide text-ink/40">Option</th>
                            <th className="px-5 py-2 text-left text-[10px] font-semibold uppercase tracking-wide text-ink/40">Group</th>
                            <th className="px-5 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-ink/40">Qty</th>
                            <th className="px-5 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-ink/40">Orders</th>
                            <th className="px-5 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-ink/40">Revenue</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {modifiers.topModifiers.map((m, i) => (
                            <tr key={`${m.optionId}-${i}`} className="hover:bg-mist">
                              <td className="px-5 py-2.5 text-xs tabular-nums text-ink/30">{i + 1}</td>
                              <td className="px-5 py-2.5 text-sm text-ink">{m.optionName}</td>
                              <td className="px-5 py-2.5 text-sm text-ink/60">{m.groupName}</td>
                              <td className="px-5 py-2.5 text-right text-sm tabular-nums text-ink">{m.totalQty}</td>
                              <td className="px-5 py-2.5 text-right text-sm tabular-nums text-ink/60">{m.orderCount}</td>
                              <td className="px-5 py-2.5 text-right text-sm font-semibold tabular-nums text-ink">
                                {fmtCur(m.totalRevenue, sym)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </Card>
                )}

                {modifiers.topModifiers.length === 0 && (
                  <div className="flex h-48 flex-col items-center justify-center text-center">
                    <Layers size={36} className="mb-3 text-ink/10" />
                    <p className="text-sm text-ink/40">No modifier orders in this period</p>
                    <p className="mt-1 text-xs text-ink/25">Try a wider date range.</p>
                  </div>
                )}
              </>
            ) : null}
          </div>
        )}
        {/* ════════════════ GIFT VOUCHERS TAB ════════════════ */}
        {tab === 'giftvouchers' && (
          <div className="p-5 space-y-5">
            {gvRptError && (
              <div className="rounded-lg border border-brand/20 bg-brand/10 px-4 py-3 text-sm text-brand">
                {gvRptError}
              </div>
            )}

            {gvRptLoading ? (
              <div className="flex items-center justify-center py-20"><Spinner size="lg" /></div>
            ) : gvReport ? (
              <>
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                  <KPICard label="Issued"      value={fmtCur(gvReport.issued.amount, sym)}   sub={`${gvReport.issued.count} vouchers`}   accent />
                  <KPICard label="Redeemed"    value={fmtCur(gvReport.redeemed.amount, sym)} sub={`${gvReport.redeemed.count} redemptions`} />
                  <KPICard label="Restored"    value={fmtCur(gvReport.restored.amount, sym)} sub={`${gvReport.restored.count} events`} />
                  <KPICard label="Expired"     value={fmtCur(gvReport.expired.amount, sym)}  sub={`${gvReport.expired.count} vouchers`} />
                </div>

                <Card>
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-ink/40">Outstanding Liability (live)</p>
                      <p className="mt-1 text-2xl font-bold tabular-nums text-brand">
                        {fmtCur(gvReport.outstanding.balance, sym)}
                      </p>
                      <p className="mt-0.5 text-xs text-ink/40">{gvReport.outstanding.activeVouchers} active vouchers with balance</p>
                    </div>
                    <button
                      onClick={exportGiftVouchersCSV}
                      className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs text-ink/50 hover:bg-ink/5"
                    >
                      <Download size={11} />
                      CSV
                    </button>
                  </div>

                  <HorizBars
                    sym={sym}
                    data={[
                      { label: 'Issued',   value: gvReport.issued.amount   },
                      { label: 'Redeemed', value: gvReport.redeemed.amount },
                      { label: 'Restored', value: gvReport.restored.amount },
                      { label: 'Expired',  value: gvReport.expired.amount  },
                    ]}
                  />
                </Card>
              </>
            ) : null}
          </div>
        )}

        {/* ════════════════ COUPONS TAB ════════════════ */}
        <CancellationsTab active={tab === 'cancelled'} from={from} to={to} sym={sym} csvRef={tabCsv} />
        <DeliveryAppsTab  active={tab === 'delivery'}  from={from} to={to} sym={sym} csvRef={tabCsv} />

        {tab === 'coupons' && (
          <div className="p-5 space-y-5">
            {couponError && (
              <div className="rounded-lg border border-brand/20 bg-brand/10 px-4 py-3 text-sm text-brand">
                {couponError}
              </div>
            )}

            {couponLoading ? (
              <div className="flex items-center justify-center py-20"><Spinner size="lg" /></div>
            ) : couponReport ? (
              <>
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
                  <KPICard label="Total Uses"      value={String(couponReport.totalUsage)}           sub={`${couponReport.uniqueCoupons} unique coupons`} accent />
                  <KPICard label="Total Discount"  value={fmtCur(couponReport.totalDiscount, sym)}   sub="Discount given" />
                  <KPICard label="Avg per Use"     value={couponReport.totalUsage > 0 ? fmtCur(+(couponReport.totalDiscount / couponReport.totalUsage).toFixed(2), sym) : `${sym}0`} />
                </div>

                {couponReport.rows.length > 0 ? (
                  <Card className="overflow-hidden !p-0">
                    <div className="flex items-center justify-between border-b border-border px-5 py-3">
                      <h3 className="text-sm font-semibold text-ink">Top Coupons by Discount</h3>
                      <button
                        onClick={exportCouponsCSV}
                        className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs text-ink/50 hover:bg-ink/5"
                      >
                        <Download size={11} />
                        CSV
                      </button>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-sm">
                        <thead>
                          <tr className="bg-mist">
                            <th className="px-5 py-2 text-left text-[10px] font-semibold uppercase tracking-wide text-ink/40">#</th>
                            <th className="px-5 py-2 text-left text-[10px] font-semibold uppercase tracking-wide text-ink/40">Coupon Code</th>
                            <th className="px-5 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-ink/40">Uses</th>
                            <th className="px-5 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-ink/40">Total Discount</th>
                            <th className="px-5 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-ink/40">Avg Discount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {couponReport.rows.map((r, i) => (
                            <tr key={r.couponCode} className="hover:bg-mist">
                              <td className="px-5 py-2.5 text-xs tabular-nums text-ink/30">{i + 1}</td>
                              <td className="px-5 py-2.5 text-sm font-mono text-ink">{r.couponCode}</td>
                              <td className="px-5 py-2.5 text-right tabular-nums text-ink/70">{r.usageCount}</td>
                              <td className="px-5 py-2.5 text-right font-semibold tabular-nums text-ink">
                                {fmtCur(r.totalDiscount, sym)}
                              </td>
                              <td className="px-5 py-2.5 text-right tabular-nums text-ink/50">
                                {fmtCur(+(r.totalDiscount / r.usageCount).toFixed(2), sym)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </Card>
                ) : (
                  <div className="flex h-48 flex-col items-center justify-center text-center">
                    <Tag size={36} className="mb-3 text-ink/10" />
                    <p className="text-sm text-ink/40">No coupon redemptions in this period</p>
                  </div>
                )}
              </>
            ) : null}
          </div>
        )}

        {/* ════════════════ VENDOR / PROCUREMENT TAB ════════════════ */}
        {tab === 'vendor' && (
          <div className="p-5 space-y-5">
            {vendorError && (
              <div className="rounded-lg border border-brand/20 bg-brand/10 px-4 py-3 text-sm text-brand">
                {vendorError}
              </div>
            )}

            {vendorLoading ? (
              <div className="flex items-center justify-center py-20"><Spinner size="lg" /></div>
            ) : vendorReport ? (
              <>
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                  <KPICard label="POs Raised"       value={String(vendorReport.purchaseOrders.count)} sub={fmtCur(vendorReport.purchaseOrders.totalValue, sym)} accent />
                  <KPICard label="GRNs Received"    value={String(vendorReport.grns.count)}           sub={fmtCur(vendorReport.grns.totalValue, sym)} />
                  <KPICard label="Payments Made"     value={fmtCur(vendorReport.vendorPayments.totalAmount, sym)} sub={`${vendorReport.vendorPayments.count} payments`} />
                  <KPICard label="Returns Completed" value={fmtCur(vendorReport.vendorReturns.totalValue, sym)}  sub={`${vendorReport.vendorReturns.count} returns`} />
                </div>

                <Card>
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-ink/40">Outstanding Payables (live)</p>
                      <p className="mt-1 text-2xl font-bold tabular-nums text-brand">
                        {fmtCur(vendorReport.outstanding.totalOutstanding, sym)}
                      </p>
                      <p className="mt-0.5 text-xs text-ink/40">{vendorReport.outstanding.vendorCount} vendors with balance</p>
                    </div>
                    <button
                      onClick={exportVendorCSV}
                      className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs text-ink/50 hover:bg-ink/5"
                    >
                      <Download size={11} />
                      CSV
                    </button>
                  </div>

                  <HorizBars
                    sym={sym}
                    data={[
                      { label: 'PO Value',   value: vendorReport.purchaseOrders.totalValue  },
                      { label: 'GRN Value',  value: vendorReport.grns.totalValue            },
                      { label: 'Paid',       value: vendorReport.vendorPayments.totalAmount },
                      { label: 'Returned',   value: vendorReport.vendorReturns.totalValue   },
                    ]}
                  />
                </Card>
              </>
            ) : null}
          </div>
        )}

        {/* ════ FOOD COST TAB ════ */}
        {tab === 'foodcost' && (
          <div className="p-5 space-y-5">
            {fcError && (
              <div className="rounded-lg border border-brand/20 bg-brand/10 px-4 py-3 text-sm text-brand">
                {fcError}
              </div>
            )}

            {fcLoading ? (
              <div className="flex items-center justify-center py-20">
                <Spinner size="lg" />
              </div>
            ) : finDash ? (
              <>
                {/* KPI cards */}
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                  <KPICard label="Revenue"         value={fmtCur(finDash.revenue, sym)}      sub={`${finDash.orderCount} orders`} accent />
                  <KPICard label="COGS"             value={fmtCur(finDash.cogs, sym)}         sub={`Food cost ${finDash.foodCostPct}%`} />
                  <KPICard label="Gross Profit"     value={fmtCur(finDash.grossProfit, sym)}  sub={`Margin ${finDash.grossMarginPct}%`} />
                  <KPICard label="Net Profit"       value={fmtCur(finDash.netProfit, sym)}    sub={`Margin ${finDash.netMarginPct}%`} />
                  <KPICard label="Total Expenses"   value={fmtCur(finDash.totalExpenses, sym)} sub="Op-ex" />
                  <KPICard label="Waste Loss"       value={fmtCur(finDash.wasteTotal, sym)}   sub="Recorded waste" />
                  <KPICard label="Food Cost %"      value={`${finDash.foodCostPct}%`}         sub="COGS / Revenue" />
                  <KPICard label="Gross Margin %"   value={`${finDash.grossMarginPct}%`}      sub="Gross Profit / Revenue" />
                </div>

                {/* COGS Trend chart */}
                {cogsTrend.length > 0 && (
                  <Card>
                    <SectionHead title="Revenue vs COGS Trend" />
                    <div className="mb-3 flex items-center gap-4 text-xs text-ink/40">
                      <span className="flex items-center gap-1.5">
                        <span className="inline-block h-2 w-3 rounded-sm bg-brand/70" />
                        Revenue
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="inline-block h-2 w-3 rounded-sm bg-ink/20" />
                        COGS
                      </span>
                    </div>
                    <div className="relative flex items-end gap-px overflow-hidden" style={{ height: 120 }}>
                      {cogsTrend.map((pt, i) => {
                        const maxVal = Math.max(...cogsTrend.map(p => p.revenue), 1);
                        const revPct = Math.max((pt.revenue / maxVal) * 85, pt.revenue > 0 ? 3 : 0);
                        const cogPct = Math.max((pt.cogs / maxVal) * 85, pt.cogs > 0 ? 2 : 0);
                        return (
                          <div
                            key={i}
                            className="group relative flex flex-1 flex-col items-center justify-end"
                            style={{ height: '100%' }}
                            title={`${pt.period}: Rev ${sym}${pt.revenue.toLocaleString('en-IN')} · COGS ${sym}${pt.cogs.toLocaleString('en-IN')} · Margin ${pt.grossMarginPct}%`}
                          >
                            <div className="absolute bottom-5 flex w-full gap-px">
                              <div className="flex-1 rounded-sm bg-brand/70 transition-all group-hover:bg-brand" style={{ height: `${revPct}%` }} />
                              <div className="flex-1 rounded-sm bg-ink/20 transition-all group-hover:bg-ink/30" style={{ height: `${cogPct}%` }} />
                            </div>
                            <span className="mt-1 block w-full truncate text-center text-[8px] text-ink/40">
                              {pt.period.slice(-5)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </Card>
                )}

                {/* Menu profitability table */}
                {menuProfit && menuProfit.items.length > 0 && (
                  <Card className="overflow-hidden !p-0">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3">
                      <h3 className="text-sm font-semibold text-ink">
                        Menu Profitability
                        <span className="ml-2 text-xs font-normal text-ink/40">
                          {menuProfit.total} products · Overall margin {menuProfit.summary.overallMarginPct}%
                        </span>
                      </h3>
                      <div className="flex items-center gap-2">
                        <div className="flex rounded-lg border border-border overflow-hidden text-xs">
                          {(['revenue', 'margin', 'qty'] as const).map(s => (
                            <button
                              key={s}
                              onClick={() => setMenuSort(s)}
                              className={`px-2.5 py-1 font-medium capitalize transition-colors ${
                                menuSort === s ? 'bg-brand text-white' : 'text-ink/50 hover:bg-ink/5'
                              }`}
                            >
                              {s === 'qty' ? 'Qty' : s === 'margin' ? 'Margin' : 'Revenue'}
                            </button>
                          ))}
                        </div>
                        <button
                          onClick={exportFoodCostCSV}
                          className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs text-ink/50 hover:bg-ink/5"
                        >
                          <Download size={11} />
                          CSV
                        </button>
                      </div>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-sm">
                        <thead>
                          <tr className="bg-mist">
                            <th className="px-4 py-2 text-left text-[10px] font-semibold uppercase tracking-wide text-ink/40">#</th>
                            <th className="px-4 py-2 text-left text-[10px] font-semibold uppercase tracking-wide text-ink/40">Product</th>
                            <th className="px-4 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-ink/40">Qty</th>
                            <th className="px-4 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-ink/40">Revenue</th>
                            <th className="px-4 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-ink/40">COGS</th>
                            <th className="px-4 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-ink/40">Gross Profit</th>
                            <th className="px-4 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-ink/40">Margin %</th>
                            <th className="px-4 py-2 text-right text-[10px] font-semibold uppercase tracking-wide text-ink/40">Recipe Cost</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {menuProfit.items.map((item, i) => (
                            <tr key={item.productId} className="hover:bg-mist">
                              <td className="px-4 py-2.5 text-xs tabular-nums text-ink/30">{i + 1}</td>
                              <td className="px-4 py-2.5 text-sm text-ink">{item.productName}</td>
                              <td className="px-4 py-2.5 text-right text-sm tabular-nums text-ink/60">{item.qtySold}</td>
                              <td className="px-4 py-2.5 text-right text-sm tabular-nums text-ink">{fmtCur(item.revenue, sym)}</td>
                              <td className="px-4 py-2.5 text-right text-sm tabular-nums text-ink/60">{fmtCur(item.totalCOGS, sym)}</td>
                              <td className="px-4 py-2.5 text-right text-sm font-semibold tabular-nums text-ink">{fmtCur(item.grossProfit, sym)}</td>
                              <td className="px-4 py-2.5 text-right text-sm tabular-nums">
                                <span className={`font-semibold ${item.marginPct >= 50 ? 'text-green-600' : item.marginPct >= 25 ? 'text-amber-600' : 'text-brand'}`}>
                                  {item.marginPct}%
                                </span>
                              </td>
                              <td className="px-4 py-2.5 text-right text-xs tabular-nums text-ink/50">{fmtCur(item.avgRecipeCostPerUnit, sym)}</td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="border-t-2 border-border bg-mist font-semibold">
                            <td className="px-4 py-2.5" colSpan={3} />
                            <td className="px-4 py-2.5 text-right text-sm tabular-nums text-ink">{fmtCur(menuProfit.summary.totalRevenue, sym)}</td>
                            <td className="px-4 py-2.5 text-right text-sm tabular-nums text-ink/60">{fmtCur(menuProfit.summary.totalCOGS, sym)}</td>
                            <td className="px-4 py-2.5 text-right text-sm tabular-nums text-ink">{fmtCur(menuProfit.summary.totalGrossProfit, sym)}</td>
                            <td className="px-4 py-2.5 text-right text-sm tabular-nums text-ink">{menuProfit.summary.overallMarginPct}%</td>
                            <td />
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </Card>
                )}

                {menuProfit && menuProfit.items.length === 0 && (
                  <div className="flex h-48 flex-col items-center justify-center text-center">
                    <BarChart2 size={36} className="mb-3 text-ink/10" />
                    <p className="text-sm text-ink/40">No sales data with recipe cost in this period</p>
                    <p className="mt-1 text-xs text-ink/25">Set ingredient costs in Ingredients and link them to product recipes.</p>
                  </div>
                )}
              </>
            ) : null}
          </div>
        )}
      </div>

      {/* ════════════════ ADD / EDIT EXPENSE MODAL ════════════════ */}
      {showExpModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="mx-4 w-full max-w-md rounded-xl border border-border bg-canvas p-6 shadow-xl">
            <div className="mb-5 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink">{expEditId ? 'Edit Expense' : 'Add Expense'}</h2>
              <button
                onClick={() => { setShowExpModal(false); setExpEditId(null); setExpForm({ description: '', amount: '', category: 'other', notes: '' }); }}
                className="text-ink/40 hover:text-ink"
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-ink/60">Description *</label>
                <input
                  type="text"
                  value={expForm.description}
                  onChange={e => setExpForm(f => ({ ...f, description: e.target.value }))}
                  placeholder="e.g. Vegetable purchase"
                  className="w-full rounded-lg border border-border bg-mist px-3 py-2 text-sm text-ink outline-none focus:border-brand/50 focus:ring-1 focus:ring-brand/20"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-ink/60">Amount ({sym}) *</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={expForm.amount}
                    onChange={e => setExpForm(f => ({ ...f, amount: e.target.value }))}
                    placeholder="0.00"
                    className="w-full rounded-lg border border-border bg-mist px-3 py-2 text-sm text-ink outline-none focus:border-brand/50 focus:ring-1 focus:ring-brand/20"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-ink/60">Category</label>
                  <select
                    value={expForm.category}
                    onChange={e => setExpForm(f => ({ ...f, category: e.target.value as Expense['category'] }))}
                    className="w-full rounded-lg border border-border bg-mist px-3 py-2 text-sm text-ink outline-none focus:border-brand/50 focus:ring-1 focus:ring-brand/20"
                  >
                    {EXP_CATEGORIES.map(c => (
                      <option key={c.id} value={c.id}>{c.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-ink/60">Notes</label>
                <input
                  type="text"
                  value={expForm.notes}
                  onChange={e => setExpForm(f => ({ ...f, notes: e.target.value }))}
                  placeholder="Optional"
                  className="w-full rounded-lg border border-border bg-mist px-3 py-2 text-sm text-ink outline-none focus:border-brand/50 focus:ring-1 focus:ring-brand/20"
                />
              </div>
            </div>

            <div className="mt-6 flex gap-2">
              <button
                onClick={() => { setShowExpModal(false); setExpEditId(null); setExpForm({ description: '', amount: '', category: 'other', notes: '' }); }}
                className="flex-1 rounded-lg border border-border py-2 text-sm text-ink/50 hover:bg-mist"
              >
                Cancel
              </button>
              <button
                onClick={() => { void (expEditId ? handleUpdateExpense(expEditId) : handleCreateExpense()); }}
                disabled={(expEditId ? expUpdating : expSaving) || !expForm.description.trim() || !expForm.amount}
                className="flex-1 rounded-lg bg-brand py-2 text-sm font-semibold text-white hover:bg-brand/90 disabled:opacity-40"
              >
                {expEditId ? (expUpdating ? 'Saving…' : 'Save Changes') : (expSaving ? 'Saving…' : 'Add Expense')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
