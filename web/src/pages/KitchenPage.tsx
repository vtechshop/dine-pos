import { useState, useEffect, useCallback, memo, useMemo } from 'react';
import { RefreshCw, ChefHat, Clock, Check, X, Truck, MapPin, ChevronDown, Trash2, Package, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { KDSOrder } from '../types';
import { fetchKitchenOrders, updateOrderStatus, cancelOrder } from '../api/orders';
import { acceptDeliveryOrder, rejectDeliveryOrder, dispatchDeliveryOrder } from '../api/aggregator';
import { fetchProducts } from '../api/products';
import { fetchKitchenStations } from '../api/kitchenStations';
import type { KitchenStation } from '../api/kitchenStations';
import { Spinner } from '../components/ui/Spinner';
import { useSocket } from '../context/SocketContext';
import { useAuth } from '../context/AuthContext';

/** Does this order line match the search (dish or add-on name)? `q` is lower-case. */
function dishMatches(item: { productName: string; selectedModifiers?: { modifierOptionName: string }[] }, q: string): boolean {
  return item.productName.toLowerCase().includes(q) ||
    (item.selectedModifiers ?? []).some(m => m.modifierOptionName.toLowerCase().includes(q));
}

const DELAYED_MINUTES   = 20;
const OLD_ORDER_MINUTES = 24 * 60;

// Aggregator platforms we render differently
const AGGREGATOR_SOURCES = new Set(['swiggy', 'zomato']);

function elapsed(createdAt: string, now: number): string {
  // `now` ticks every 30 s, so an order that arrives live can be newer than it: never show a negative time
  const secs = Math.max(0, Math.floor((now - new Date(createdAt).getTime()) / 1000));
  if (secs < 60)  return `${secs}s ago`;
  const mins = Math.floor(secs / 60);
  if (mins < 60)  return `${mins}m ago`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m ago`;
}

// "2:15 pm · 25m ago" for today's orders, "18 Oct, 2:15 pm" for older ones
function orderTime(createdAt: string, now: number): string {
  const d     = new Date(createdAt);
  const today = new Date(now);
  const time  = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === today.toDateString()) {
    return `${time} · ${elapsed(createdAt, now)}`;
  }
  const date = d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    ...(d.getFullYear() !== today.getFullYear() && { year: 'numeric' }),
  });
  return `${date}, ${time}`;
}

function elapsedMinutes(createdAt: string, now: number): number {
  return Math.max(0, Math.floor((now - new Date(createdAt).getTime()) / 60_000));
}

// ── Platform badge ────────────────────────────────────────────────────────────

function PlatformBadge({ source }: { source: string }) {
  if (source === 'swiggy') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-orange-500 px-2 py-0.5 text-[10px] font-black tracking-wide text-white">
        S SWIGGY
      </span>
    );
  }
  if (source === 'zomato') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-red-500 px-2 py-0.5 text-[10px] font-black tracking-wide text-white">
        Z ZOMATO
      </span>
    );
  }
  return null;
}

// ── Reject reason inline form ─────────────────────────────────────────────────

function RejectForm({
  onConfirm,
  onCancel,
  loading,
}: {
  onConfirm: (reason: string) => void;
  onCancel: () => void;
  loading: boolean;
}) {
  const [reason, setReason] = useState('');
  return (
    <div className="space-y-2">
      <select
        value={reason}
        onChange={e => setReason(e.target.value)}
        className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
      >
        <option value="">Select reason…</option>
        <option value="Item unavailable">Item unavailable</option>
        <option value="Store closed">Store closed</option>
        <option value="Too busy">Too busy right now</option>
        <option value="Delivery area not serviceable">Delivery area not serviceable</option>
        <option value="Other">Other</option>
      </select>
      <div className="flex gap-2">
        <button
          onClick={() => reason && onConfirm(reason)}
          disabled={!reason || loading}
          className="flex-1 rounded-lg bg-red-600 py-2 text-xs font-semibold text-white disabled:opacity-50"
        >
          {loading ? 'Rejecting…' : 'Confirm Reject'}
        </button>
        <button
          onClick={onCancel}
          className="rounded-lg border border-gray-200 px-3 py-2 text-xs text-ink/60 hover:bg-gray-50"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

// ── Order card ────────────────────────────────────────────────────────────────

interface KDSOrderExtended extends KDSOrder {
  orderSource?: string;
  platformOrderId?: string;
  deliveryAddress?:  string;
  acceptedAt?:       string | null;
}

interface OrderCardProps {
  order: KDSOrderExtended;
  now: number;
  onAction(id: string, status: string): void;
  onAccept(id: string, platformOrderId: string, source: string): void;
  onReject(id: string, platformOrderId: string, source: string, reason: string): void;
  onDispatch(id: string, platformOrderId: string, source: string): void;
  acting: boolean;
  /** Search text — dishes that match are highlighted. */
  query?: string;
}

const OrderCard = memo(function OrderCard({
  order,
  now,
  onAction,
  onAccept,
  onReject,
  onDispatch,
  acting,
  query = '',
}: OrderCardProps) {
  const [showReject, setShowReject] = useState(false);
  const [rejecting,  setRejecting]  = useState(false);

  const isAggregator = AGGREGATOR_SOURCES.has(order.orderSource ?? '');
  const isPending    = order.status === 'pending';
  const isPreparing  = order.status === 'preparing';
  const isReady      = order.status === 'ready';
  const ageMinutes   = elapsedMinutes(order.createdAt, now);
  // DELAYED = food still not ready 20 min after ordering. Ready orders are
  // waiting for pickup, not late; day-old orders are leftovers (OLD).
  const isOld        = ageMinutes >= OLD_ORDER_MINUTES;
  const isDelayed    = !isOld && (isPending || isPreparing) && ageMinutes >= DELAYED_MINUTES;

  // Aggregator pending = not yet accepted by kitchen
  const needsAcceptance = isAggregator && isPending && !order.acceptedAt;

  const borderClass = isAggregator
    ? order.orderSource === 'swiggy'
      ? 'border-orange-400 bg-orange-50/30'
      : 'border-red-400 bg-red-50/30'
    : isReady
      ? 'border-green-300 bg-green-50/40'
      : isPending
      ? 'border-amber-300 bg-amber-50/40'
      : 'border-blue-300 bg-blue-50/40';

  const headerClass = isAggregator
    ? order.orderSource === 'swiggy'
      ? 'bg-orange-100/60'
      : 'bg-red-100/60'
    : isReady
      ? 'bg-green-400/20'
      : isPending
      ? 'bg-amber-400/20'
      : 'bg-blue-400/20';

  return (
    <div className={`flex flex-col rounded-xl border-2 ${borderClass} overflow-hidden`}>
      {/* Header */}
      <div className={`px-4 py-2.5 ${headerClass}`}>
        {/* Row 1: order number + elapsed time — never crowd each other */}
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-sm font-bold text-ink truncate">{order.orderNumber}</span>
          <div
            className="flex items-center gap-1 text-xs text-ink/50 shrink-0"
            title={`${new Date(order.createdAt).toLocaleString('en-IN')} (${elapsed(order.createdAt, now)})`}
          >
            <Clock size={11} />
            {orderTime(order.createdAt, now)}
          </div>
        </div>
        {/* Row 2: badges — only when present */}
        {(isAggregator || order.isParcel || isDelayed || isOld) && (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {isAggregator && <PlatformBadge source={order.orderSource!} />}
            {!isAggregator && order.isParcel && (
              <span className="rounded bg-brand/15 px-1.5 py-0.5 text-[10px] font-semibold text-brand leading-none">
                Parcel
              </span>
            )}
            {isDelayed && (
              <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-600 leading-none">
                DELAYED
              </span>
            )}
            {isOld && (
              <span
                className="rounded bg-ink/10 px-1.5 py-0.5 text-[10px] font-bold text-ink/55 leading-none"
                title="Placed more than a day ago and never closed — an admin can clear these with “Clear old orders”"
              >
                OLD
              </span>
            )}
          </div>
        )}
      </div>

      {/* Customer / delivery address */}
      <div className="border-b border-black/10 px-4 py-2">
        <p className="text-xs font-semibold text-ink">
          {isAggregator ? (
            <>
              <Truck size={10} className="mr-1 inline text-ink/40" />
              {order.customerName || 'Online Customer'}
            </>
          ) : (
            <>Table {order.tableNumber}{order.customerName && <span className="ml-1.5 font-normal text-ink/40">· {order.customerName}</span>}</>
          )}
        </p>
        {isAggregator && order.deliveryAddress && (
          <p className="mt-0.5 flex items-start gap-1 text-[11px] text-ink/40 leading-tight">
            <MapPin size={9} className="mt-0.5 shrink-0" />
            <span className="line-clamp-2">{order.deliveryAddress}</span>
          </p>
        )}
      </div>

      {/* Items */}
      <ul className="flex-1 space-y-1.5 px-4 py-3">
        {order.items.map((item, i) => (
          <li key={i} className="text-sm text-ink">
            <div className={`flex items-baseline gap-2 ${query && dishMatches(item, query) ? '-mx-1.5 rounded bg-yellow-200/70 px-1.5 font-semibold' : ''}`}>
              <span className="w-5 shrink-0 text-right font-bold text-brand">{item.quantity}×</span>
              <span>{item.productName}{(item as { variantName?: string }).variantName ? ` (${(item as { variantName?: string }).variantName})` : ''}</span>
            </div>
            {(item.selectedModifiers ?? []).map((m, mi) => (
              <div key={mi} className="ml-7 text-[11px] text-ink/50">+ {m.modifierOptionName}</div>
            ))}
            {/* Batch 3: the dish's note ("no onion") was stored nowhere and never reached the kitchen */}
            {(item as { notes?: string }).notes && (
              <div className="ml-7 text-[11px] font-semibold text-red-700">Note: {(item as { notes?: string }).notes}</div>
            )}
          </li>
        ))}
      </ul>

      {order.notes && (
        <div className="border-t border-black/10 px-4 py-2">
          <p className="text-xs italic text-ink/50">{order.notes}</p>
        </div>
      )}

      {/* Actions */}
      <div className="border-t border-black/10 px-4 py-3 space-y-2">
        {showReject ? (
          <RejectForm
            loading={rejecting}
            onConfirm={async reason => {
              setRejecting(true);
              await onReject(order._id, order.platformOrderId ?? '', order.orderSource ?? '', reason);
              setRejecting(false);
              setShowReject(false);
            }}
            onCancel={() => setShowReject(false)}
          />
        ) : (
          <>
            {/* Aggregator: needs acceptance first */}
            {needsAcceptance && (
              <div className="flex gap-2">
                <button
                  onClick={() => onAccept(order._id, order.platformOrderId ?? '', order.orderSource ?? '')}
                  disabled={acting}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-green-600 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-green-700 disabled:opacity-50"
                >
                  <Check size={14} /> Accept
                </button>
                <button
                  onClick={() => setShowReject(true)}
                  disabled={acting}
                  className="flex items-center justify-center gap-1.5 rounded-lg bg-red-600 px-3 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50"
                >
                  <X size={14} /> Reject
                </button>
              </div>
            )}

            {/* Regular pending OR aggregator already accepted */}
            {isPending && !needsAcceptance && (
              <button
                onClick={() => onAction(order._id, 'preparing')}
                disabled={acting}
                className="w-full rounded-lg bg-amber-500 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-amber-600 disabled:opacity-50"
              >
                Start Preparing
              </button>
            )}

            {/* Preparing → Ready */}
            {isPreparing && (
              <button
                onClick={() => onAction(order._id, 'ready')}
                disabled={acting}
                className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 py-2.5 text-sm font-bold text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
              >
                <Check size={14} /> Food is Ready
              </button>
            )}

            {/* Ready → Served (dine-in / parcel) */}
            {isReady && !isAggregator && (
              <button
                onClick={() => onAction(order._id, 'served')}
                disabled={acting}
                className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-green-600 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-green-700 disabled:opacity-50"
              >
                <Check size={14} /> Mark Served
              </button>
            )}

            {/* Ready → Dispatched (aggregator only) */}
            {isReady && isAggregator && (
              <button
                onClick={() => onDispatch(order._id, order.platformOrderId ?? '', order.orderSource ?? '')}
                disabled={acting}
                className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-purple-600 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-purple-700 disabled:opacity-50"
              >
                <Truck size={14} /> Mark Dispatched
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
});

// ── Page ──────────────────────────────────────────────────────────────────────

export function KitchenPage() {
  const { socket } = useSocket();
  const { role } = useAuth();
  const [orders,        setOrders]        = useState<KDSOrderExtended[]>([]);
  const [confirmClear,  setConfirmClear]  = useState(false);
  const [clearing,      setClearing]      = useState(false);
  const [clearMsg,      setClearMsg]      = useState<string | null>(null);
  const [loading,       setLoading]       = useState(true);
  const [error,         setError]         = useState<string | null>(null);
  const [acting,        setActing]        = useState(false);
  const [now,           setNow]           = useState(() => Date.now());
  const [lastRefreshed, setLastRefreshed] = useState<number | null>(null);
  const [search,        setSearch]        = useState('');

  // ── Station filter ────────────────────────────────────────────────────────────
  const [stations,         setStations]         = useState<KitchenStation[]>([]);
  const [selectedStation,  setSelectedStation]  = useState('');
  const [stationProductIds, setStationProductIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const load = useCallback(async () => {
    setError(null);
    try {
      setOrders(await fetchKitchenOrders() as KDSOrderExtended[]);
      setLastRefreshed(Date.now());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load kitchen orders');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 20_000);
    return () => clearInterval(id);
  }, [load]);

  useEffect(() => {
    if (!socket) return;
    const handler = () => { void load(); };
    socket.on('new_order',           handler);
    socket.on('new_delivery_order',  handler);
    socket.on('order_status_update', handler);
    return () => {
      socket.off('new_order',           handler);
      socket.off('new_delivery_order',  handler);
      socket.off('order_status_update', handler);
    };
  }, [socket, load]);

  // Load stations once
  useEffect(() => {
    fetchKitchenStations()
      .then(list => setStations(list.filter(s => s.isActive)))
      .catch(() => {});
  }, []);

  // When station filter changes, load that station's product IDs
  useEffect(() => {
    if (!selectedStation) {
      setStationProductIds(new Set());
      return;
    }
    fetchProducts({ kitchenStation: selectedStation })
      .then(ps => setStationProductIds(new Set(ps.map(p => p._id))))
      .catch(() => setStationProductIds(new Set()));
  }, [selectedStation]);

  const handleAction = useCallback(async (orderId: string, newStatus: string) => {
    setActing(true);
    setError(null);
    try {
      await updateOrderStatus(orderId, newStatus);
      // Served orders leave the kitchen — drop the card now, don't wait for the reload
      setOrders(prev => newStatus === 'served'
        ? prev.filter(o => o._id !== orderId)
        : prev.map(o => (o._id === orderId ? { ...o, status: newStatus as KDSOrderExtended['status'] } : o)));
      void load();
    } catch (e) {
      void load();
      setError(e instanceof Error ? e.message : 'Failed to update order status');
      setTimeout(() => setError(null), 5000);
    } finally {
      setActing(false);
    }
  }, [load]);

  const handleAccept = useCallback(async (orderId: string, platformOrderId: string, _source: string) => {
    setActing(true);
    setError(null);
    try {
      await acceptDeliveryOrder(orderId);
      // Backend /accept already sets status to 'preparing' — no separate updateOrderStatus needed
      void load();
    } catch (e) {
      void load();
      setError(e instanceof Error ? e.message : 'Failed to accept order');
      setTimeout(() => setError(null), 5000);
    } finally {
      setActing(false);
    }
  }, [load]);

  const handleReject = useCallback(async (orderId: string, _platformOrderId: string, _source: string, reason: string) => {
    setActing(true);
    setError(null);
    try {
      await rejectDeliveryOrder(orderId, reason);
      void load();
    } catch (e) {
      void load();
      setError(e instanceof Error ? e.message : 'Failed to reject order');
      setTimeout(() => setError(null), 5000);
    } finally {
      setActing(false);
    }
  }, [load]);

  const handleDispatch = useCallback(async (orderId: string, _platformOrderId: string, _source: string) => {
    setActing(true);
    setError(null);
    try {
      await dispatchDeliveryOrder(orderId);
      // Backend /dispatch already sets status to 'completed' — no separate updateOrderStatus needed
      void load();
    } catch (e) {
      void load();
      setError(e instanceof Error ? e.message : 'Failed to dispatch order');
      setTimeout(() => setError(null), 5000);
    } finally {
      setActing(false);
    }
  }, [load]);

  // Apply station filter client-side: only show orders that have ≥1 item belonging to the station
  const visibleOrders = useMemo(() => {
    if (!selectedStation || stationProductIds.size === 0) return orders;
    return orders
      .map(o => ({
        ...o,
        items: o.items.filter(item => item.product && stationProductIds.has(item.product)),
      }))
      .filter(o => o.items.length > 0);
  }, [orders, selectedStation, stationProductIds]);

  // Search: a dish (or add-on) name, order number, table or customer
  const q = search.trim().toLowerCase();
  const searchedOrders = useMemo(() => {
    if (!q) return visibleOrders;
    return visibleOrders.filter(o =>
      o.items.some(item => dishMatches(item, q)) ||
      o.orderNumber.toLowerCase().includes(q) ||
      String(o.tableNumber ?? '').toLowerCase() === q.replace(/^table\s*/, '') ||
      (o.customerName ?? '').toLowerCase().includes(q),
    );
  }, [visibleOrders, q]);
  // How many of the matching dish are still to cook (pending + preparing)
  const dishesToMake = q
    ? searchedOrders
        .filter(o => o.status === 'pending' || o.status === 'preparing')
        .reduce((n, o) => n + o.items.filter(item => dishMatches(item, q)).reduce((s, item) => s + item.quantity, 0), 0)
    : 0;

  const pending   = searchedOrders.filter(o => o.status === 'pending');
  const preparing = searchedOrders.filter(o => o.status === 'preparing');
  const ready     = searchedOrders.filter(o => o.status === 'ready');

  const swiggyCount = orders.filter(o => o.orderSource === 'swiggy' && (o.status === 'pending' || o.status === 'preparing')).length;
  const zomatoCount = orders.filter(o => o.orderSource === 'zomato' && (o.status === 'pending' || o.status === 'preparing')).length;

  const refreshedLabel = lastRefreshed
    ? `Updated ${Math.max(0, Math.round((now - lastRefreshed) / 1000))}s ago`
    : 'Loading…';

  // Leftover orders (placed > 1 day ago, never closed). Swiggy/Zomato orders are
  // excluded — cancelling them here wouldn't tell the platform.
  const oldOrders = orders.filter(o =>
    elapsedMinutes(o.createdAt, now) >= OLD_ORDER_MINUTES &&
    !AGGREGATOR_SOURCES.has(o.orderSource ?? ''),
  );

  // Cancel via the normal endpoint (admin-only) so stock etc. are restored.
  async function clearOldOrders() {
    setClearing(true);
    let failed = 0;
    for (const o of oldOrders) {
      try { await cancelOrder(o._id, 'Cancelled from the kitchen display'); } catch { failed++; }
    }
    setClearing(false);
    setConfirmClear(false);
    setClearMsg(failed
      ? `Cleared ${oldOrders.length - failed} of ${oldOrders.length}. ${failed} couldn't be cancelled — try again or cancel them from Orders.`
      : `Cleared ${oldOrders.length} old order${oldOrders.length === 1 ? '' : 's'}.`);
    void load();
  }

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border bg-canvas px-5 py-3">
        <div className="flex items-center gap-3 min-w-0">
          <ChefHat size={18} className="text-brand shrink-0" />
          <h1 className="text-base font-semibold text-ink">Kitchen Display</h1>
          <span className="flex items-center gap-1 text-xs text-ink/40">
            <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-green-500" />
            Live · {refreshedLabel}
          </span>
          {/* Aggregator counters */}
          {swiggyCount > 0 && (
            <span className="rounded-full bg-orange-500 px-2 py-0.5 text-[10px] font-bold text-white">
              {swiggyCount} Swiggy
            </span>
          )}
          {zomatoCount > 0 && (
            <span className="rounded-full bg-red-500 px-2 py-0.5 text-[10px] font-bold text-white">
              {zomatoCount} Zomato
            </span>
          )}
        </div>
        {/* Search orders by dish, order #, table or customer */}
        <div className="relative ml-auto w-full sm:w-56">
          <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink/30" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search dish, order or table…"
            aria-label="Search kitchen orders"
            className="h-8 w-full rounded-lg border border-border bg-canvas pl-8 pr-7 text-xs text-ink outline-none placeholder:text-ink/35 focus:border-brand/50"
          />
          {search && (
            <button
              onClick={() => setSearch('')}
              aria-label="Clear search"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-ink/40 hover:text-ink"
            >
              <X size={12} />
            </button>
          )}
        </div>

        {/* Station filter */}
        {stations.length > 0 && (
          <div className="relative">
            <select
              value={selectedStation}
              onChange={e => setSelectedStation(e.target.value)}
              className="h-8 appearance-none rounded-lg border border-border bg-canvas pl-2.5 pr-7 text-xs text-ink/70 outline-none focus:border-brand/50"
            >
              <option value="">All Stations</option>
              {stations.map(s => (
                <option key={s._id} value={s._id}>{s.name}</option>
              ))}
            </select>
            <ChevronDown size={11} className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-ink/30" />
          </div>
        )}

        {role === 'admin' && oldOrders.length > 0 && (
          <button
            onClick={() => { setClearMsg(null); setConfirmClear(true); }}
            className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-ink/60 transition-colors hover:bg-ink/5 hover:text-ink"
            title="Cancel orders placed more than a day ago that were never closed"
          >
            <Trash2 size={13} />
            Clear {oldOrders.length} old order{oldOrders.length === 1 ? '' : 's'}
          </button>
        )}

        {/* Mark dishes in / out of stock */}
        <Link
          to="/kitchen/stock"
          className="flex items-center gap-1.5 rounded-lg border border-brand/40 bg-brand/5 px-3 py-1.5 text-xs font-semibold text-brand transition-colors hover:bg-brand/10"
        >
          <Package size={13} />
          Stock
        </Link>

        <button
          onClick={() => void load()}
          disabled={loading}
          aria-label="Refresh kitchen orders"
          className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs text-ink/40 transition-colors hover:bg-ink/5 hover:text-ink/70 disabled:opacity-40"
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          Refresh
        </button>
      </div>


      {clearMsg && (
        <div className="mx-5 mt-4 flex items-center justify-between gap-3 rounded-lg border border-border bg-mist px-4 py-2.5 text-sm text-ink/70">
          {clearMsg}
          <button onClick={() => setClearMsg(null)} aria-label="Dismiss" className="text-ink/40 hover:text-ink"><X size={14} /></button>
        </div>
      )}

      {confirmClear && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4" onClick={() => !clearing && setConfirmClear(false)}>
          <div className="w-full max-w-sm rounded-2xl bg-canvas p-6 shadow-2xl" onClick={e => e.stopPropagation()}>
            <h3 className="mb-1 text-base font-bold text-ink">Clear {oldOrders.length} old order{oldOrders.length === 1 ? '' : 's'}?</h3>
            <p className="mb-4 text-xs text-ink/60">
              These were placed more than a day ago and never closed. They'll be <b>cancelled</b> (stock is put back) and removed from the kitchen. Paid orders aren't affected. This can't be undone.
            </p>
            <div className="mb-5 max-h-40 space-y-1 overflow-y-auto rounded-xl border border-border bg-mist px-4 py-3 text-xs">
              {oldOrders.map(o => (
                <div key={o._id} className="flex justify-between gap-3">
                  <span className="font-mono text-ink">{o.orderNumber}</span>
                  <span className="text-ink/50">{new Date(o.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} · {o.status}</span>
                </div>
              ))}
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setConfirmClear(false)}
                disabled={clearing}
                className="flex-1 rounded-xl border border-border py-2.5 text-sm font-medium text-ink/70 hover:bg-mist disabled:opacity-40"
              >
                Keep them
              </button>
              <button
                onClick={() => void clearOldOrders()}
                disabled={clearing}
                className="flex-1 rounded-xl bg-red-600 py-2.5 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-40"
              >
                {clearing ? 'Clearing…' : 'Clear them'}
              </button>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="mx-5 mt-4 rounded-lg border border-brand/20 bg-brand/10 px-4 py-3 text-sm text-brand">
          {error}
        </div>
      )}

      {loading && orders.length === 0 ? (
        <div className="flex h-48 items-center justify-center">
          <Spinner size="lg" />
        </div>
      ) : orders.length === 0 ? (
        <div className="flex h-full flex-col items-center justify-center text-center text-ink/30">
          <ChefHat size={48} className="mb-3 opacity-15" />
          <p className="text-sm font-medium">Kitchen is clear</p>
          <p className="mt-1 text-xs">No pending or active orders</p>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-5">
          {q && (
            <p className="mb-4 rounded-lg border border-border bg-mist px-4 py-2 text-xs text-ink/70" role="status">
              {searchedOrders.length === 0
                ? <>No orders with “{search.trim()}”.</>
                : <>
                    {searchedOrders.length} order{searchedOrders.length === 1 ? ' matches' : 's match'} “{search.trim()}”
                    {dishesToMake > 0 && <> · <b className="text-ink">{dishesToMake}</b> to make (pending + preparing)</>}
                  </>}
            </p>
          )}
          <div className="grid gap-5 lg:grid-cols-3">
            {/* Pending column */}
            <div>
              <div className="mb-3 flex items-center gap-2">
                <div className="h-2.5 w-2.5 rounded-full bg-amber-400" />
                <h2 className="text-xs font-bold uppercase tracking-widest text-ink/50">
                  Pending ({pending.length})
                </h2>
              </div>
              <div className="space-y-3">
                {pending.length === 0 ? (
                  <p className="text-xs text-ink/25">No pending orders</p>
                ) : (
                  pending.map(o => (
                    <OrderCard
                      key={o._id}
                      order={o}
                      now={now}
                      onAction={handleAction}
                      onAccept={handleAccept}
                      onReject={handleReject}
                      onDispatch={handleDispatch}
                      acting={acting}
                      query={q}
                    />
                  ))
                )}
              </div>
            </div>

            {/* Preparing column */}
            <div>
              <div className="mb-3 flex items-center gap-2">
                <div className="h-2.5 w-2.5 rounded-full bg-blue-500" />
                <h2 className="text-xs font-bold uppercase tracking-widest text-ink/50">
                  Preparing ({preparing.length})
                </h2>
              </div>
              <div className="space-y-3">
                {preparing.length === 0 ? (
                  <p className="text-xs text-ink/25">No orders in progress</p>
                ) : (
                  preparing.map(o => (
                    <OrderCard
                      key={o._id}
                      order={o}
                      now={now}
                      onAction={handleAction}
                      onAccept={handleAccept}
                      onReject={handleReject}
                      onDispatch={handleDispatch}
                      acting={acting}
                      query={q}
                    />
                  ))
                )}
              </div>
            </div>

            {/* Ready column */}
            <div>
              <div className="mb-3 flex items-center gap-2">
                <div className="h-2.5 w-2.5 rounded-full bg-green-500" />
                <h2 className="text-xs font-bold uppercase tracking-widest text-ink/50">
                  Ready ({ready.length})
                </h2>
              </div>
              <div className="space-y-3">
                {ready.length === 0 ? (
                  <p className="text-xs text-ink/25">No orders ready</p>
                ) : (
                  ready.map(o => (
                    <OrderCard
                      key={o._id}
                      order={o}
                      now={now}
                      onAction={handleAction}
                      onAccept={handleAccept}
                      onReject={handleReject}
                      onDispatch={handleDispatch}
                      acting={acting}
                      query={q}
                    />
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
