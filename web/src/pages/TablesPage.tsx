import { useState, useEffect, useCallback } from 'react';
import {
  Plus, Pencil, Trash2, LayoutGrid, Users,
  RefreshCw, X, Check, Search, MoreHorizontal, DoorOpen, UserCheck,
} from 'lucide-react';
import { TABLE_SHAPES, type Table, type TableShape } from '../types';
import {
  fetchTables, createTable, updateTable, deleteTable,
  fetchOpenSessions, openSession, setTableStatus,
} from '../api/tables';
import { fetchSessionBill, markGuestLeft, closeSession } from '../api/billing';
import { cancelOrder } from '../api/orders';
import { ApiError } from '../api/client';
import { sumDue } from '../utils/counterBilling';
import { useSettings } from '../context/SettingsContext';
import type { BillingOrder } from '../types';
import { Spinner } from '../components/ui/Spinner';
import { StatusChip } from '../components/ui/StatusChip';
import { useAuth } from '../context/AuthContext';
import { useShortcut } from '../hooks/useShortcut';
import { outsideClose } from '../utils/outsideClose';

// ── Form state ────────────────────────────────────────────────────────────────

interface FormState {
  number:   string;
  name:     string;
  capacity: string;
  shape:    TableShape;
}

// Outline of the table's shape, drawn to scale-ish (no lucide icon for oval).
const SHAPE_CLS: Record<TableShape, string> = {
  square:    'h-3.5 w-3.5 rounded-[3px]',
  round:     'h-3.5 w-3.5 rounded-full',
  rectangle: 'h-3 w-5 rounded-[3px]',
  oval:      'h-3 w-5 rounded-full',
};

function ShapeIcon({ shape }: { shape: TableShape }) {
  return (
    <span className="flex h-4 w-5 shrink-0 items-center justify-center" aria-hidden>
      <span className={`border-2 border-brand ${SHAPE_CLS[shape] ?? SHAPE_CLS.square}`} />
    </span>
  );
}

const BLANK: FormState = { number: '', name: '', capacity: '4', shape: 'square' };

function formFromTable(t: Table): FormState {
  return {
    number:   String(t.number),
    name:     t.name || `T${t.number}`,
    capacity: String(t.capacity),
    shape:    t.shape,
  };
}

const INPUT =
  'block w-full rounded-lg border border-border bg-canvas px-3 py-2 text-sm text-ink outline-none focus:border-brand/50 focus:ring-1 focus:ring-brand/20';

// ── TableDrawer — add / edit ──────────────────────────────────────────────────

interface TableDrawerProps {
  table:   Table | null;          // null = add mode
  onSave(values: FormState): void;
  onClose(): void;
  saving:  boolean;
  error:   string | null;
}

function TableDrawer({ table, onSave, onClose, saving, error }: TableDrawerProps) {
  const [form, setForm]               = useState<FormState>(() => table ? formFromTable(table) : BLANK);
  const [nameTouched, setNameTouched] = useState(!!table);  // edit: name already set

  function handleNumberChange(val: string) {
    setForm(prev => ({
      ...prev,
      number: val,
      name:   nameTouched ? prev.name : `T${val}`,
    }));
  }

  function handleNameChange(val: string) {
    setNameTouched(true);
    setForm(prev => ({ ...prev, name: val }));
  }

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm(prev => ({ ...prev, [key]: value }));
  }

  const isValid = !!(form.number && form.name.trim() && form.capacity);

  useShortcut('Escape', onClose);
  useShortcut('Enter', () => { if (isValid && !saving) onSave(form); }, isValid && !saving);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/40"
      {...outsideClose(onClose)}
    >
      <div
        className="flex h-full w-full max-w-sm flex-col bg-canvas shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        {/* Drawer header */}
        <div className="flex shrink-0 items-center justify-between border-b border-border bg-ink px-5 py-3 text-white">
          <h2 className="text-sm font-semibold">
            {table ? `Edit — ${table.name || `T${table.number}`}` : 'Add Table'}
          </h2>
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-white/40 hover:bg-white/10"
          >
            <X size={16} />
          </button>
        </div>

        {/* Drawer body */}
        <div className="flex-1 overflow-y-auto px-5 py-5">
          {error && (
            <p className="mb-4 rounded-lg bg-brand/10 px-3 py-2 text-xs text-brand">{error}</p>
          )}

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-ink/50">
                Number <span className="text-brand">*</span>
              </label>
              <input
                type="number"
                min={1}
                value={form.number}
                onChange={e => handleNumberChange(e.target.value)}
                placeholder="1"
                className={INPUT}
                autoFocus
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-ink/50">
                Name <span className="text-brand">*</span>
              </label>
              <input
                type="text"
                value={form.name}
                onChange={e => handleNameChange(e.target.value)}
                placeholder="T1"
                className={INPUT}
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-ink/50">
                Capacity <span className="text-brand">*</span>
              </label>
              <input
                type="number"
                min={1}
                max={50}
                value={form.capacity}
                onChange={e => set('capacity', e.target.value)}
                placeholder="4"
                className={INPUT}
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-ink/50">Shape</label>
              <select
                value={form.shape}
                onChange={e => set('shape', e.target.value as FormState['shape'])}
                className={INPUT}
              >
                {TABLE_SHAPES.map(s => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
            </div>
          </div>

          <p className="mt-4 text-[11px] text-ink/30">
            <span className="text-brand">*</span> Required fields
          </p>
        </div>

        {/* Drawer footer */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border bg-mist px-5 py-3">
          <button
            onClick={onClose}
            className="rounded-lg border border-border px-4 py-2 text-xs font-medium text-ink/50 hover:bg-ink/5"
          >
            Cancel
          </button>
          <button
            onClick={() => { if (isValid) onSave(form); }}
            disabled={!isValid || saving}
            className="flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand/90 disabled:opacity-50"
          >
            <Check size={13} />
            {saving ? 'Saving…' : table ? 'Save Changes' : 'Add Table'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── DeleteDialog ──────────────────────────────────────────────────────────────

interface DeleteDialogProps {
  table:     Table;
  onConfirm(): void;
  onCancel(): void;
  saving:    boolean;
}

function DeleteDialog({ table, onConfirm, onCancel, saving }: DeleteDialogProps) {
  useShortcut('Escape', onCancel);
  const label = table.name || `T${table.number}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
      <div className="w-full max-w-sm rounded-2xl bg-canvas p-6 shadow-2xl">
        <h3 className="mb-2 text-sm font-semibold text-ink">Delete Table {label}?</h3>
        <p className="mb-5 text-xs leading-relaxed text-ink/50">
          This will permanently remove the table from your restaurant
          configuration. Active sessions must be closed before deleting.
        </p>
        <div className="flex justify-end gap-2">
          <button
            onClick={onCancel}
            className="rounded-lg border border-border px-4 py-2 text-xs font-medium text-ink/50 hover:bg-ink/5"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            disabled={saving}
            className="rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand/90 disabled:opacity-50"
          >
            {saving ? 'Deleting…' : 'Delete Table'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── ReleaseDialog — mark an occupied table available ─────────────────────────
// Admin release, same rules as the Dashboard billing panel: kitchen orders are
// cancelled, unpaid guests are marked left (orders kept, never deleted), the
// session is closed. Shows exactly what will happen before confirming.

const KITCHEN = new Set(['pending', 'preparing', 'ready']);

interface ReleasePlan {
  sessionId:      string | null;
  kitchenOrders:  BillingOrder[];
  unpaidServed:   number;
  activeGuestIds: string[];
}

function ReleaseDialog({ table, sym, onDone, onCancel }: {
  table: Table; sym: string; onDone(): void; onCancel(): void;
}) {
  useShortcut('Escape', onCancel);
  const label = table.name || `T${table.number}`;
  const [plan, setPlan]       = useState<ReleasePlan | null>(null);
  const [err, setErr]         = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  // Server said a bill is still unpaid: show it, and the next press frees the table anyway.
  const [unpaidMsg, setUnpaidMsg] = useState<string | null>(null);

  useEffect(() => {
    let off = false;
    (async () => {
      try {
        const sessions = await fetchOpenSessions();
        const s = sessions.find(x => x._id === table.currentSessionId)
               ?? sessions.find(x => x.tableNumber === String(table.number));
        if (!s) {
          if (!off) setPlan({ sessionId: null, kitchenOrders: [], unpaidServed: 0, activeGuestIds: [] });
          return;
        }
        const bill   = await fetchSessionBill(s._id);
        const active = bill.guests.filter(g => g.guest.status === 'active');
        const orders = active.flatMap(g => g.orders);
        if (!off) setPlan({
          sessionId:      s._id,
          kitchenOrders:  orders.filter(o => KITCHEN.has(o.status ?? '')),
          unpaidServed:   sumDue(orders.filter(o => !KITCHEN.has(o.status ?? ''))),
          activeGuestIds: active.map(g => g.guest._id),
        });
      } catch (e) {
        if (!off) setErr(e instanceof Error ? e.message : 'Could not read this table');
      }
    })();
    return () => { off = true; };
  }, [table]);

  async function confirm() {
    if (!plan) return;
    setWorking(true); setErr(null);
    try {
      if (plan.sessionId) {
        for (const o of plan.kitchenOrders) await cancelOrder(o._id, 'Table marked available');
        for (const gid of plan.activeGuestIds) {
          try { await markGuestLeft(plan.sessionId, gid); }
          catch (e) { if (!(e instanceof Error && /already/i.test(e.message))) throw e; }
        }
        await closeSession(plan.sessionId, { freeTable: true });
      } else {
        // No dining session — free it by hand (stays busy after payment until someone does)
        try {
          await setTableStatus(table._id, 'available', { force: !!unpaidMsg });
        } catch (e) {
          if (e instanceof ApiError && e.code === 'UNPAID_BILL') {
            setUnpaidMsg(e.message);
            setWorking(false);
            return;
          }
          throw e;
        }
      }
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not release the table');
      setWorking(false);
    }
  }

  const kitchenTotal = plan?.kitchenOrders.reduce((t, o) => t + o.grandTotal, 0) ?? 0;
  const nothingOwed  = !!plan && plan.kitchenOrders.length === 0 && plan.unpaidServed < 0.01;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
      <div className="w-full max-w-sm rounded-2xl bg-canvas p-6 shadow-2xl">
        <h3 className="mb-2 text-sm font-semibold text-ink">Mark Table {label} available?</h3>
        {!plan && !err && <div className="flex justify-center py-6"><Spinner /></div>}
        {plan && (
          nothingOwed ? (
            <p className="mb-5 text-xs leading-relaxed text-ink/55">
              Nothing is owed on this table. It will show as free and can be seated again.
            </p>
          ) : (
            <>
              <p className="mb-3 text-xs leading-relaxed text-ink/55">
                Frees the table without taking payment. This can’t be undone.
              </p>
              <div className="mb-5 space-y-2 rounded-xl border border-border bg-mist px-4 py-3 text-xs">
                <div className="flex justify-between gap-3">
                  <span className="text-ink/55">Kitchen orders to cancel</span>
                  <span className="font-semibold tabular-nums text-ink">
                    {plan.kitchenOrders.length}{plan.kitchenOrders.length > 0 && ` · ${sym}${Math.round(kitchenTotal).toLocaleString('en-IN')}`}
                  </span>
                </div>
                {plan.unpaidServed >= 0.01 && (
                  <div className="flex justify-between gap-3 border-t border-border pt-2">
                    <span className="font-medium text-red-600">Served but unpaid (not collected)</span>
                    <span className="font-bold tabular-nums text-red-600">{sym}{Math.round(plan.unpaidServed).toLocaleString('en-IN')}</span>
                  </div>
                )}
              </div>
            </>
          )
        )}
        {unpaidMsg && (
          <p data-testid="release-unpaid" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {unpaidMsg} The bill stays in Pending Bills.
          </p>
        )}
        {err && <p className="mb-4 rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-xs text-red-600">{err}</p>}
        <div className="flex justify-end gap-2">
          <button onClick={onCancel} disabled={working}
            className="rounded-lg border border-border px-4 py-2 text-xs font-medium text-ink/50 hover:bg-ink/5">
            Cancel
          </button>
          <button onClick={() => void confirm()} disabled={!plan || working}
            className={`rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 ${nothingOwed ? 'bg-action hover:bg-action-press' : 'bg-red-600 hover:bg-red-700'}`}>
            {working ? 'Releasing…' : unpaidMsg ? 'Free anyway' : 'Mark Available'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Card border by status ─────────────────────────────────────────────────────

function cardBorderCls(status: Table['status']): string {
  switch (status) {
    case 'occupied': return 'border-green-300/70';
    case 'reserved': return 'border-amber-300/70';
    case 'inactive': return 'border-dashed border-ink/20';
    default:         return 'border-border';
  }
}

// ── TablesPage ────────────────────────────────────────────────────────────────

export function TablesPage() {
  const { role } = useAuth();
  const isAdmin  = role === 'admin';

  const [tables,  setTables]  = useState<Table[]>([]);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState<string | null>(null);
  const [saving,  setSaving]  = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);

  const [drawerMode,   setDrawerMode]   = useState<'add' | 'edit' | null>(null);
  const [editTarget,   setEditTarget]   = useState<Table | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Table | null>(null);
  const [releaseTarget, setReleaseTarget] = useState<Table | null>(null);
  const { settings } = useSettings();
  const sym = settings?.currencySymbol ?? '₹';
  const [moreOpen,     setMoreOpen]     = useState<string | null>(null);
  const [search,       setSearch]       = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const visible = tables.filter(t => {
    const q = search.trim().toLowerCase();
    const matchSearch = !q || t.name.toLowerCase().includes(q) || String(t.number).includes(q);
    const matchStatus = !statusFilter || t.status === statusFilter;
    return matchSearch && matchStatus;
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setTables(await fetchTables());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load tables');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  // Close the ⋮ dropdown when clicking outside
  useEffect(() => {
    if (!moreOpen) return;
    const handler = (e: MouseEvent) => {
      if (!(e.target as Element).closest('.more-menu-root')) setMoreOpen(null);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [moreOpen]);

  // ── Drawer helpers ──

  function openAddDrawer() {
    setDrawerMode('add');
    setEditTarget(null);
    setFormErr(null);
    setMoreOpen(null);
  }

  function openEditDrawer(t: Table) {
    setDrawerMode('edit');
    setEditTarget(t);
    setFormErr(null);
    setMoreOpen(null);
  }

  function closeDrawer() {
    setDrawerMode(null);
    setEditTarget(null);
    setFormErr(null);
  }

  // ── API handlers ──

  async function handleSave(form: FormState) {
    setFormErr(null);
    setSaving(true);
    try {
      if (drawerMode === 'add') {
        await createTable({
          number:   parseInt(form.number),
          name:     form.name.trim(),
          capacity: parseInt(form.capacity),
          shape:    form.shape,
        });
      } else if (editTarget) {
        await updateTable(editTarget._id, {
          number:   parseInt(form.number),
          name:     form.name.trim(),
          capacity: parseInt(form.capacity),
          shape:    form.shape,
        });
      }
      closeDrawer();
      void load();
    } catch (e) {
      setFormErr(e instanceof Error ? e.message : 'Failed to save table');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await deleteTable(deleteTarget._id);
      setDeleteTarget(null);
      void load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to delete table');
      setDeleteTarget(null);
    } finally {
      setSaving(false);
    }
  }

  /** Seat guests: opens a dining session, which marks the table occupied. */
  async function handleOccupy(t: Table) {
    setMoreOpen(null);
    setError(null);
    try {
      await openSession(t._id);
    } catch (e) {
      // 409 = already has a session — the reload shows it as occupied
      if (!(e instanceof Error && /already/i.test(e.message))) {
        setError(e instanceof Error ? e.message : 'Could not mark the table occupied');
      }
    }
    void load();
  }

  const hasFilter = !!(search || statusFilter);

  return (
    <div className="flex h-full flex-col">

      {/* ── Header ─────────────────────────────────────────────────────── */}
      <div className="flex shrink-0 flex-col gap-3 border-b border-border bg-canvas px-5 py-3">

        {/* Title row */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-base font-semibold text-ink">Tables</h1>
            <p className="text-xs text-ink/40">
              {loading ? '…' : `${tables.length} table${tables.length !== 1 ? 's' : ''} configured`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => void load()}
              disabled={loading}
              aria-label="Refresh tables"
              className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs text-ink/40 transition-colors hover:bg-ink/5 hover:text-ink/70 disabled:opacity-40"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              Refresh
            </button>
            {isAdmin && (
              <button
                onClick={openAddDrawer}
                data-coach="tables"
                className="flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-brand/90"
              >
                <Plus size={13} />
                Add Table
              </button>
            )}
          </div>
        </div>

        {/* Search + filter row */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink/40" />
            <input
              type="search"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search tables…"
              aria-label="Search tables"
              className="search-input h-8 w-44 pl-8 pr-3 text-xs"
            />
          </div>

          <select
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value)}
            aria-label="Filter by status"
            className="h-8 rounded-lg border border-border bg-canvas px-2 text-xs text-ink/60 outline-none focus:border-brand/50"
          >
            <option value="">All Statuses</option>
            <option value="available">Available</option>
            <option value="occupied">Occupied</option>
            <option value="reserved">Reserved</option>
            <option value="inactive">Inactive</option>
          </select>

          {hasFilter && (
            <button
              onClick={() => { setSearch(''); setStatusFilter(''); }}
              className="text-xs text-ink/40 hover:text-ink/70"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* ── Content ────────────────────────────────────────────────────── */}
      <div className="flex-1 overflow-y-auto p-5">

        {error && (
          <div className="mb-4 rounded-lg border border-brand/20 bg-brand/10 px-4 py-3 text-sm text-brand">
            {error}
          </div>
        )}

        {loading && tables.length === 0 ? (
          <div className="flex h-48 items-center justify-center">
            <Spinner size="lg" />
          </div>

        ) : tables.length === 0 ? (
          <div className="flex h-64 flex-col items-center justify-center text-center">
            <LayoutGrid size={40} className="mb-3 text-ink/15" />
            <p className="text-sm font-medium text-ink/40">No tables configured yet</p>
            <p className="mt-1 max-w-xs text-xs text-ink/30">
              Add your first table to start managing your restaurant floor.
            </p>
            {isAdmin && (
              <button
                onClick={openAddDrawer}
                data-coach="tables"
                className="mt-4 flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand/90"
              >
                <Plus size={13} /> Add Table
              </button>
            )}
          </div>

        ) : visible.length === 0 ? (
          <div className="flex h-48 flex-col items-center justify-center text-center">
            <p className="text-sm text-ink/40">No tables match your filters</p>
            <button
              onClick={() => { setSearch(''); setStatusFilter(''); }}
              className="mt-2 text-xs font-semibold text-brand hover:underline"
            >
              Clear filters
            </button>
          </div>

        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {visible.map(table => {
              const label = table.name || `T${table.number}`;
              return (
                <div
                  key={table._id}
                  className={`rounded-xl border bg-canvas p-4 transition-shadow hover:shadow-sm ${cardBorderCls(table.status)}`}
                >
                  {/* Top: shape + name + status chip */}
                  <div className="mb-3 flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span title={TABLE_SHAPES.find(s => s.value === table.shape)?.label}>
                        <ShapeIcon shape={table.shape} />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-ink">{label}</p>
                        <p className="text-[10px] text-ink/35">#{table.number}</p>
                      </div>
                    </div>
                    <StatusChip status={table.status} size="xs" />
                  </div>

                  {/* Middle: capacity */}
                  <div className="flex items-center gap-1.5 text-xs text-ink/50">
                    <Users size={11} />
                    <span>{table.capacity} seat{table.capacity !== 1 ? 's' : ''}</span>
                  </div>

                  {/* Bottom: admin actions */}
                  {isAdmin && (
                    <div className="mt-3 flex items-center justify-between border-t border-border pt-3">
                      <button
                        onClick={() => openEditDrawer(table)}
                        className="flex items-center gap-1.5 text-xs text-ink/45 transition-colors hover:text-ink"
                      >
                        <Pencil size={11} />
                        Edit
                      </button>

                      {/* ⋮ More dropdown */}
                      <div className="more-menu-root relative">
                        <button
                          onClick={() => setMoreOpen(moreOpen === table._id ? null : table._id)}
                          aria-label="More options"
                          aria-expanded={moreOpen === table._id}
                          aria-haspopup="menu"
                          className="rounded-lg p-1 text-ink/35 transition-colors hover:bg-ink/5 hover:text-ink/70"
                        >
                          <MoreHorizontal size={15} />
                        </button>

                        {moreOpen === table._id && (
                          <div
                            role="menu"
                            // Opens upward: it's shorter than the card, so it never runs off the last row.
                            className="more-menu-root absolute bottom-full right-0 z-20 mb-1 min-w-[152px] overflow-hidden rounded-lg border border-border bg-canvas shadow-lg"
                          >
                            <button
                              role="menuitem"
                              onClick={() => openEditDrawer(table)}
                              className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-ink/70 hover:bg-mist"
                            >
                              <Pencil size={12} />
                              Edit Table
                            </button>
                            {table.status === 'occupied' ? (
                              <button
                                role="menuitem"
                                onClick={() => { setMoreOpen(null); setReleaseTarget(table); }}
                                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-ink/70 hover:bg-mist"
                              >
                                <DoorOpen size={12} />
                                Mark Available
                              </button>
                            ) : table.status !== 'inactive' && (
                              <button
                                role="menuitem"
                                onClick={() => void handleOccupy(table)}
                                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-ink/70 hover:bg-mist"
                              >
                                <UserCheck size={12} />
                                Mark Occupied
                              </button>
                            )}
                            <div className="mx-2 border-t border-border" />
                            <button
                              role="menuitem"
                              onClick={() => { setMoreOpen(null); setDeleteTarget(table); }}
                              className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-brand hover:bg-brand/5"
                            >
                              <Trash2 size={12} />
                              Delete Table
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── Drawer ─────────────────────────────────────────────────────── */}
      {drawerMode !== null && (
        <TableDrawer
          table={drawerMode === 'edit' ? editTarget : null}
          onSave={values => void handleSave(values)}
          onClose={closeDrawer}
          saving={saving}
          error={formErr}
        />
      )}

      {/* ── Mark available (release) dialog ─────────────────────────────── */}
      {releaseTarget !== null && (
        <ReleaseDialog
          table={releaseTarget}
          sym={sym}
          onDone={() => { setReleaseTarget(null); void load(); }}
          onCancel={() => setReleaseTarget(null)}
        />
      )}

      {/* ── Delete dialog ───────────────────────────────────────────────── */}
      {deleteTarget !== null && (
        <DeleteDialog
          table={deleteTarget}
          onConfirm={() => void handleDelete()}
          onCancel={() => setDeleteTarget(null)}
          saving={saving}
        />
      )}
    </div>
  );
}
