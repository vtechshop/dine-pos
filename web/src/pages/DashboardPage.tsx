import { useState, useEffect, useCallback, useMemo, useReducer } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCashier } from '../context/CashierContext';
import {
  RefreshCw, Search, TrendingUp, ShoppingCart,
  LayoutGrid, Zap, Bell, X, CreditCard, Smartphone, Banknote, Trophy, Package2, Plus, ChefHat,
} from 'lucide-react';
import type { Table, SessionSummary, TableGridItem, DailyReport } from '../types';
import { fetchTables, fetchOpenSessions, openSession } from '../api/tables';
import { ApiError } from '../api/client';
import { fetchDailyReport, fetchTopProducts } from '../api/dashboard';
import type { TopProduct } from '../api/dashboard';
import { fetchKitchenOrders } from '../api/orders';
import { fetchOrdersForHourly } from '../api/reports';
import { TableCard } from '../components/ui/TableCard';
import { BillingDrawer } from '../components/billing/BillingDrawer';
import { useSettings } from '../context/SettingsContext';
import { useSocket } from '../context/SocketContext';
import { useAuth } from '../context/AuthContext';
import { useLiveOrders } from '../context/LiveOrdersContext';
import { useShortcut } from '../hooks/useShortcut';
import { MorningBriefCard } from '../components/ai/MorningBriefCard';
import { GetStartedCard } from '../components/dashboard/GetStartedCard';
import { fetchLatestBrief } from '../api/morningBrief';
import type { MorningBrief } from '../api/morningBrief';
import { PALETTE } from '../theme/palette';
import { isSale, saleTime, saleValue } from '../utils/salesDefinitions';
import { formatMoney } from '../utils/money';
import { istDateString } from '../utils/istDate';

// ── New-order badge state ──────────────────────────────────────────────────────
// Tracked separately so socket events do NOT re-render the full table grid.

type BadgeAction =
  | { type: 'ADD';    tableNumber: string }
  | { type: 'REMOVE'; tableNumber: string };

function badgeReducer(state: Set<string>, action: BadgeAction): Set<string> {
  const next = new Set(state);
  if (action.type === 'ADD')    next.add(action.tableNumber);
  if (action.type === 'REMOVE') next.delete(action.tableNumber);
  return next;
}

type Filter = 'all' | 'occupied' | 'available';

// ── KPI Card ──────────────────────────────────────────────────────────────────

interface KpiCardProps {
  icon:    React.ReactNode;
  label:   string;
  value:   string;
  sub?:    string;
  accent?: boolean;
  onClick?: () => void;
}

function KpiCard({ icon, label, value, sub, accent, onClick }: KpiCardProps) {
  const className = `rounded-xl border p-4 text-left transition-shadow hover:shadow-sm ${
    accent
      ? 'border-brand/20 bg-brand/5'
      : 'border-border bg-canvas'
  } ${onClick ? 'cursor-pointer hover:border-brand/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40' : ''}`;

  const content = (
    <>
      <div className="mb-2.5 flex items-center gap-1.5">
        <span className={accent ? 'text-brand' : 'text-ink/60'}>{icon}</span>
        <span className="text-[10px] font-semibold uppercase tracking-wider text-ink/70">
          {label}
        </span>
      </div>
      <p className="text-2xl font-bold tabular-nums leading-none text-ink">{value}</p>
      {sub && <p className="mt-1 text-xs text-ink/65">{sub}</p>}
    </>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={className}>
        {content}
      </button>
    );
  }
  return <div className={className}>{content}</div>;
}

// ── Skeleton: KPI card ────────────────────────────────────────────────────────

function KpiSkeleton() {
  return (
    <div className="animate-pulse rounded-xl border border-border bg-canvas p-4">
      <div className="mb-2.5 h-3 w-20 rounded bg-border" />
      <div className="mb-1.5 h-7 w-28 rounded bg-border" />
      <div className="h-3 w-16 rounded bg-border" />
    </div>
  );
}

// ── Skeleton: table card ──────────────────────────────────────────────────────

function TableSkeleton() {
  return (
    <div className="animate-pulse rounded-xl border border-border bg-canvas p-3.5">
      <div className="mb-3 flex items-start justify-between">
        <div className="h-5 w-12 rounded bg-border" />
        <div className="h-4 w-16 rounded-full bg-border" />
      </div>
      <div className="space-y-2">
        <div className="h-3 w-full rounded bg-border" />
        <div className="h-3 w-3/4 rounded bg-border" />
        <div className="h-3 w-1/2 rounded bg-border" />
      </div>
    </div>
  );
}

// ── Payment Breakdown mini-card ───────────────────────────────────────────────

interface PaymentBreakdownProps {
  report:  DailyReport | null;
  loading: boolean;
  symbol:  string;
}

function PaymentBreakdownCard({ report, loading, symbol }: PaymentBreakdownProps) {
  const rows = useMemo(() => {
    if (!report) return [];
    // Batch 2 (2D): paymentBreakdown = COLLECTIONS (money received today, per method; split
    // payments appear under their parts). Online = gateway payments.
    const pb = report.paymentBreakdown as typeof report.paymentBreakdown & { online?: number; other?: number };
    const { cash, upi, card } = pb;
    const online = pb.online ?? 0;
    const other  = pb.other ?? 0;
    const total = (cash ?? 0) + (upi ?? 0) + (card ?? 0) + online + other;
    return [
      { label: 'Cash',   icon: <Banknote   size={12} />, value: cash ?? 0, pct: total > 0 ? Math.round(((cash ?? 0) / total) * 100) : 0 },
      { label: 'UPI',    icon: <Smartphone size={12} />, value: upi  ?? 0, pct: total > 0 ? Math.round(((upi  ?? 0) / total) * 100) : 0 },
      { label: 'Card',   icon: <CreditCard size={12} />, value: card ?? 0, pct: total > 0 ? Math.round(((card ?? 0) / total) * 100) : 0 },
      { label: 'Online', icon: <Smartphone size={12} />, value: online,    pct: total > 0 ? Math.round((online / total) * 100) : 0 },
      { label: 'Other',  icon: <Banknote   size={12} />, value: other,     pct: total > 0 ? Math.round((other / total) * 100) : 0 },
    ].filter(r => r.value > 0);
  }, [report]);

  return (
    <div className="rounded-xl border border-border bg-canvas p-4">
      <p className="mb-3 text-[10px] font-bold uppercase tracking-widest text-ink/65">Collections (money received)</p>
      {loading ? (
        <div className="space-y-3">
          {[1,2,3].map(i => <div key={i} className="animate-pulse h-7 rounded bg-border/60" />)}
        </div>
      ) : rows.length === 0 ? (
        <p className="text-xs text-ink/60">No transactions today</p>
      ) : (
        <div className="space-y-2.5">
          {rows.map(r => (
            <div key={r.label}>
              <div className="mb-1 flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-ink/65">{r.icon}<span className="text-xs">{r.label}</span></div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] text-ink/50">{r.pct}%</span>
                  <span className="text-xs font-semibold tabular-nums text-ink">{formatMoney(symbol, r.value)}</span>
                </div>
              </div>
              <div className="h-1 overflow-hidden rounded-full bg-mist">
                <div className="h-full rounded-full bg-brand/70 transition-all" style={{ width: `${r.pct}%` }} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Top Products mini-card ─────────────────────────────────────────────────────

interface TopProductsCardProps {
  products: TopProduct[];
  loading:  boolean;
  symbol:   string;
}

function TopProductsCard({ products, loading, symbol }: TopProductsCardProps) {
  return (
    <div className="rounded-xl border border-border bg-canvas p-4">
      <div className="mb-3 flex items-center gap-1.5">
        <Trophy size={12} className="text-brand/80" />
        <p className="text-[10px] font-bold uppercase tracking-widest text-ink/65">Top Items Today</p>
      </div>
      {loading ? (
        <div className="space-y-2.5">
          {[1,2,3,4,5].map(i => <div key={i} className="animate-pulse h-5 rounded bg-border/60" />)}
        </div>
      ) : products.length === 0 ? (
        <div className="flex flex-col items-center py-2 text-center">
          <Package2 size={20} className="mb-1 text-ink/35" />
          <p className="text-xs text-ink/60">No orders yet today</p>
        </div>
      ) : (
        <ol className="space-y-1.5">
          {products.map((p, i) => (
            <li key={p.productName} className="flex items-center gap-2">
              <span className="w-4 shrink-0 text-[10px] font-bold tabular-nums text-ink/40">{i + 1}</span>
              <span className="flex-1 truncate text-xs text-ink" title={p.productName}>{p.productName}</span>
              <span className="shrink-0 text-[11px] tabular-nums text-ink/55">{p.totalQuantity}×</span>
              <span className="shrink-0 text-[11px] font-semibold tabular-nums text-ink">
                {formatMoney(symbol, p.totalRevenue)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

// ── Order Mix mini-card ────────────────────────────────────────────────────────

interface OrderMixCardProps {
  report:         DailyReport | null;
  loading:        boolean;
  liveOrderCount: number;
  symbol:         string;
}

function OrderMixCard({ report, loading, liveOrderCount, symbol }: OrderMixCardProps) {
  const dineIn  = report ? report.totalOrders - report.parcelOrders : 0;
  const parcel  = report?.parcelOrders ?? 0;

  return (
    <div className="rounded-xl border border-border bg-canvas p-4">
      <p className="mb-3 text-[10px] font-bold uppercase tracking-widest text-ink/65">Order Mix</p>
      {loading ? (
        <div className="space-y-3">
          {[1,2,3].map(i => <div key={i} className="animate-pulse h-7 rounded bg-border/60" />)}
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between rounded-lg bg-mist px-3 py-2">
            <span className="text-xs text-ink/70">Active now</span>
            <span className={`text-sm font-bold tabular-nums ${liveOrderCount > 0 ? 'text-brand' : 'text-ink/55'}`}>
              {liveOrderCount}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-xs text-ink/70">Dine-in</span>
            <span className="text-xs font-semibold tabular-nums text-ink">{dineIn} orders</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-xs text-ink/70">Parcel / Takeaway</span>
            <span className="text-xs font-semibold tabular-nums text-ink">{parcel} orders</span>
          </div>
          {report && report.totalDiscount > 0 && (
            <div className="flex items-center justify-between border-t border-border pt-2">
              <span className="text-xs text-ink/65">Discounts given</span>
              <span className="text-xs tabular-nums text-ink/70">
                -{formatMoney(symbol, report.totalDiscount)}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Hourly Revenue mini-card ───────────────────────────────────────────────────

interface HourlyBucket { hour: number; revenue: number; orders: number; }

function HourlyRevenueCard({ symbol }: { symbol: string }) {
  const [data,    setData]    = useState<HourlyBucket[]>([]);
  const [peak,    setPeak]    = useState(1);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const today = istDateString();
    void (async () => {
      try {
        const { orders } = await fetchOrdersForHourly(today);
        const map = new Map<number, HourlyBucket>();
        // Hourly SALES — paid orders (owner decision 27 Nov 2026) on the hour they were created,
        // with their voucher / wallet part, net of refunds (utils/salesDefinitions.ts).
        for (const o of orders) {
          if (!isSale(o as any)) continue;
          const h = saleTime(o as any).getHours();
          const b = map.get(h) ?? { hour: h, revenue: 0, orders: 0 };
          b.revenue = Math.round((b.revenue + saleValue(o as any)) * 100) / 100;
          b.orders  += 1;
          map.set(h, b);
        }
        const buckets = Array.from({ length: 18 }, (_, i) => {
          const h = i + 6;
          return map.get(h) ?? { hour: h, revenue: 0, orders: 0 };
        });
        setPeak(Math.max(...buckets.map(b => b.revenue), 1));
        setData(buckets);
      } catch { setData([]); }
      finally   { setLoading(false); }
    })();
  }, []);

  function hourLabel(h: number) {
    if (h === 0)  return '12a';
    if (h < 12)   return `${h}a`;
    if (h === 12) return '12p';
    return `${h - 12}p`;
  }

  return (
    <div className="rounded-xl border border-border bg-canvas p-4">
      <div className="mb-3 flex items-center gap-1.5">
        <TrendingUp size={12} className="text-brand/80" />
        <p className="text-[10px] font-bold uppercase tracking-widest text-ink/65">Revenue by Hour</p>
      </div>
      {loading ? (
        <div className="animate-pulse h-20 rounded bg-border/40" />
      ) : data.every(b => b.revenue === 0) ? (
        <p className="py-6 text-center text-xs text-ink/60">No orders recorded today</p>
      ) : (
        <>
          <div className="relative flex items-end gap-[3px]" style={{ height: 80 }}>
            {data.map(b => {
              const barH = b.revenue > 0
                ? Math.max(Math.round((b.revenue / peak) * 76), 4)
                : 0;
              return (
                <div key={b.hour} className="group relative flex-1">
                  <div
                    className="absolute bottom-0 left-0 right-0 rounded-sm"
                    style={{
                      height: barH > 0 ? `${barH}px` : '1px',
                      backgroundColor: barH > 0 ? PALETTE.espresso : PALETTE.border,
                      opacity: barH > 0 ? 0.6 : 0.2,
                    }}
                  />
                  {b.revenue > 0 && (
                    <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 group-hover:block">
                      <div className="whitespace-nowrap rounded bg-ink px-2 py-1 text-[10px] text-white shadow-md">
                        {formatMoney(symbol, b.revenue)} · {b.orders}×
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div className="mt-1.5 flex gap-[3px]">
            {data.map((b, i) => (
              <div key={b.hour} className="flex-1 text-center">
                <span className="text-[9px] text-ink/30">{i % 3 === 0 ? hourLabel(b.hour) : ''}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ── Dashboard page ─────────────────────────────────────────────────────────────

export function DashboardPage() {
  const navigate                   = useNavigate();
  const { setActiveTab, setOrderPrefill } = useCashier();
  const { settings, refresh: refreshSettings } = useSettings();
  const { socket, reconnectCount } = useSocket();
  const { role }                   = useAuth();
  const { orders: liveOrders, unreadCount, markRead } = useLiveOrders();
  const currencySymbol             = settings?.currencySymbol ?? '₹';
  // Plan features: /sessions needs tableSessions and /ai/* needs ai (both off by
  // default). Calling them without the feature only returns 403.
  const sessionsOn                 = settings?.features?.tableSessions === true;
  const aiOn                       = (settings?.features as Record<string, unknown> | undefined)?.ai === true;

  // Revenue data is shown to admin and cashier only
  const showRevenue = role === 'admin' || role === 'cashier';

  // ── State ───────────────────────────────────────────────────────────────────

  const [tables,        setTables]        = useState<Table[]>([]);
  const [sessions,      setSessions]      = useState<SessionSummary[]>([]);
  const [report,        setReport]        = useState<DailyReport | null>(null);
  const [loading,       setLoading]       = useState(true);
  const [reportLoading, setReportLoading] = useState(true);
  const [error,         setError]         = useState<string | null>(null);
  const [morningBrief,  setMorningBrief]  = useState<MorningBrief | null>(null);
  const [briefLoading,  setBriefLoading]  = useState(true);
  const [filter,        setFilter]        = useState<Filter>('all');
  const [search,        setSearch]        = useState('');
  const [billingSessionId, setBillingSessionId] = useState<string | null>(null);
  // Session this dashboard just opened by tapping a free table — auto-closed if left empty
  const [tapOpenedSessionId, setTapOpenedSessionId] = useState<string | null>(null);
  const [openingTableId,   setOpeningTableId]   = useState<string | null>(null);
  const [topProducts,        setTopProducts]        = useState<TopProduct[]>([]);
  const [topProductsLoading, setTopProductsLoading] = useState(true);
  const [kotCount,           setKotCount]           = useState(0);
  const [kotLoading,         setKotLoading]         = useState(true);

  const [newOrderTables, dispatchBadge] = useReducer(badgeReducer, new Set<string>());

  // ── Data loading — tables/sessions (critical path) ──────────────────────────

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // Tables must show even when sessions fail or the hotel has no
      // tableSessions feature (a rejected sessions call used to blank the grid).
      const [t, s] = await Promise.allSettled([
        fetchTables(),
        sessionsOn ? fetchOpenSessions() : Promise.resolve<SessionSummary[]>([]),
      ]);
      if (t.status === 'rejected') throw t.reason;
      setTables(t.value);
      setSessions(s.status === 'fulfilled' ? s.value : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load table data');
    } finally {
      setLoading(false);
    }
  }, [sessionsOn]);

  // ── Data loading — daily report (non-critical: fails silently) ──────────────

  const loadReport = useCallback(async () => {
    setReportLoading(true);
    try {
      setReport(await fetchDailyReport());
    } catch {
      // KPI cards will show '—' — table grid is unaffected
    } finally {
      setReportLoading(false);
    }
  }, []);

  // ── Data loading — top products (admin/cashier, non-critical) ──────────────

  const loadTopProducts = useCallback(async () => {
    setTopProductsLoading(true);
    try {
      const products = await fetchTopProducts();
      setTopProducts(products.slice(0, 5));
    } catch {
      setTopProducts([]);
    } finally {
      setTopProductsLoading(false);
    }
  }, []);

  // ── Data loading — kitchen queue count (all roles with kitchen access) ───────

  const loadKot = useCallback(async () => {
    setKotLoading(true);
    try {
      const orders = await fetchKitchenOrders();
      setKotCount(orders.length);
    } catch {
      setKotCount(0);
    } finally {
      setKotLoading(false);
    }
  }, []);

  // ── Data loading — morning brief (admin only, non-critical) ─────────────────

  const loadBrief = useCallback(async () => {
    if (role !== 'admin' || !aiOn) { setMorningBrief(null); setBriefLoading(false); return; }
    setBriefLoading(true);
    try {
      setMorningBrief(await fetchLatestBrief());
    } catch {
      // Brief may not exist yet — silently hide the card
      setMorningBrief(null);
    } finally {
      setBriefLoading(false);
    }
  }, [role, aiOn]);

  // Initial load + refresh after socket reconnect
  useEffect(() => {
    void load();
    void loadReport();
    void loadBrief();
    void loadKot();
    if (showRevenue) void loadTopProducts();
  }, [load, loadReport, loadBrief, loadTopProducts, loadKot, reconnectCount, showRevenue]);

  // Periodic refresh every 2 minutes
  useEffect(() => {
    const id = setInterval(() => {
      void load();
      void loadReport();
      void loadBrief();
      void loadKot();
      if (showRevenue) void loadTopProducts();
    }, 120_000);
    return () => clearInterval(id);
  }, [load, loadReport, loadBrief, loadTopProducts, loadKot, showRevenue]);

  // ── Socket: targeted badge update — does NOT rebuild table list ─────────────

  useEffect(() => {
    if (!socket) return;

    const handler = (data: unknown) => {
      const raw = (data && typeof data === 'object' && 'order' in data)
        ? (data as { order: Record<string, unknown> }).order
        : data as Record<string, unknown>;

      const tableNumber = typeof raw?.tableNumber === 'string' ? raw.tableNumber : null;
      if (!tableNumber) return;

      dispatchBadge({ type: 'ADD', tableNumber });
      setTimeout(() => dispatchBadge({ type: 'REMOVE', tableNumber }), 10_000);
    };

    socket.on('new_order', handler);
    return () => { socket.off('new_order', handler); };
  }, [socket]);

  // ── Keyboard shortcuts ──────────────────────────────────────────────────────

  useShortcut('F1', () => {
    (document.getElementById('table-search') as HTMLInputElement | null)?.focus();
  });

  useShortcut('Escape', () => {
    setSearch('');
    (document.getElementById('table-search') as HTMLInputElement | null)?.blur();
  }, !billingSessionId);

  // ── Handlers ────────────────────────────────────────────────────────────────

  const handleTableSelect = useCallback((sessionId: string) => {
    setBillingSessionId(sessionId);
  }, []);

  const handleAvailableTableClick = useCallback(async (tableId: string) => {
    // No table sessions on this plan: start a dine-in order for the table directly.
    const orderAtTable = () => {
      const tableNumber = String(tables.find(t => t._id === tableId)?.number ?? '');
      setOrderPrefill({ orderType: 'dine-in', tableId, tableNumber });
      setActiveTab('new-order');
      navigate('/cashier');
    };
    if (!sessionsOn) { orderAtTable(); return; }
    setOpeningTableId(tableId);
    try {
      const { session } = await openSession(tableId);
      void load();
      setTapOpenedSessionId(session._id);
      setBillingSessionId(session._id);
    } catch (err) {
      // 409 = the table already has an open session (a race, or a session left
      // open while the table was marked available). Open that session instead.
      // 403 FEATURE_DISABLED = Table Sessions was switched off for this hotel after this screen
      // loaded its settings. Take the order the plain way instead of showing the plan error.
      if (err instanceof ApiError && err.status === 403 && err.code === 'FEATURE_DISABLED') {
        void refreshSettings();
        orderAtTable();
        return;
      }
      void load();
      if (err instanceof ApiError && err.status === 409) {
        const tableNumber = String(tables.find(t => t._id === tableId)?.number ?? '');
        try {
          const existing = (await fetchOpenSessions()).find(s => s.tableNumber === tableNumber);
          if (existing) setBillingSessionId(existing._id);
        } catch { /* grid refresh above still shows the table as occupied */ }
      } else {
        setError(err instanceof Error ? err.message : 'Failed to open table');
      }
    } finally {
      setOpeningTableId(null);
    }
  }, [load, tables, sessionsOn, setOrderPrefill, setActiveTab, navigate, refreshSettings]);

  // ── Build joined table grid items ────────────────────────────────────────────

  const sessionByTableNumber = useMemo(
    () => new Map(sessions.map(s => [s.tableNumber, s])),
    [sessions],
  );

  const gridItems = useMemo((): TableGridItem[] => {
    return tables.map(table => ({
      ...table,
      session: table.currentSessionId
        ? sessionByTableNumber.get(String(table.number))
        : undefined,
    }));
  }, [tables, sessionByTableNumber]);

  // ── Filter + search ──────────────────────────────────────────────────────────

  const visibleItems = useMemo(() => {
    let items = gridItems;
    if (filter === 'occupied')  items = items.filter(t => t.status === 'occupied');
    if (filter === 'available') items = items.filter(t => t.status === 'available');
    if (search.trim()) {
      const q = search.toLowerCase();
      items = items.filter(t =>
        t.name.toLowerCase().includes(q) || String(t.number).includes(q),
      );
    }
    return items;
  }, [gridItems, filter, search]);

  // ── Dashboard derived KPI values — memoised so they only recompute when gridItems/report change ──

  const { occupiedCount, availableCount, totalNonInactive, isRushHour, avgTicket } = useMemo(() => {
    const occupied       = gridItems.filter(t => t.status === 'occupied').length;
    const available      = gridItems.filter(t => t.status === 'available').length;
    const nonInactive    = gridItems.filter(t => t.status !== 'inactive').length;
    const rushHour       = nonInactive > 0 && (occupied / nonInactive) >= 0.6;
    const avg            = report && report.totalOrders > 0
      ? report.totalSales / report.totalOrders
      : 0;
    return { occupiedCount: occupied, availableCount: available, totalNonInactive: nonInactive, isRushHour: rushHour, avgTicket: avg };
  }, [gridItems, report]);

  // ── Render ───────────────────────────────────────────────────────────────────

  return (
    <div className="flex h-full flex-col">

      {/* ── Page header ────────────────────────────────────────────────────── */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border bg-canvas px-4 py-3 sm:px-5">
        <div className="flex items-center gap-3">
          <h1 className="text-base font-semibold text-ink">Dashboard</h1>
          {!loading && (
            <div className="flex items-center gap-1 whitespace-nowrap text-xs text-ink/55">
              <span className="font-medium text-green-600">{occupiedCount} occupied</span>
              <span>·</span>
              <span>{availableCount} available</span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Search — F1 focuses this */}
          <div className="relative w-full sm:w-auto">
            <label htmlFor="table-search" className="sr-only">Search table</label>
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink/40" />
            <input
              id="table-search"
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search table… (F1)"
              className="search-input h-8 w-full sm:w-48 pl-8 pr-3 text-xs"
            />
          </div>

          {/* Filter chips */}
          {(['all', 'occupied', 'available'] as Filter[]).map(f => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
                filter === f
                  ? 'bg-brand text-white'
                  : 'bg-ink/5 text-ink/60 hover:bg-ink/10 hover:text-ink'
              }`}
            >
              {f}
            </button>
          ))}

          <button
            onClick={() => { void load(); void loadReport(); void loadBrief(); }}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs text-ink/55 transition-colors hover:bg-ink/5 hover:text-ink/80 disabled:opacity-40"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            Refresh
          </button>

          <button
            onClick={() => { setActiveTab('new-order'); navigate('/cashier'); }}   // straight to billing
            className="flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-brand/90"
          >
            <Plus size={13} />
            New Order
          </button>
        </div>
      </div>

      {/* ── Scrollable body ──────────────────────────────────────────────────── */}
      <div className="flex-1 overflow-y-auto">
        {/* New hotel: the setup steps until they are all done */}
        {role === 'admin' && <GetStartedCard />}

        {/* ── KPI Strip ──────────────────────────────────────────────────────── */}
        <div className="border-b border-border bg-mist px-5 py-4">
          <div className={`grid gap-3 ${
            showRevenue
              ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5'
              : 'grid-cols-1 sm:grid-cols-2'
          }`}>

            {/* Tables occupied — visible to all roles */}
            {loading ? <KpiSkeleton /> : (
              <KpiCard
                icon={<LayoutGrid size={14} />}
                label="Tables Occupied"
                value={`${occupiedCount} / ${totalNonInactive}`}
                sub={
                  totalNonInactive > 0
                    ? `${Math.round((occupiedCount / totalNonInactive) * 100)}% capacity`
                    : 'No active tables'
                }
                accent={isRushHour}
                onClick={() => navigate('/tables')}
              />
            )}

            {/* Revenue — admin / cashier only */}
            {showRevenue && (
              reportLoading ? <KpiSkeleton /> : (
                <KpiCard
                  icon={<TrendingUp size={14} />}
                  label="Today's Revenue"
                  value={
                    report
                      ? formatMoney(currencySymbol, report.totalSales)
                      : '—'
                  }
                  sub={
                    report
                      ? `incl. ${formatMoney(currencySymbol, report.totalTax)} tax`
                      : undefined
                  }
                  onClick={role === 'admin' ? () => navigate('/reports') : undefined}
                />
              )
            )}

            {/* Orders — admin / cashier only */}
            {showRevenue && (
              reportLoading ? <KpiSkeleton /> : (
                <KpiCard
                  icon={<ShoppingCart size={14} />}
                  label="Orders Today"
                  value={report ? String(report.totalOrders) : '—'}
                  sub={
                    report && report.parcelOrders > 0
                      ? `${report.parcelOrders} parcel`
                      : undefined
                  }
                  onClick={role === 'admin' ? () => navigate('/orders') : undefined}
                />
              )
            )}

            {/* Avg ticket — admin / cashier only */}
            {showRevenue && (
              reportLoading ? <KpiSkeleton /> : (
                <KpiCard
                  icon={<Zap size={14} />}
                  label="Avg. Ticket"
                  value={
                    report && report.totalOrders > 0
                      ? formatMoney(currencySymbol, avgTicket)
                      : '—'
                  }
                  sub={report && report.totalOrders > 0 ? 'per order' : undefined}
                  onClick={role === 'admin' ? () => navigate('/reports') : undefined}
                />
              )
            )}

            {/* Kitchen Queue — visible to all roles with kitchen access */}
            {kotLoading ? <KpiSkeleton /> : (
              <KpiCard
                icon={<ChefHat size={14} />}
                label="Kitchen Queue"
                value={String(kotCount)}
                sub={kotCount === 0 ? 'All clear' : kotCount === 1 ? '1 order active' : `${kotCount} orders active`}
                accent={kotCount >= 5}
                onClick={() => navigate('/kitchen')}
              />
            )}
          </div>
        </div>

        {/* ── Rush Hour banner ───────────────────────────────────────────────── */}
        {isRushHour && (
          <div className="flex items-center gap-2.5 border-b border-brand/20 bg-brand/5 px-5 py-2.5">
            <span className="relative flex h-2 w-2 shrink-0">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brand opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-brand" />
            </span>
            <span className="text-xs font-semibold text-brand">
              Rush hour — {occupiedCount} of {totalNonInactive} tables active
            </span>
          </div>
        )}

        {/* ── Notification strip ─────────────────────────────────────────────── */}
        {unreadCount > 0 && (
          <div className="flex items-center justify-between border-b border-border bg-canvas px-5 py-2">
            <div className="flex items-center gap-2">
              <Bell size={13} className="text-brand" />
              <span className="text-xs font-medium text-ink">
                {unreadCount} new order{unreadCount > 1 ? 's' : ''} received
              </span>
            </div>
            <button
              onClick={markRead}
              className="flex items-center gap-1 rounded px-2 py-1 text-xs text-ink/40 transition-colors hover:bg-ink/5 hover:text-ink"
            >
              <X size={11} />
              Dismiss
            </button>
          </div>
        )}

        {/* ── Table grid ─────────────────────────────────────────────────────── */}
        <div className="p-5">

          {/* Error state */}
          {error && (
            <div className="mb-4 rounded-lg border border-brand/20 bg-brand/5 px-4 py-3 text-sm text-brand">
              {error}
            </div>
          )}

          {/* Initial load: skeleton grid */}
          {loading && tables.length === 0 ? (
            <div className="grid gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
              {Array.from({ length: 12 }, (_, i) => <TableSkeleton key={i} />)}
            </div>

          /* Empty state */
          ) : visibleItems.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center text-center">
              <LayoutGrid size={28} className="mb-2 text-ink/30" />
              <p className="text-sm text-ink/50">No tables found</p>
              {search && (
                <button
                  onClick={() => setSearch('')}
                  className="mt-2 text-xs text-brand hover:underline"
                >
                  Clear search
                </button>
              )}
              {filter !== 'all' && (
                <button
                  onClick={() => setFilter('all')}
                  className="mt-2 text-xs text-brand hover:underline"
                >
                  Clear filter
                </button>
              )}
            </div>

          /* Table grid */
          ) : (
            <div className="grid gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
              {visibleItems.map(table => (
                <TableCard
                  key={table._id}
                  table={table}
                  hasNewOrder={newOrderTables.has(String(table.number))}
                  currencySymbol={currencySymbol}
                  onSelect={table.status === 'occupied' ? handleTableSelect : undefined}
                  onOpenAvailable={
                    table.status === 'available'
                      ? () => void handleAvailableTableClick(table._id)
                      : undefined
                  }
                  isOpening={openingTableId === table._id}
                />
              ))}
            </div>
          )}
        </div>

        {/* ── Owner Insights Row (below fold — analytics after operations) ──── */}
        {showRevenue && (
          <div className="border-t border-border bg-canvas px-5 py-4 space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <PaymentBreakdownCard report={report} loading={reportLoading} symbol={currencySymbol} />
              <TopProductsCard products={topProducts} loading={topProductsLoading} symbol={currencySymbol} />
              <OrderMixCard report={report} loading={reportLoading} liveOrderCount={liveOrders.length} symbol={currencySymbol} />
            </div>
            <HourlyRevenueCard symbol={currencySymbol} />
          </div>
        )}

        {/* ── Morning Brief (admin only, below analytics) ─────────────────────── */}
        {role === 'admin' && (briefLoading || morningBrief) && (
          morningBrief
            ? <MorningBriefCard brief={morningBrief} />
            : <MorningBriefCard loading />
        )}
      </div>

      {/* ── Billing drawer — unchanged ────────────────────────────────────────── */}
      {billingSessionId && (
        <BillingDrawer
          sessionId={billingSessionId}
          openSessions={sessions}
          currencySymbol={currencySymbol}
          onClose={() => { setBillingSessionId(null); setTapOpenedSessionId(null); void load(); }}
          autoReleaseIfEmpty={billingSessionId === tapOpenedSessionId}
          onTakeOrder={({ tableId, tableNumber }) => {
            // The order joins this table's open session as its first guest
            setOrderPrefill({ orderType: 'dine-in', tableId, tableNumber });
            setActiveTab('new-order');
            navigate('/cashier');
          }}
        />
      )}
    </div>
  );
}
