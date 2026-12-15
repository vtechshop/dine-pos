import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  Bell, AlertCircle, X, Monitor, Printer, TriangleAlert,
} from 'lucide-react';
import { useShortcut } from '../hooks/useShortcut';
import { useCashier, calcCartTotals, type CashierTab } from '../context/CashierContext';
import { DISPLAY_KEY, type CustomerDisplayData } from './CustomerDisplayPage';
import { useNotifications } from '../context/NotificationContext';
import { useSettings } from '../context/SettingsContext';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { OfflineBanner } from '../components/cashier/OfflineBanner';
import { syncNow } from '../sync/syncEngine';
import { useOrderSyncStatus } from '../hooks/useOrderSyncStatus';
import { fetchPrinterDevices } from '../api/dashboard';
import { fetchPlatformStatus, type PlatformStatusItem } from '../api/aggregator';
import { ApiError } from '../api/client';
import { NewOrderPanel }          from '../components/cashier/NewOrderPanel';
import { PendingBillsPanel }      from '../components/cashier/PendingBillsPanel';
import { HoldBillPanel }          from '../components/cashier/HoldBillPanel';
import { ShiftPanel }             from '../components/cashier/ShiftPanel';
import { CashDrawerPanel }        from '../components/cashier/CashDrawerPanel';
import { BillSearchPanel }        from '../components/cashier/BillSearchPanel';
import { CustomerPanel }          from '../components/cashier/CustomerPanel';
import { PrinterPanel }           from '../components/cashier/PrinterPanel';
import { DashboardPanel }         from '../components/cashier/DashboardPanel';
import { CashierTablePanel }      from '../components/cashier/CashierTablePanel';
import { KitchenStatusPanel }     from '../components/cashier/KitchenStatusPanel';
import { CashierProfilePanel }    from '../components/cashier/CashierProfilePanel';
import { PermissionsPanel }       from '../components/cashier/PermissionsPanel';
import { OnlineOrdersPanel }      from '../components/cashier/OnlineOrdersPanel';
import { ZReportView }            from '../components/cashier/ZReportView';
import { ShiftHistoryPanel }      from '../components/cashier/ShiftHistoryPanel';
import { CashierQuickSearch }     from '../components/cashier/CashierQuickSearch';
import type { PrinterDeviceStatus } from '../types';

// ── Helpers ───────────────────────────────────────────────────────────────────

function parseJwt(key: string): Record<string, unknown> {
  try {
    const token = localStorage.getItem(key) ?? '';
    if (!token) return {};
    return JSON.parse(atob(token.split('.')[1])) as Record<string, unknown>;
  } catch { return {}; }
}

function getCashierIdentity() {
  const payload = parseJwt('pos_cashier_token') || parseJwt('pos_token');
  return {
    name: ((payload.cashierName ?? payload.name) as string | undefined) ?? 'Cashier',
    code: (payload.employeeCode as string | undefined) ?? '',
  };
}

// ── Header KPI strip ──────────────────────────────────────────────────────────

const PLATFORM_LABEL: Record<string, string> = { swiggy: 'Swiggy', zomato: 'Zomato' };

/** Swiggy / Zomato state as the cashier needs it: is it taking orders? */
function platformState(p: PlatformStatusItem): { value: string; ok: boolean; warn: boolean; hint: string } {
  if (!p.enabled) return { value: 'Offline', ok: false, warn: false, hint: 'Not switched on — ask your admin' };
  if (p.connectionStatus === 'connected') return { value: 'Online', ok: true, warn: false, hint: 'Connected — receiving orders' };
  if (p.connectionStatus === 'error') return { value: 'Error', ok: false, warn: true, hint: 'Connection problem — ask your admin' };
  return { value: 'Offline', ok: false, warn: false, hint: 'Switched on but not connected yet' };
}

function HeaderKpi({
  platforms, onOpenOnline, offlinePrinters, totalPrinters, dark = false, compact = false,
}: {
  /** Tighter chips for the top bar */
  compact?: boolean;
  /** Swiggy / Zomato status; empty when the hotel doesn't use them */
  platforms: PlatformStatusItem[];
  onOpenOnline: () => void;
  offlinePrinters: number;
  totalPrinters: number;
  dark?: boolean;
}) {
  return (
    <div className={`flex items-center overflow-x-auto pb-0.5 scrollbar-hide ${compact ? 'gap-1.5' : dark ? 'gap-2' : 'gap-3'}`}>
      {/* Only platforms the hotel has switched on: an "Offline" chip for a platform it doesn't use is
          noise. One that is switched on but not connected still shows, since that needs attention. */}
      {platforms.filter(p => p.enabled).map(p => {
        const st = platformState(p);
        const label = PLATFORM_LABEL[p.platform] ?? p.platform;
        return (
          <button key={p.platform} type="button" onClick={onOpenOnline}
            title={`${label}: ${st.hint} · ${p.todayOrderCount} order${p.todayOrderCount === 1 ? '' : 's'} today`}
            className="shrink-0 rounded-lg text-left">
            <KpiChip compact={compact} dark={dark} label={label}
              value={p.todayOrderCount > 0 ? `${st.value} · ${p.todayOrderCount}` : st.value}
              icon={<span className={`block h-2 w-2 rounded-full ${st.ok ? 'bg-emerald-500' : st.warn ? 'bg-red-500' : 'bg-ink/25'}`} />}
              ok={st.ok} warn={st.warn} />
          </button>
        );
      })}
      {/* Printers: green when all are online, amber with both counts when any is offline */}
      {totalPrinters > 0 && (
        <KpiChip
          compact={compact} dark={dark} label="Printer"
          value={offlinePrinters === 0 ? `${totalPrinters} online`
            : offlinePrinters === totalPrinters ? `${totalPrinters} offline`
            : `${totalPrinters - offlinePrinters} on · ${offlinePrinters} off`}
          icon={offlinePrinters === 0 ? <Printer size={11} /> : <AlertCircle size={11} />}
          ok={offlinePrinters === 0} warn={offlinePrinters > 0}
        />
      )}
    </div>
  );
}

function KpiChip({ label, value, icon, accent, warn, ok, dark, compact }: {
  label: string; value: string; icon: React.ReactNode; accent?: boolean; warn?: boolean; ok?: boolean; dark?: boolean; compact?: boolean;
}) {
  const box = dark
    ? (accent ? 'border-brand/40 bg-brand/15' : warn ? 'border-amber-400/40 bg-amber-400/10' : ok ? 'border-emerald-400/40 bg-emerald-400/10' : 'border-white/10 bg-white/[0.05]')
    : (accent ? 'border-brand/20 bg-brand/5'  : warn ? 'border-amber-200 bg-amber-50'       : ok ? 'border-emerald-200 bg-emerald-50'       : 'border-border bg-canvas');
  const iconCls = accent ? 'text-brand' : warn ? (dark ? 'text-amber-300' : 'text-amber-500') : ok ? (dark ? 'text-emerald-300' : 'text-emerald-600') : (dark ? 'text-white/40' : 'text-ink/35');
  const valueCls = accent ? 'text-brand' : warn ? (dark ? 'text-amber-300' : 'text-amber-700') : ok ? (dark ? 'text-emerald-300' : 'text-emerald-700') : (dark ? 'text-white' : 'text-ink');
  return (
    <div className={`shrink-0 flex items-center gap-1.5 rounded-lg border ${compact ? 'px-2 py-1' : dark ? 'px-2.5 py-1' : 'px-2.5 py-1.5'} ${box}`}>
      {/* Top bar on laptop widths: drop the icons so every chip fits */}
      <span className={`${iconCls} ${compact ? 'hidden 2xl:inline' : ''}`}>{icon}</span>
      <div>
        <p className={`text-[9px] font-semibold uppercase tracking-wide ${dark ? 'text-white/45' : 'text-ink/40'}`}>{label}</p>
        <p className={`text-xs font-bold leading-none ${valueCls}`}>{value}</p>
      </div>
    </div>
  );
}

/** The top bar's page slot, on wide screens only (null = render the header inline). */
function useTopBarSlot(): HTMLElement | null {
  const [el, setEl] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const update = () => setEl(mq.matches ? document.getElementById('topbar-page-slot') : null);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return el;
}

// ── Notification bell (uses NotificationContext) ───────────────────────────────

const SEVERITY_CLS: Record<'critical' | 'warning' | 'info', string> = {
  critical: 'border-red-200 bg-red-50 text-red-700',
  warning:  'border-amber-200 bg-amber-50 text-amber-700',
  info:     'border-blue-200 bg-blue-50 text-blue-700',
};

/** Alerts list (critical / warning / info). Not the top bar's bell, which only counts new orders. */
function AlertsMenu({ dark = false }: { dark?: boolean }) {
  const { notifications, unreadCount, markAllRead, dismiss } = useNotifications();
  const [open, setOpen] = useState(false);

  function handleOpen() {
    setOpen(o => {
      if (!o) markAllRead();
      return !o;
    });
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={handleOpen}
        className={`relative rounded-lg border p-1.5 transition ${
          unreadCount > 0
            ? (dark ? 'border-amber-400/40 bg-amber-400/10 text-amber-300' : 'border-amber-200 bg-amber-50 text-amber-600')
            : (dark ? 'border-white/15 text-white/55 hover:bg-white/[0.08]' : 'border-border text-ink/40 hover:bg-mist')
        }`}
        title="Alerts"
        aria-label="Alerts"
        aria-expanded={open}
      >
        <TriangleAlert size={15} />
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-[9px] font-bold text-white">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-9 z-20 w-72 rounded-xl border border-border bg-canvas shadow-lg">
          <div className="flex items-center justify-between border-b border-border px-3 py-2">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-ink/40">Notifications</p>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-ink/30 hover:text-ink/60"
            >
              <X size={13} />
            </button>
          </div>

          {notifications.length === 0 ? (
            <div className="px-3 py-6 text-center">
              <Bell size={18} className="mx-auto mb-2 text-ink/20" />
              <p className="text-xs text-ink/40">No alerts</p>
            </div>
          ) : (
            <div className="max-h-72 overflow-y-auto">
              {notifications.slice(0, 12).map(n => (
                <div
                  key={n.id}
                  className={`flex items-start gap-2 border-b border-border/60 px-3 py-2.5 last:border-0 ${
                    !n.read ? 'bg-mist/40' : ''
                  }`}
                >
                  <span className={`mt-0.5 shrink-0 rounded border px-1 py-0.5 text-[9px] font-bold uppercase ${SEVERITY_CLS[n.severity]}`}>
                    {n.severity}
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-ink leading-tight">{n.title}</p>
                    <p className="text-[10px] text-ink/50 mt-0.5 line-clamp-2">{n.message}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => dismiss(n.id)}
                    className="shrink-0 text-ink/20 hover:text-ink/60 transition"
                  >
                    <X size={11} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────

export function CashierPage() {
  const navigate = useNavigate();
  const { activeTab, setActiveTab, heldBills, shift, cart, selectedShiftId } = useCashier();
  const { settings } = useSettings();
  const aggregatorOn = settings?.features?.aggregator === true;
  const { hotelId, role } = useAuth();
  // Admins reach this billing screen via New Order; their own top bar already has
  // search, notifications and the Swiggy / Zomato pills, so only billing tools show here.
  const isAdmin = role === 'admin';
  const { connected: socketConnected, socket } = useSocket();
  const topBarSlot = useTopBarSlot();

  // ── Customer display window ────────────────────────────────────────────────
  const displayWindowRef = useRef<Window | null>(null);

  function openCustomerDisplay() {
    if (displayWindowRef.current && !displayWindowRef.current.closed) {
      displayWindowRef.current.focus();
      return;
    }
    displayWindowRef.current = window.open(
      '/customer-display',
      'pos_customer_display',
      'width=1280,height=720,menubar=no,toolbar=no,status=no,scrollbars=yes',
    );
  }

  // Publish cart state to localStorage whenever cart changes
  useEffect(() => {
    const { subtotal, taxTotal, grandTotal } = calcCartTotals(cart, 0);
    const payload: CustomerDisplayData = {
      hotelName: settings?.hotelName ?? '',
      sym: settings?.currencySymbol ?? '₹',
      items: cart.map(i => ({
        name: i.productName,
        qty: i.quantity,
        price: i.price,
        ...(i.notes ? { notes: i.notes } : {}),
      })),
      subtotal,
      taxTotal,
      grandTotal,
      updatedAt: new Date().toISOString(),
    };
    localStorage.setItem(DISPLAY_KEY, JSON.stringify(payload));
  }, [cart, settings]);

  const identity = getCashierIdentity();

  // ── Offline order queue (IndexedDB) and sync engine ────────────────────────
  // The engine owns retries, backoff and the single sync lock; this page only shows its state.
  const orderSync = useOrderSyncStatus(hotelId);

  // Reconnect-triggered sync, as before — through the same global lock as every other trigger.
  useEffect(() => {
    if (socketConnected && hotelId) void syncNow(hotelId);
  }, [socketConnected, hotelId]);

  // Header data
  const [platforms, setPlatforms] = useState<PlatformStatusItem[]>([]);
  /** false when the plan has no Swiggy / Zomato (403 / 404), true when it does, null until known */
  const [onlineOrdersEnabled, setOnlineOrdersEnabled] = useState<boolean | null>(null);
  const [printers, setPrinters]   = useState<PrinterDeviceStatus[]>([]);
  const [nowMs, setNowMs]         = useState(() => Date.now());

  const loadHeader = useCallback(async () => {
    let cancelled = false;
    const [platRes, prtRes] = await Promise.allSettled([
      // Swiggy / Zomato on/off — only hotels with the aggregator feature (otherwise 403)
      aggregatorOn ? fetchPlatformStatus() : Promise.resolve<PlatformStatusItem[]>([]),
      fetchPrinterDevices(),
    ]);
    if (!cancelled) {
      if (platRes.status === 'fulfilled') {
        setPlatforms(platRes.value);
        // merged with main: no call is made when the plan has no Swiggy / Zomato — say "not enabled"
        // once the hotel's features are known (null = still loading)
        setOnlineOrdersEnabled(aggregatorOn ? true : (settings?.features ? false : null));
      }
      else if (platRes.reason instanceof ApiError && (platRes.reason.status === 403 || platRes.reason.status === 404)) {
        setPlatforms([]);
        setOnlineOrdersEnabled(false);
      }
      if (prtRes.status === 'fulfilled') setPrinters(prtRes.value);
      setNowMs(Date.now());
    }
    return () => { cancelled = true; };
  }, [aggregatorOn, settings?.features]);

  useEffect(() => {
    void loadHeader();
    const t = setInterval(() => { void loadHeader(); }, 60_000);
    return () => clearInterval(t);
  }, [loadHeader]);

  // A Swiggy / Zomato order arriving flips the platform to "connected" — refresh right away
  useEffect(() => {
    if (!socket) return;
    const onDelivery = () => { void loadHeader(); };
    socket.on('new_delivery_order', onDelivery);
    return () => { socket.off('new_delivery_order', onDelivery); };
  }, [socket, loadHeader]);

  // ── Keyboard shortcuts ─────────────────────────────────────────────────────
  useShortcut('F2', () => navigate('/cashier'));
  useShortcut('F4', () => setActiveTab('customers'));
  useShortcut('Escape', () => {});

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      switch (e.key.toLowerCase()) {
        case 'n': e.preventDefault(); setActiveTab('new-order'); break;
        case 'f': e.preventDefault(); setActiveTab('search');
          requestAnimationFrame(() => {
            const el = document.getElementById('cashier-bill-search');
            if (el) (el as HTMLInputElement).focus();
          });
          break;
        case 'b': e.preventDefault(); navigate('/dashboard'); break;
        case 'd': e.preventDefault(); setActiveTab('drawer'); break;
        case 't': e.preventDefault(); setActiveTab('tables'); break;
        case 'k': e.preventDefault(); setActiveTab('kitchen'); break;
        case 'p':
          if (e.shiftKey) { e.preventDefault(); setActiveTab('printers'); }
          else             { e.preventDefault(); setActiveTab('pending'); }
          break;
      }
    };
    const onFn = (e: KeyboardEvent) => {
      if (e.key === 'F5') { e.preventDefault(); void loadHeader(); }
      if (e.key === 'F6') { e.preventDefault(); setActiveTab('pending'); }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keydown', onFn);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keydown', onFn);
    };
  }, [navigate, setActiveTab, loadHeader]);

  const offlinePrinters = printers.filter(
    p => !p.online || !p.lastHeartbeat ||
      nowMs - new Date(p.lastHeartbeat).getTime() >= 3 * 60_000,
  ).length;

  // inTopBar = rendered inside the (light) top bar on wide screens; otherwise its own row.
  // Only the layout differs — colours are the same light style in both places.
  const actionCls = (dark: boolean) => dark
    ? 'rounded-lg border border-white/15 p-1.5 text-white/55 transition hover:bg-white/[0.08] hover:text-white'
    : 'rounded-lg border border-border p-1.5 text-ink/40 hover:bg-mist hover:text-ink/70';

  const headerBar = (inTopBar: boolean) => (
    <div className={`flex min-w-0 items-center gap-3 ${inTopBar ? 'flex-1' : ''}`}>
      {/* Profile chip (cashier / waiter only) */}
      {!isAdmin && <button
        type="button"
        onClick={() => setActiveTab('profile')}
        className={`flex shrink-0 items-center gap-2 rounded-lg px-1.5 py-1 transition hover:bg-mist`}
        title="My Profile"
      >
        <div className={`flex shrink-0 items-center justify-center rounded-full bg-brand/10 font-bold text-brand ${inTopBar ? 'h-7 w-7 text-xs' : 'h-8 w-8 text-sm'}`}>
          {identity.name.charAt(0).toUpperCase()}
        </div>
        <div className={`text-left ${inTopBar ? 'hidden xl:block' : 'hidden sm:block'}`}>
          <p className="text-xs font-semibold leading-tight text-ink">{identity.name}</p>
          <p className="text-[10px] text-ink/45">
            {identity.code && `${identity.code} · `}
            {shift?.status === 'open'
              ? `Shift open · ${new Date(shift.openedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`
              : 'No active shift'}
          </p>
        </div>
      </button>}

      {/* KPI strip — natural width first; only scrolls if even the shrunk search can't make room */}
      <div className="min-w-0 overflow-x-auto">
        <HeaderKpi
          platforms={isAdmin ? [] : platforms}
          onOpenOnline={() => setActiveTab('online-orders')}
          offlinePrinters={offlinePrinters}
          totalPrinters={printers.length}
          dark={false}
          compact={inTopBar}
        />
      </div>

      {/* Jump to a screen by name */}
      {!isAdmin && <CashierQuickSearch />}

      {/* Actions */}
      {/* Pinned to the right end, next to the top bar's own buttons */}
      <div className="ml-auto flex items-center gap-1.5 shrink-0">
        {/* The app's top bar always has refresh and sign-out, at every screen width, so the cashier
            header no longer repeats them (top-bar refresh reloads this whole screen, header figures
            included; F5 still refreshes the figures). The alerts list stays: the top bar's bell only
            counts new orders. */}
        {!isAdmin && <AlertsMenu />}
        <button type="button" onClick={openCustomerDisplay} className={actionCls(false)} title="Customer Display (second screen)" aria-label="Open customer display">
          <Monitor size={13} />
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex h-full flex-col">
      {/* ── Header: in the top bar on wide screens, its own row otherwise ──── */}
      {topBarSlot
        ? createPortal(headerBar(true), topBarSlot)
        : (
          <header className="shrink-0 border-b border-border bg-canvas px-4 py-2.5">
            {headerBar(false)}
          </header>
        )}

      {/* ── Offline banner ─────────────────────────────────────────────────── */}
      <div className="shrink-0 px-4 pt-2">
        <OfflineBanner
          socketConnected={socketConnected}
          summary={orderSync.summary}
          syncing={orderSync.syncing}
          onSyncNow={orderSync.syncNow}
          onRetryFailed={id => void orderSync.retryFailed(id)}
        />
      </div>

      {/* ── Panel content ───────────────────────────────────────────────────── */}
      <main className="min-h-0 flex-1 overflow-y-auto p-4">
        {activeTab === 'dashboard'  && <DashboardPanel onlineOrdersEnabled={onlineOrdersEnabled} />}
        {activeTab === 'new-order'  && <NewOrderPanel />}
        {activeTab === 'pending'    && <PendingBillsPanel />}
        {activeTab === 'hold'       && <HoldBillPanel />}
        {activeTab === 'tables'     && <CashierTablePanel />}
        {activeTab === 'kitchen'       && <KitchenStatusPanel />}
        {activeTab === 'online-orders' && <OnlineOrdersPanel />}
        {activeTab === 'shift'         && <ShiftPanel />}
        {activeTab === 'drawer'     && <CashDrawerPanel />}
        {activeTab === 'search'     && <BillSearchPanel />}
        {activeTab === 'customers'  && <CustomerPanel />}
        {activeTab === 'printers'    && <PrinterPanel />}
        {activeTab === 'profile'       && <CashierProfilePanel />}
        {activeTab === 'permissions'   && <PermissionsPanel />}
        {activeTab === 'z-report'      && <ZReportView shiftId={selectedShiftId} />}
        {activeTab === 'shift-history' && <ShiftHistoryPanel />}
      </main>
    </div>
  );
}
