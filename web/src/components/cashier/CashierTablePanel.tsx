import { useState, useEffect, useCallback } from 'react';
import {
  Users, Clock, LayoutGrid, RefreshCw, AlertCircle,
  UtensilsCrossed, CreditCard, Plus,
  Search, X, ChevronRight, ArrowRightLeft, GitMerge, Scissors, UserCog,
  ShoppingBag, Flame, DoorOpen, UserCheck,
} from 'lucide-react';
import { fetchTables, fetchOpenSessions, openSession, setTableStatus } from '../../api/tables';
import { ApiError } from '../../api/client';
import { fetchSessionBill, markGuestLeft, closeSession } from '../../api/billing';
import { sumDue } from '../../utils/counterBilling';
import { fetchCashierOrders } from '../../api/orders';
import { useCashier } from '../../context/CashierContext';
import { useSettings } from '../../context/SettingsContext';
import { Spinner } from '../ui/Spinner';
import type { Table, SessionSummary } from '../../types';
import type { CashierOrderItem } from '../../api/orders';
import { formatMoney } from '../../utils/money';

// ── Helpers ───────────────────────────────────────────────────────────────────

function fmtINR(sym: string, n: number) {
  return formatMoney(sym, n);
}

function fmtElapsed(openedAt: string, nowMs: number): string {
  const ms = nowMs - new Date(openedAt).getTime();
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

// ── Table grid item with merged session + order info ──────────────────────────

interface TableWithSession extends Table {
  session?: SessionSummary;
  pendingOrderCount: number;
  hasPendingBill: boolean;
}

// ── Status config ─────────────────────────────────────────────────────────────

// Phase 5 · Batch 7 (P4-TBL-03): a table is occupied when it has an open session OR staff marked it
// occupied (status override). The card used both, the detail panel and the counters only the session.
const tableOccupied = (t: { session?: unknown; status?: string }) => !!t.session || t.status === 'occupied';

const STATUS_CONFIG: Record<string, { label: string; bg: string; border: string; dot: string; text: string }> = {
  available: {
    label: 'Available',
    bg: 'bg-emerald-50/60',
    border: 'border-emerald-200',
    dot: 'bg-emerald-500',
    text: 'text-emerald-700',
  },
  occupied: {
    label: 'Occupied',
    bg: 'bg-blue-50/60',
    border: 'border-blue-200',
    dot: 'bg-blue-500',
    text: 'text-blue-700',
  },
  reserved: {
    label: 'Reserved',
    bg: 'bg-amber-50/60',
    border: 'border-amber-200',
    dot: 'bg-amber-500',
    text: 'text-amber-700',
  },
  inactive: {
    label: 'Inactive',
    bg: 'bg-mist/60',
    border: 'border-border',
    dot: 'bg-ink/20',
    text: 'text-ink/40',
  },
};

// ── Table card ────────────────────────────────────────────────────────────────

function TableCard({
  table,
  nowMs,
  sym,
  selected,
  onClick,
}: {
  table: TableWithSession;
  nowMs: number;
  sym: string;
  selected: boolean;
  onClick: () => void;
}) {
  const cfg = STATUS_CONFIG[table.session ? 'occupied' : (table.status ?? 'available')] ?? STATUS_CONFIG['available']!;
  const isOccupied = !!table.session;
  const isDelayed = isOccupied && table.session?.openedAt &&
    nowMs - new Date(table.session.openedAt).getTime() > 90 * 60_000;

  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative rounded-xl border p-3 text-left transition hover:shadow-md active:scale-[0.98] ${cfg.bg} ${cfg.border} ${
        selected ? 'ring-2 ring-brand' : ''
      } ${isDelayed ? 'ring-1 ring-amber-400' : ''}`}
    >
      {/* Status dot */}
      <div className="flex items-start justify-between gap-1 mb-2">
        <div className="flex items-center gap-1.5">
          <div className={`h-2 w-2 shrink-0 rounded-full ${cfg.dot}`} />
          <span className={`text-[10px] font-semibold uppercase tracking-wide ${cfg.text}`}>{cfg.label}</span>
        </div>
        {isDelayed && (
          <span className="rounded bg-amber-100 px-1 py-0.5 text-[9px] font-bold uppercase tracking-wide text-amber-700">
            Long
          </span>
        )}
      </div>

      {/* Table name */}
      <p className="text-sm font-bold text-ink leading-tight">
        {table.name || `T${table.number}`}
      </p>
      <div className="flex items-center gap-1 mt-0.5 text-[10px] text-ink/50">
        <Users size={9} />
        {table.capacity} seats
      </div>

      {/* Session info */}
      {table.session ? (
        <div className="mt-2 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-ink/50">{table.session.activeGuestCount ?? table.session.guestCount} guests</span>
            <span className="text-[10px] font-semibold text-ink">{fmtINR(sym, table.session.runningTotal)}</span>
          </div>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1 text-[10px] text-ink/45">
              <Clock size={9} />
              {table.session.openedAt ? fmtElapsed(table.session.openedAt, nowMs) : '—'}
            </div>
            {table.pendingOrderCount > 0 && (
              <div className="flex items-center gap-0.5 text-[9px] font-bold text-amber-600">
                <Flame size={9} />
                {table.pendingOrderCount}
              </div>
            )}
          </div>
          {table.hasPendingBill && (
            <span className="inline-flex items-center gap-0.5 rounded bg-emerald-100 px-1 py-0.5 text-[9px] font-bold text-emerald-700">
              <CreditCard size={8} /> Bill ready
            </span>
          )}
        </div>
      ) : (
        <div className="mt-2">
          <p className="text-[10px] text-ink/35">Ready to seat</p>
        </div>
      )}
    </button>
  );
}

// ── Selected table detail panel ───────────────────────────────────────────────

function TableDetailPanel({
  table,
  nowMs,
  sym,
  onClose,
  onNewOrder,
  onGoPayment,
  onChanged,
}: {
  table: TableWithSession;
  nowMs: number;
  sym: string;
  onClose: () => void;
  onNewOrder: () => void;
  onGoPayment: () => void;
  /** Table status changed here (occupied / released) — reload the floor */
  onChanged: () => void;
}) {
  const isOccupied = !!table.session;
  const cfg = STATUS_CONFIG[isOccupied ? 'occupied' : (table.status ?? 'available')]!;
  const [busy, setBusy]                     = useState(false);
  const [actionErr, setActionErr]           = useState<string | null>(null);
  const [confirmRelease, setConfirmRelease] = useState(false);
  // Busy after payment with no session (owner, 28 Dec 2026): freed by hand; the server warns on an unpaid bill.
  const [unpaidMsg, setUnpaidMsg]           = useState<string | null>(null);

  // Fresh state whenever another table is picked
  useEffect(() => { setActionErr(null); setConfirmRelease(false); setBusy(false); setUnpaidMsg(null); }, [table._id]);

  /** Free a table that is busy without a session (e.g. after its bill was paid). */
  async function handleFree() {
    setBusy(true); setActionErr(null);
    try {
      await setTableStatus(table._id, 'available', { force: !!unpaidMsg });
      setUnpaidMsg(null);
      onChanged();
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'UNPAID_BILL') setUnpaidMsg(err.message);
      else setActionErr(err instanceof Error ? err.message : 'Could not free the table');
    } finally {
      setBusy(false);
    }
  }

  /** Seat guests now; items can be added later. */
  async function handleOccupy() {
    setBusy(true); setActionErr(null);
    try {
      await openSession(table._id);
    } catch (err) {
      // 409 = someone already opened it — the reload shows it as occupied
      if (!(err instanceof Error && /already/i.test(err.message))) {
        setActionErr(err instanceof Error ? err.message : 'Could not mark the table occupied');
      }
    } finally {
      setBusy(false);
      onChanged();
    }
  }

  /** Step 1: make sure nothing is owed, then ask to confirm. */
  async function handleReleaseCheck() {
    if (!table.session) return;
    setBusy(true); setActionErr(null);
    try {
      const bill = await fetchSessionBill(table.session._id);
      const active = bill.guests.filter(g => g.guest.status === 'active');
      const due = active.reduce((t, g) => t + sumDue(g.orders), 0);
      const inKitchen = active.flatMap(g => g.orders)
        .filter(o => ['pending', 'preparing', 'ready'].includes(o.status ?? '')).length;
      if (due > 0.009 || inKitchen > 0) {
        // Releasing would cancel a bill — cashiers take payment instead; an admin can still release
        const what = due > 0.009
          ? `${fmtINR(sym, due)} is still unpaid`
          : `${inKitchen} order${inKitchen === 1 ? ' is' : 's are'} still in the kitchen`;
        setActionErr(`${what} on this table. Take payment first — only an admin can release a table with open orders.`);
      } else {
        setConfirmRelease(true);
      }
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Could not check this table');
    } finally {
      setBusy(false);
    }
  }

  /** Step 2: mark remaining guests as left and close the session — the table becomes free. */
  async function handleRelease() {
    if (!table.session) return;
    const sessionId = table.session._id;
    setBusy(true); setActionErr(null);
    try {
      const bill = await fetchSessionBill(sessionId);
      for (const g of bill.guests.filter(x => x.guest.status === 'active')) {
        if (sumDue(g.orders) > 0.009) throw new Error('A new order arrived on this table — take payment first.');
        try {
          await markGuestLeft(sessionId, g.guest._id);
        } catch (err) {
          // already left / billed (e.g. a retry) — fine to continue
          if (!(err instanceof Error && /already/i.test(err.message))) throw err;
        }
      }
      await closeSession(sessionId, { freeTable: true });
      onChanged();
      onClose();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Could not release the table');
      setConfirmRelease(false);
      setBusy(false);
      onChanged();
    }
  }

  return (
    <div className="rounded-xl border border-border bg-canvas p-4 space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <UtensilsCrossed size={16} className="text-brand" />
          <div>
            <p className="text-sm font-bold text-ink">{table.name || `Table ${table.number}`}</p>
            <p className="text-[10px] text-ink/50">{table.capacity} seats · {tableOccupied(table) ? 'Occupied' : 'Available'}</p>
          </div>
        </div>
        <button type="button" onClick={onClose} className="rounded-lg border border-border p-1 text-ink/40 hover:bg-mist">
          <X size={13} />
        </button>
      </div>

      {/* Status badge */}
      <div className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${cfg.border} ${cfg.bg} ${cfg.text}`}>
        <div className={`h-1.5 w-1.5 rounded-full ${cfg.dot}`} />
        {cfg.label}
        {table.pendingOrderCount > 0 && (
          <span className="ml-1 flex items-center gap-0.5 font-bold text-amber-600">
            <Flame size={9} />{table.pendingOrderCount} order{table.pendingOrderCount !== 1 ? 's' : ''}
          </span>
        )}
      </div>

      {/* Session info */}
      {table.session ? (
        <div className="rounded-lg border border-border p-3 space-y-2">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-ink/40">Session</p>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <p className="text-[10px] text-ink/50">Bill Total</p>
              <p className="text-base font-bold text-brand">{fmtINR(sym, table.session.runningTotal)}</p>
            </div>
            <div>
              <p className="text-[10px] text-ink/50">Guests</p>
              <p className="text-base font-bold text-ink">{table.session.activeGuestCount ?? table.session.guestCount}</p>
            </div>
            <div>
              <p className="text-[10px] text-ink/50">Open Since</p>
              <p className="text-xs font-medium text-ink">
                {table.session.openedAt
                  ? new Date(table.session.openedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
                  : '—'}
              </p>
            </div>
            <div>
              <p className="text-[10px] text-ink/50">Duration</p>
              <p className="text-xs font-medium text-ink">
                {table.session.openedAt ? fmtElapsed(table.session.openedAt, nowMs) : '—'}
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {/* Primary actions */}
      <div className="space-y-2">
        {!isOccupied ? (
          <button
            type="button"
            onClick={onNewOrder}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand py-3 text-sm font-semibold text-white hover:bg-brand/90"
          >
            <Plus size={16} />
            Open Table &amp; New Order
          </button>
        ) : null}
        {!tableOccupied(table) && (
          <button
            type="button"
            onClick={() => void handleOccupy()}
            disabled={busy || table.status === 'inactive'}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-border py-2.5 text-sm font-semibold text-ink hover:bg-mist"
          >
            <UserCheck size={14} />
            {busy ? 'Marking…' : 'Mark Occupied (seat guests)'}
          </button>
        )}
        {!isOccupied && tableOccupied(table) && (
          <>
            {unpaidMsg && (
              <p data-testid="free-unpaid" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                {unpaidMsg} The bill stays in Pending Bills.
              </p>
            )}
            <button
              type="button"
              data-testid="free-table"
              onClick={() => void handleFree()}
              disabled={busy}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-border py-2.5 text-sm font-semibold text-ink hover:bg-mist"
            >
              <DoorOpen size={14} />
              {busy ? 'Freeing…' : unpaidMsg ? 'Free anyway' : 'Free Table'}
            </button>
          </>
        )}
        {!isOccupied ? null : (
          <>
            <button
              type="button"
              onClick={onGoPayment}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              <CreditCard size={16} />
              Take Payment
              <span className="ml-1 rounded-full bg-white/20 px-1.5 py-0.5 text-[10px]">
                {fmtINR(sym, table.session?.runningTotal ?? 0)}
              </span>
            </button>
            <button
              type="button"
              onClick={onNewOrder}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-border py-2.5 text-sm font-semibold text-ink hover:bg-mist"
            >
              <ShoppingBag size={14} />
              Add More Items
            </button>
            {confirmRelease ? (
              <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3">
                <p className="text-xs font-semibold text-amber-800">
                  Release {table.name || `Table ${table.number}`}? Nothing is owed — it will show as free.
                </p>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setConfirmRelease(false)} disabled={busy}
                    className="flex-1 rounded-lg border border-border bg-canvas py-2 text-xs font-semibold text-ink hover:bg-mist">
                    Cancel
                  </button>
                  <button type="button" onClick={() => void handleRelease()} disabled={busy}
                    className="flex-1 rounded-lg bg-action py-2 text-xs font-semibold text-white hover:bg-action-press">
                    {busy ? 'Releasing…' : 'Release'}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void handleReleaseCheck()}
                disabled={busy}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-border py-2.5 text-sm font-semibold text-ink hover:bg-mist"
              >
                <DoorOpen size={14} />
                {busy ? 'Checking…' : 'Release Table (mark free)'}
              </button>
            )}
          </>
        )}
        {actionErr && (
          <div className="flex items-start gap-2 rounded-lg border border-red-100 bg-red-50 px-3 py-2">
            <AlertCircle size={13} className="mt-0.5 shrink-0 text-red-500" />
            <p className="text-xs text-red-600">{actionErr}</p>
          </div>
        )}
      </div>

      {/* Quick menu grid — session-level actions */}
      {isOccupied && (
        <div className="space-y-1.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-ink/40">More Actions</p>
          <div className="grid grid-cols-2 gap-1.5">
            {/* Transfer — needs guest ID: go to Billing panel */}
            <button
              type="button"
              disabled
              title="Open Billing panel → select guest → Transfer"
              className="flex items-center gap-1.5 rounded-lg border border-dashed border-border px-2.5 py-2 text-[11px] font-medium text-ink/35 disabled:cursor-not-allowed"
            >
              <ArrowRightLeft size={11} />
              Transfer Guest
            </button>
            {/* Merge — needs guest IDs */}
            <button
              type="button"
              disabled
              title="Open Billing panel → select guests → Merge"
              className="flex items-center gap-1.5 rounded-lg border border-dashed border-border px-2.5 py-2 text-[11px] font-medium text-ink/35 disabled:cursor-not-allowed"
            >
              <GitMerge size={11} />
              Merge Guests
            </button>
            {/* Split — needs guest ID + order IDs */}
            <button
              type="button"
              disabled
              title="Open Billing panel → select guest → Split"
              className="flex items-center gap-1.5 rounded-lg border border-dashed border-border px-2.5 py-2 text-[11px] font-medium text-ink/35 disabled:cursor-not-allowed"
            >
              <Scissors size={11} />
              Split Bill
            </button>
            {/* Change Waiter — no API */}
            <button
              type="button"
              disabled
              title="Requires: PATCH /sessions/:id/assign-waiter"
              className="flex items-center gap-1.5 rounded-lg border border-dashed border-border px-2.5 py-2 text-[11px] font-medium text-ink/35 disabled:cursor-not-allowed"
            >
              <UserCog size={11} />
              Change Waiter
            </button>
          </div>
          <p className="text-[9px] text-ink/30 leading-tight">
            Transfer / Merge / Split: use Billing panel. Change Waiter: requires PATCH /sessions/:id/assign-waiter
          </p>
        </div>
      )}
    </div>
  );
}

// ── Main panel ────────────────────────────────────────────────────────────────

export function CashierTablePanel() {
  const { setActiveTab, setOrderPrefill } = useCashier();
  const { settings } = useSettings();
  const sym = settings?.currencySymbol ?? '₹';

  const [tables, setTables] = useState<TableWithSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'available' | 'occupied'>('all');
  const [selected, setSelected] = useState<TableWithSession | null>(null);

  const load = useCallback(async () => {
    let cancelled = false;
    setLoading(true);
    const [tblRes, sessRes, ordersRes] = await Promise.allSettled([
      fetchTables(),
      fetchOpenSessions(),
      fetchCashierOrders(),
    ]);
    if (!cancelled) {
      if (tblRes.status === 'fulfilled') {
        const sessions: SessionSummary[] = sessRes.status === 'fulfilled' ? sessRes.value : [];
        const orders: CashierOrderItem[] = ordersRes.status === 'fulfilled' ? ordersRes.value : [];

        // Build per-table order stats
        const ordersByTable = orders.reduce<Record<string, CashierOrderItem[]>>((acc, o) => {
          if (o.tableNumber) {
            acc[o.tableNumber] = [...(acc[o.tableNumber] ?? []), o];
          }
          return acc;
        }, {});

        const merged: TableWithSession[] = tblRes.value.map(t => {
          const tableOrders = ordersByTable[String(t.number)] ?? [];
          return {
            ...t,
            session: sessions.find(s => s._id === t.currentSessionId) ??
                     sessions.find(s => s.tableNumber === String(t.number)),
            pendingOrderCount: tableOrders.filter(o => o.status !== 'completed' && o.status !== 'cancelled').length,
            hasPendingBill: tableOrders.some(o => o.status === 'served' || o.status === 'ready'),
          };
        });
        setTables(merged);
        setError(null);
      } else {
        setError('Failed to load tables');
      }
      setNowMs(Date.now());
      setLoading(false);
    }
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => { void load(); }, 30_000);
    const tick = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => { clearInterval(t); clearInterval(tick); };
  }, [load]);

  const filtered = tables.filter(t => {
    const matchSearch = !search ||
      String(t.number).includes(search) ||
      (t.name ?? '').toLowerCase().includes(search.toLowerCase());
    const matchStatus =
      filterStatus === 'all' ||
      (filterStatus === 'occupied' && tableOccupied(t)) ||
      (filterStatus === 'available' && !tableOccupied(t));
    return matchSearch && matchStatus;
  });

  const occupiedCount  = tables.filter(tableOccupied).length;
  const availableCount = tables.filter(t => !tableOccupied(t) && t.status !== 'inactive').length;
  const totalSales     = tables
    .reduce((sum, t) => sum + (t.session?.runningTotal ?? 0), 0);

  // Keep the open detail panel showing fresh data after a reload
  useEffect(() => {
    setSelected(prev => (prev ? tables.find(t => t._id === prev._id) ?? null : null));
  }, [tables]);

  function handleSelectTable(t: TableWithSession) {
    setSelected(prev => prev?._id === t._id ? null : t);
  }

  function handleNewOrder(t: TableWithSession) {
    setOrderPrefill({
      orderType: 'dine-in',
      tableId: t._id,
      tableNumber: String(t.number),
    });
    setActiveTab('new-order');
  }

  function handleGoPayment() {
    setActiveTab('pending');
  }

  return (
    <div className="space-y-4">
      {/* ── Header ───────────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-ink/40">Table Floor</h2>
          {/* Status summary chips */}
          <div className="flex items-center gap-1.5">
            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
              {availableCount} free
            </span>
            <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
              {occupiedCount} occupied
            </span>
            {totalSales > 0 && (
              <span className="rounded-full border border-brand/20 bg-brand/5 px-2 py-0.5 text-[10px] font-semibold text-brand">
                {fmtINR(sym, totalSales)} live
              </span>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="rounded-lg border border-border p-1.5 text-ink/40 hover:bg-mist disabled:opacity-50"
        >
          {loading ? <Spinner size="sm" /> : <RefreshCw size={13} />}
        </button>
      </div>

      {/* ── Search + filter ───────────────────────────────────────────────── */}
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink/35" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search tables…"
            className="search-input w-full py-2 pl-8 pr-3 text-sm"
          />
          {search && (
            <button type="button" onClick={() => setSearch('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink/35">
              <X size={13} />
            </button>
          )}
        </div>
        <div className="flex gap-1 rounded-lg border border-border p-1">
          {(['all', 'available', 'occupied'] as const).map(s => (
            <button
              key={s}
              type="button"
              onClick={() => setFilterStatus(s)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-semibold capitalize transition ${
                filterStatus === s ? 'bg-brand text-white' : 'text-ink/60 hover:bg-mist'
              }`}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      {/* ── Error ────────────────────────────────────────────────────────── */}
      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-red-100 bg-red-50 px-3 py-2">
          <AlertCircle size={13} className="text-red-500" />
          <p className="text-xs text-red-600">{error}</p>
        </div>
      )}

      {/* ── Content: table grid + detail panel ────────────────────────────── */}
      <div className={`grid gap-4 ${selected ? 'lg:grid-cols-[1fr_280px]' : ''}`}>
        {/* Table grid */}
        <div>
          {loading && tables.length === 0 ? (
            <div className="flex items-center justify-center py-12">
              <Spinner />
            </div>
          ) : filtered.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border py-10 text-center">
              <LayoutGrid size={22} className="mx-auto mb-2 text-ink/20" />
              <p className="text-sm text-ink/40">
                {search ? 'No tables match your search' : 'No tables configured'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {filtered.map(t => (
                <TableCard
                  key={t._id}
                  table={t}
                  nowMs={nowMs}
                  sym={sym}
                  selected={selected?._id === t._id}
                  onClick={() => handleSelectTable(t)}
                />
              ))}
            </div>
          )}
        </div>

        {/* Detail side panel */}
        {selected && (
          <div className="shrink-0">
            <TableDetailPanel
              table={selected}
              nowMs={nowMs}
              sym={sym}
              onClose={() => setSelected(null)}
              onNewOrder={() => handleNewOrder(selected)}
              onGoPayment={handleGoPayment}
              onChanged={() => void load()}
            />

            {/* Legend */}
            <div className="mt-3 space-y-1 rounded-xl border border-border bg-canvas p-3">
              <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-ink/40">Legend</p>
              {[
                { label: 'Available', cfg: STATUS_CONFIG['available']! },
                { label: 'Occupied', cfg: STATUS_CONFIG['occupied']! },
                { label: 'Reserved', cfg: STATUS_CONFIG['reserved']! },
              ].map(({ label, cfg }) => (
                <div key={label} className="flex items-center gap-2">
                  <div className={`h-2 w-2 rounded-full ${cfg.dot}`} />
                  <span className="text-xs text-ink/60">{label}</span>
                </div>
              ))}
              <div className="flex items-center gap-2 pt-1 border-t border-border">
                <div className="h-2 w-2 rounded-full bg-amber-400" />
                <span className="text-xs text-ink/60">Long sitting (&gt;90 min)</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ── Quick new order CTA (no table selected, bottom strip) ───────────── */}
      {!selected && (
        <button
          type="button"
          onClick={() => { setOrderPrefill({ orderType: 'dine-in' }); setActiveTab('new-order'); }}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-brand/20 bg-brand/5 py-3 text-sm font-semibold text-brand hover:bg-brand/10"
        >
          <Plus size={16} />
          New Dine-In Order (no table)
          <ChevronRight size={14} />
        </button>
      )}

      {/* ── Inline legend when no side panel ─────────────────────────────── */}
      {!selected && tables.length > 0 && (
        <div className="flex items-center gap-4 rounded-xl border border-border bg-canvas px-4 py-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-ink/35">Legend</p>
          {[
            { dot: 'bg-emerald-500', label: 'Available' },
            { dot: 'bg-blue-500', label: 'Occupied' },
            { dot: 'bg-amber-500', label: 'Reserved' },
            { dot: 'bg-ink/20', label: 'Inactive' },
          ].map(({ dot, label }) => (
            <div key={label} className="flex items-center gap-1.5">
              <div className={`h-2 w-2 rounded-full ${dot}`} />
              <span className="text-[10px] text-ink/50">{label}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
