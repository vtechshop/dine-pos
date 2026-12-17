import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  Search, ShoppingCart, X, Plus, Minus, Trash2,
  UtensilsCrossed, ShoppingBag, Truck, ChevronRight, ChevronLeft,
  AlertCircle, Check, Loader2, Star, ScanBarcode, ConciergeBell,
  Ban, Pencil, MoreHorizontal, Banknote, Smartphone, CreditCard, SplitSquareHorizontal, Heart,
  LayoutGrid, List, Tag, User, Phone, FileText, MapPin, Users, Bike, ChefHat,
} from 'lucide-react';
import { useCashier, calcCartTotals, type CartItem, type HeldBill } from '../../context/CashierContext';
import { ModifierDialog, type ModifierResult } from './ModifierDialog';
import { useSettings } from '../../context/SettingsContext';
import { useAuth } from '../../context/AuthContext';
import { fetchProducts, fetchCategories, setProductAvailability } from '../../api/products';
import { fetchTables } from '../../api/tables';
import { createOrder, completeOrder } from '../../api/orders';
import { validateCoupon, type CouponValidateResult } from '../../api/coupons';
import { checkGiftVoucher } from '../../api/giftVouchers';
import { lookupCustomer } from '../../api/loyalty';
import type { LoyaltyLookupResult } from '../../api/loyalty';
import { enqueueOrder, newOfflineId, afterCreateFor } from '../../utils/offlineQueue';
import { printBill } from '../../utils/printBill';
import { categoryEmoji } from '../../utils/categoryEmoji';
import { useIsOnline } from './OfflineBanner';
import { classifySyncError } from '../../sync/syncEngine';
import {
  cacheProducts, cacheCategories,
  getLocalProducts, getLocalCategories,
  getSyncMeta, setSyncMeta,
} from '../../db/productCache';
import { fetchProductSalesReport } from '../../api/reports';
import { useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import { useCashierPermissions } from '../../hooks/useCashierPermissions';
import type { Product, Category, Table } from '../../types';
import type { ProductSalesRow } from '../../types/reports';
import { formatMoney } from '../../utils/money';
import { istDateString } from '../../utils/istDate';

// ── Helpers ───────────────────────────────────────────────────────────────────

// Show paise when the amount has them, so the screen matches the total that is saved
// (₹493.50 is shown as ₹493.50, not rounded up to ₹494).
function fmtINR(sym: string, n: number) {
  return formatMoney(sym, n);
}

type OrderType = 'dine-in' | 'takeaway' | 'delivery';
type PayMethod = 'cash' | 'upi' | 'card' | 'split';

interface DineInMeta { tableId: string; tableNumber: string; guestCount: string; notes: string; customerName: string; phone: string }
interface TakeAwayMeta { customerName: string; phone: string; notes: string }
interface DeliveryMeta { customerName: string; phone: string; address: string; deliveryPartner: string; deliveryCharge: string; notes: string }

// ── Order type selector ───────────────────────────────────────────────────────

function TypeTab({ active, icon, label, onClick }: { active: boolean; icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
        active ? 'bg-brand text-white shadow-sm' : 'text-ink/60 hover:bg-mist'
      }`}
    >
      {icon}
      {label}
    </button>
  );
}

/** Keep a typed / pasted mobile number to its 10 digits ("+91 98765 43210" → "9876543210"). */
function cleanPhone(raw: string): string {
  let d = raw.replace(/\D/g, '');
  if (d.length > 10 && d.startsWith('91')) d = d.slice(2);
  if (d.length > 10 && d.startsWith('0')) d = d.slice(1);
  return d.slice(0, 10);
}
const isPhone10 = (v: string) => /^\d{10}$/.test(v);
/** Red border while a number is started but not yet 10 digits */
const phoneCls = (v: string, base: string) =>
  v.length > 0 && !isPhone10(v) ? base.replace('border-border', 'border-red-300') + ' bg-red-50/40' : base;

// ── Product card ──────────────────────────────────────────────────────────────

function VegMark({ isVeg, className = '' }: { isVeg: boolean; className?: string }) {
  return (
    <span title={isVeg ? 'Veg' : 'Non-veg'} className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border bg-white ${isVeg ? 'border-green-600' : 'border-red-600'} ${className}`}>
      <span className={`block h-1.5 w-1.5 rounded-full ${isVeg ? 'bg-green-600' : 'bg-red-600'}`} />
    </span>
  );
}

function ProductCard({
  product, onAdd, onToggleFav, isFav, sym, cartQty = 0, onDec, onToggleStock, layout = 'grid',
}: {
  /** Mark the dish in / out of stock (cashier, kitchen, admin) */
  onToggleStock?: (p: Product) => void;
  /** How many of this dish are in the order (all its lines) */
  cartQty?: number;
  /** Take one off; undefined when the dish has several different lines (sizes / add-ons) */
  onDec?: () => void;
  product: Product;
  onAdd: (p: Product) => void;
  onToggleFav: (id: string) => void;
  isFav: boolean;
  sym: string;
  layout?: 'grid' | 'list';
}) {
  const isVeg = product.isVeg !== false;
  const [imgFailed, setImgFailed] = useState(false);
  const showImg = !!product.image && !imgFailed;
  const variantCount = (product.variants ?? []).length;
  const options = variantCount > 0 || (product.modifierGroups ?? []).length > 0;
  const out = !product.isAvailable;
  const list = layout === 'list';
  const atStock = typeof product.stock === 'number' && product.stock >= 0 && cartQty >= product.stock;

  const photo = (
    showImg ? (
      <img
        src={product.image}
        alt=""
        loading="lazy"
        decoding="async"
        onError={() => setImgFailed(true)}
        className={`h-full w-full object-cover transition duration-300 ${out ? 'grayscale' : 'group-hover:scale-[1.03]'}`}
      />
    ) : (
      <span aria-hidden className="flex h-full w-full items-center justify-center text-ink/20">
        <ConciergeBell size={list ? 18 : 34} strokeWidth={1.25} />
      </span>
    )
  );

  // − qty + once the dish is in the order; otherwise a small "+" (part of the card's Add button)
  const stepper = (
    <div className="flex items-center overflow-hidden rounded-md border border-border-strong bg-canvas text-ink shadow-sm">
      <button
        type="button"
        onClick={onDec}
        disabled={!onDec}
        aria-label={`Remove one ${product.name}`}
        title={onDec ? 'Remove one' : 'This dish has different sizes / add-ons in the order — change them in Order Summary'}
        className="flex h-7 w-7 items-center justify-center text-brand transition-colors hover:bg-beige active:bg-sun/40 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Minus size={13} />
      </button>
      <span aria-label={`${cartQty} in order`} className="min-w-[1.5rem] text-center text-xs font-bold tabular-nums">{cartQty}</span>
      <button
        type="button"
        onClick={() => onAdd(product)}
        // Phase 5 · Batch 6 (P4-INV-03): a counted dish cannot go past its stock
        disabled={atStock}
        aria-label={`Add one more ${product.name}`}
        title={atStock ? `Only ${product.stock} left` : options ? 'Add another (choose size / add-ons)' : 'Add one more'}
        className="flex h-7 w-7 items-center justify-center text-brand transition-colors hover:bg-beige active:bg-sun/40 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Plus size={13} />
      </button>
    </div>
  );
  const plusMark = (
    <span aria-hidden className={`flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-xs font-semibold shadow-sm ${out ? 'border-border bg-mist text-ink/35' : 'border-border-strong bg-canvas text-brand group-hover:border-brand group-hover:bg-beige'}`}>
      <Plus size={13} strokeWidth={2.5} />Add
    </span>
  );

  // Favourite + "mark out of stock": small round buttons on the photo (always shown on touch screens)
  const cornerButtons = (
    <div className={list ? 'flex shrink-0 flex-row gap-1' : 'absolute right-1.5 top-1.5 z-[1] flex flex-col gap-1'}>
      <button
        type="button"
        onClick={() => onToggleFav(product._id)}
        className={`flex h-6 w-6 items-center justify-center rounded-full bg-white/90 text-ink/40 shadow-sm transition hover:text-red-500 ${isFav ? '' : 'opacity-0 focus:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100'}`}
        aria-label={isFav ? 'Remove from favorites' : 'Add to favorites'}
      >
        <Heart size={12} className={isFav ? 'fill-red-500 text-red-500' : ''} />
      </button>
      {!out && onToggleStock && (
        <button
          type="button"
          onClick={() => onToggleStock(product)}
          title="In stock — tap to mark out of stock"
          aria-label={`Mark ${product.name} out of stock`}
          className="flex h-6 w-6 items-center justify-center rounded-full bg-white/90 text-ink/40 opacity-0 shadow-sm transition hover:text-red-500 focus:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
        >
          <Ban size={12} />
        </button>
      )}
    </div>
  );
  // Out of stock: red label where the veg mark sits; tap it to bring the dish back
  const outBadge = out && (
    <button
      type="button"
      onClick={() => onToggleStock?.(product)}
      disabled={!onToggleStock}
      title="Out of stock — tap to mark back in stock"
      aria-label={`Mark ${product.name} back in stock`}
      className={`${list ? '' : 'absolute left-1.5 top-1.5 z-[1]'} rounded-md bg-red-600 px-1.5 py-0.5 text-[10px] font-semibold text-white shadow-sm disabled:cursor-default`}
    >
      Out of Stock
    </button>
  );

  if (list) {
    return (
      <div className={`group relative flex items-center gap-3 rounded-xl border bg-canvas px-2.5 py-2 shadow-sm transition ${
        out ? 'border-border bg-ivory/60' : cartQty > 0 ? 'border-brand/60 ring-1 ring-brand/25' : 'border-border hover:border-brand/40'
      }`}>
        <button
          type="button"
          onClick={() => onAdd(product)}
          disabled={out}
          aria-label={`Add ${product.name}`}
          className="flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50 disabled:cursor-not-allowed"
        >
          <span className={`relative h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-mist ${out ? 'opacity-60' : ''}`}>{photo}</span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="flex min-w-0 items-center gap-1.5">
              <VegMark isVeg={isVeg} />
              <span className="truncate text-[13px] font-semibold text-ink">{product.name}</span>
            </span>
            <span className="text-[11px] text-ink/50">
              {variantCount > 0 && `${variantCount} size${variantCount === 1 ? '' : 's'} · `}
              {product.stock !== undefined && product.stock >= 0 && product.stock <= 5 && !out && <span className="text-amber-600">Only {product.stock} left · </span>}
              {options && !out && 'Choose options'}
            </span>
          </span>
          <span className="shrink-0 text-sm font-bold text-ink">
            {variantCount > 0 && <span className="text-[11px] font-normal text-ink/50">from </span>}
            {fmtINR(sym, product.price)}
          </span>
          {!(cartQty > 0 && !out) && plusMark}
        </button>
        {outBadge}
        {!out && cartQty > 0 && stepper}
        {cornerButtons}
      </div>
    );
  }

  return (
    <div className={`group relative flex flex-col overflow-hidden rounded-xl border bg-canvas shadow-sm transition ${
      out
        ? 'border-border bg-ivory/60'
        : cartQty > 0
          ? 'border-brand/60 ring-1 ring-brand/25 hover:shadow-md'
          : 'border-border hover:border-brand/40 hover:shadow-md'
    }`}>
      <button
        type="button"
        onClick={() => onAdd(product)}
        disabled={out}
        aria-label={`Add ${product.name}`}
        className="flex flex-1 flex-col text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50 disabled:cursor-not-allowed"
      >
        {/* Photo on top (dishes without a photo show a plain cloche); veg mark on the photo */}
        <div className={`relative aspect-[4/3] w-full overflow-hidden bg-mist ${out ? 'opacity-60' : ''}`}>
          {photo}
          {!out && <VegMark isVeg={isVeg} className="absolute left-1.5 top-1.5 shadow-sm" />}
        </div>

        <div className="flex flex-1 flex-col gap-0.5 px-2.5 pb-2.5 pt-2">
          <p className={`line-clamp-2 text-[13px] font-semibold leading-tight ${out ? 'text-ink/50' : 'text-ink'}`}>{product.name}</p>
          {variantCount > 0 && (
            <p className="text-[11px] text-ink/50">{variantCount} size{variantCount === 1 ? '' : 's'}</p>
          )}
          {!out && product.stock !== undefined && product.stock >= 0 && product.stock <= 5 && (
            <p className="text-[11px] text-amber-600">Only {product.stock} left</p>
          )}
          <div className="mt-auto flex items-center justify-between gap-2 pt-1">
            <span className={`text-sm font-bold ${out ? 'text-ink/45' : 'text-ink'}`}>
              {variantCount > 0 && <span className="text-[11px] font-normal text-ink/50">from </span>}
              {fmtINR(sym, product.price)}
            </span>
            {cartQty > 0 && !out ? <span aria-hidden className="h-7 w-[5.5rem]" /> : plusMark}
          </div>
        </div>
      </button>
      {outBadge}
      {cornerButtons}
      {!out && cartQty > 0 && <div className="absolute bottom-2.5 right-2.5">{stepper}</div>}
    </div>
  );
}

/**
 * Category names as shown on this screen. Names typed in ALL CAPITALS ("CHICKEN SPECIALTIES") read as
 * shouting in a list and run to two lines; show them in title case ("Chicken Specialties"). Display
 * only — the saved name is unchanged, and mixed-case names are shown exactly as typed.
 */
function catLabel(name: string): string {
  const letters = name.replace(/[^\p{L}]/gu, '');
  if (letters.length < 4 || letters !== letters.toUpperCase()) return name;
  return name.toLowerCase().replace(/(^|[\s/&(-])(\p{L})/gu, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
}

// ── Category tile (picture + name) ──────────────────────────────────────────

// Each category tile gets its own soft colour (cycled), so cashiers find a category at a glance.
// The selected tile is mango with dark text (white on mango is too faint to read).
const CAT_TONES = [
  'border-[#FFD3BC] bg-[#FFE4D6]', // peach
  'border-[#C8EBD3] bg-[#E1F5E8]', // leaf green
  'border-[#F9D0E6] bg-[#FCE7F3]', // strawberry
  'border-[#FDE68A] bg-[#FEF3C7]', // cream gold
  'border-[#E4D2FD] bg-[#F3E8FF]', // lilac
  'border-[#C3E5FC] bg-[#E0F2FE]', // sea blue
  'border-[#FDF08A] bg-[#FEF9C3]', // lemon
] as const;

function CatTile({ active, label, image, icon, onClick, tone = 0 }: {
  active: boolean; label: string; image?: string; icon: React.ReactNode;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  /** Index into CAT_TONES (cycled); ignored for the selected tile. */
  tone?: number;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      title={label}
      className={`flex w-[5rem] shrink-0 flex-col items-center gap-1 rounded-xl border px-1 pb-1.5 pt-1.5 text-center transition ${
        active ? 'border-sun bg-sun text-ink shadow-sm' : `${CAT_TONES[tone % CAT_TONES.length]} text-ink/85 hover:border-brand/40 hover:shadow-sm`
      }`}
    >
      <span className={`flex h-11 w-11 items-center justify-center overflow-hidden rounded-lg ${active && !(image && !failed) ? 'bg-white/35 text-ink' : 'bg-white/70 text-ink/55'}`}>
        {image && !failed
          ? <img src={image} alt="" loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-cover" />
          : icon}
      </span>
      <span className="line-clamp-2 w-full text-[11px] font-semibold leading-tight">{label}</span>
    </button>
  );
}

// ── Category rail button ──────────────────────────────────────────────────────

function CatButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center gap-1.5 rounded-lg px-3 py-1.5 text-left text-xs font-semibold leading-tight transition ${
        active ? 'bg-brand text-white shadow-sm' : 'text-umber transition-colors duration-150 hover:bg-mist hover:text-coffee'
      }`}
    >
      {children}
    </button>
  );
}

// ── Cart item row ─────────────────────────────────────────────────────────────

function CartRow({ item, onQty, onRemove, onNotes, sym, image }: {
  item: CartItem;
  onQty: (id: string, qty: number) => void;
  onRemove: (id: string) => void;
  onNotes: (id: string, notes: string) => void;
  sym: string;
  image?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const [editNote, setEditNote] = useState(false);
  const unitPrice = item.price + (item.modifierTotal ?? 0);
  const total = unitPrice * item.quantity;
  const showImg = !!image && !imgFailed;

  // Photo · name and price each · − qty + · amount. A small pencil adds a note for the kitchen.
  return (
    <div className="border-b border-border/60 py-2.5 last:border-0">
      <div className="flex items-center gap-2.5">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-mist">
          {showImg ? (
            <img src={image} alt="" loading="lazy" onError={() => setImgFailed(true)} className="h-full w-full object-cover" />
          ) : (
            <ConciergeBell size={16} className="text-ink/25" aria-hidden="true" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold leading-tight text-ink" title={item.productName}>{item.productName}</p>
          {item.variantName && <p className="truncate text-[10px] text-ink/50">{item.variantName}</p>}
          {(item.selectedModifiers ?? []).map(m => (
            <p key={m.modifierOptionId} className="truncate text-[10px] text-ink/45">
              + {m.modifierOptionName}{m.modifierPrice > 0 ? ` (+${sym}${m.modifierPrice})` : ''}
            </p>
          ))}
          <div className="mt-0.5 flex items-center gap-1">
            <p className="text-[11px] text-ink/50">{fmtINR(sym, unitPrice)}</p>
            <button
              type="button"
              onClick={() => setEditNote(v => !v)}
              aria-label={item.notes ? `Edit note for ${item.productName}` : `Add note for ${item.productName}`}
              aria-expanded={editNote}
              title={item.notes ? 'Edit note' : 'Add a note for the kitchen'}
              className={`flex h-5 w-5 items-center justify-center rounded transition hover:bg-mist ${item.notes ? 'text-brand' : 'text-ink/35 hover:text-ink/70'}`}
            >
              <Pencil size={11} />
            </button>
            <button
              type="button"
              onClick={() => onRemove(item.id)}
              aria-label={`Delete ${item.productName} from the order`}
              title="Remove"
              className="flex h-5 w-5 items-center justify-center rounded text-ink/30 transition hover:bg-red-50 hover:text-red-500"
            >
              <Trash2 size={11} />
            </button>
          </div>
        </div>
        <div className="flex shrink-0 items-center overflow-hidden rounded-lg border border-border bg-canvas">
          <button
            type="button"
            onClick={() => onQty(item.id, item.quantity - 1)}
            aria-label={`Decrease quantity of ${item.productName}`}
            className="flex h-7 w-7 items-center justify-center text-ink/60 hover:bg-mist"
          >
            <Minus size={12} />
          </button>
          <span className="w-6 text-center text-xs font-semibold tabular-nums text-ink">{item.quantity}</span>
          <button
            type="button"
            onClick={() => onQty(item.id, item.quantity + 1)}
            aria-label={`Increase quantity of ${item.productName}`}
            className="flex h-7 w-7 items-center justify-center text-ink/60 hover:bg-mist"
          >
            <Plus size={12} />
          </button>
        </div>
        <span className="w-[4.25rem] shrink-0 text-right text-[13px] font-semibold tabular-nums text-ink">{fmtINR(sym, total)}</span>
      </div>

      {editNote ? (
        <div className="mt-2 flex gap-1.5 pl-[3.375rem]">
          <input
            type="text"
            value={item.notes}
            onChange={e => onNotes(item.id, e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Escape') setEditNote(false); }}
            placeholder="Item note (e.g. no onion)…"
            aria-label={`Note for ${item.productName}`}
            autoFocus
            className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-mist/60 px-2.5 text-[11px] text-ink outline-none focus:border-brand/40 focus:bg-canvas"
          />
          <button
            type="button"
            onClick={() => setEditNote(false)}
            className="h-8 rounded-lg border border-border px-2.5 text-[11px] font-semibold text-ink/70 hover:bg-mist"
          >
            Done
          </button>
        </div>
      ) : item.notes ? (
        <button
          type="button"
          onClick={() => setEditNote(true)}
          title="Edit note"
          className="mt-1 block max-w-full truncate pl-[3.375rem] text-left text-[11px] italic text-brand hover:underline"
        >
          {item.notes}
        </button>
      ) : null}
    </div>
  );
}

// ── "•••" menu: the less-used bill actions ────────────────────────────────────

interface MoreItem { key: string; label: string; hint?: string; onClick: () => void; disabled?: boolean }

function MoreMenu({ items }: { items: MoreItem[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        aria-label="More actions"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Hold, KOT & Print, Pay & Print"
        onClick={() => setOpen(o => !o)}
        className="flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-canvas text-ink/70 shadow-sm transition hover:bg-mist hover:text-ink"
      >
        <MoreHorizontal size={20} />
      </button>
      {open && (
        <div role="menu" aria-label="More actions" className="absolute bottom-full left-0 z-30 mb-2 w-60 overflow-hidden rounded-xl border border-border bg-canvas py-1 shadow-xl">
          {items.map(it => (
            <button
              key={it.key}
              type="button"
              role="menuitem"
              disabled={it.disabled}
              onClick={() => { setOpen(false); it.onClick(); }}
              className="flex w-full flex-col items-start px-3.5 py-2 text-left transition hover:bg-mist disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span className="text-sm font-semibold text-ink">{it.label}</span>
              {it.hint && <span className="text-[11px] text-ink/50">{it.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Payment window (opens from the Pay button) ───────────────────────────────

function PayDialog({
  grandTotal, sym, method, setMethod,
  splitCash, setSplitCash, splitUpi, setSplitUpi, splitCard, setSplitCard,
  cashGiven, setCashGiven, canPay, submitting, error, onPay, onClose,
}: {
  grandTotal: number; sym: string;
  method: PayMethod; setMethod: (m: PayMethod) => void;
  splitCash: string; setSplitCash: (v: string) => void;
  splitUpi: string; setSplitUpi: (v: string) => void;
  splitCard: string; setSplitCard: (v: string) => void;
  cashGiven: string; setCashGiven: (v: string) => void;
  canPay: boolean; submitting: boolean; error: string | null;
  onPay: (print: boolean) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !submitting) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, submitting]);
  const METHODS: { key: PayMethod; label: string; icon: React.ReactNode }[] = [
    { key: 'cash', label: 'Cash', icon: <Banknote size={15} /> },
    { key: 'upi', label: 'UPI', icon: <Smartphone size={15} /> },
    { key: 'card', label: 'Card', icon: <CreditCard size={15} /> },
    { key: 'split', label: 'Split', icon: <SplitSquareHorizontal size={15} /> },
  ];
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4"
      onMouseDown={e => { if (e.target === e.currentTarget && !submitting) onClose(); }}
    >
      <div role="dialog" aria-modal="true" aria-labelledby="pos-pay-title" className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-border bg-canvas p-5 shadow-2xl sm:rounded-2xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="pos-pay-title" className="text-base font-bold text-ink">Take payment</h2>
          <button type="button" onClick={onClose} disabled={submitting} aria-label="Close" className="rounded-lg p-1.5 text-ink/45 hover:bg-mist hover:text-ink">
            <X size={16} />
          </button>
        </div>
        <div className="mb-4 flex items-end justify-between rounded-xl border border-border bg-paper px-4 py-3">
          <span className="text-sm font-medium text-umber">Amount to collect</span>
          <span className="text-[1.9rem] font-extrabold leading-none tracking-tight text-coffee">{fmtINR(sym, grandTotal)}</span>
        </div>
        <div role="group" aria-label="Payment method" className="mb-3 grid grid-cols-4 gap-1.5">
          {METHODS.map(m => (
            <button
              key={m.key}
              type="button"
              aria-pressed={method === m.key}
              onClick={() => setMethod(m.key)}
              className={`flex flex-col items-center gap-1 rounded-xl border py-2.5 text-xs font-semibold transition ${
                method === m.key ? 'border-brand bg-ivory text-brand shadow-sm' : 'border-border bg-canvas text-ink/65 hover:border-mocha/50 hover:bg-ivory'
              }`}
            >
              {m.icon}
              {m.label}
            </button>
          ))}
        </div>
        <PaymentPanel
          grandTotal={grandTotal}
          sym={sym}
          method={method}
          setMethod={setMethod}
          splitCash={splitCash} setSplitCash={setSplitCash}
          splitUpi={splitUpi}   setSplitUpi={setSplitUpi}
          splitCard={splitCard} setSplitCard={setSplitCard}
          cashGiven={cashGiven} setCashGiven={setCashGiven}
          showMethods={false}
        />
        {error && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-red-100 bg-red-50 px-3 py-2">
            <AlertCircle size={13} className="text-red-500" />
            <p className="text-xs text-red-600">{error}</p>
          </div>
        )}
        <div className="mt-4 grid grid-cols-[1fr_1.5fr] gap-2">
          <button
            type="button"
            onClick={() => onPay(true)}
            disabled={submitting || !canPay}
            aria-busy={submitting}
            className="rounded-xl bg-blue-600 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-50"
          >
            Pay &amp; Print
          </button>
          <button
            type="button"
            onClick={() => onPay(false)}
            disabled={submitting || !canPay}
            aria-busy={submitting}
            className="flex items-center justify-center gap-1.5 rounded-xl bg-pay py-3 text-base font-bold text-white shadow-md transition hover:bg-teal-800 disabled:opacity-50"
          >
            {submitting ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
            Pay {fmtINR(sym, grandTotal)}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Payment sub-panel ─────────────────────────────────────────────────────────

function PaymentPanel({
  grandTotal, sym, method, setMethod,
  splitCash, setSplitCash, splitUpi, setSplitUpi, splitCard, setSplitCard,
  cashGiven, setCashGiven, showMethods = true,
}: {
  grandTotal: number; sym: string;
  method: PayMethod; setMethod: (m: PayMethod) => void;
  splitCash: string; setSplitCash: (v: string) => void;
  splitUpi: string; setSplitUpi: (v: string) => void;
  splitCard: string; setSplitCard: (v: string) => void;
  cashGiven: string; setCashGiven: (v: string) => void;
  /** false when the caller already shows the Cash / UPI / Card / Split choice */
  showMethods?: boolean;
}) {
  const METHODS: { key: PayMethod; label: string }[] = [
    { key: 'cash', label: 'Cash' },
    { key: 'upi', label: 'UPI' },
    { key: 'card', label: 'Card' },
    { key: 'split', label: 'Split' },
  ];

  const cashGivenNum = parseFloat(cashGiven) || 0;
  const change = cashGivenNum - grandTotal;
  const PRESETS = [100, 200, 500, 1000, 2000];
  const splitTotal = (parseFloat(splitCash) || 0) + (parseFloat(splitUpi) || 0) + (parseFloat(splitCard) || 0);
  const splitDiff = splitTotal - grandTotal;

  return (
    <div className="space-y-3">
      <div className={`flex gap-1 rounded-lg border border-border p-1 ${showMethods ? '' : 'hidden'}`}>
        {METHODS.map(m => (
          <button
            key={m.key}
            type="button"
            onClick={() => setMethod(m.key)}
            className={`flex-1 rounded-md py-1.5 text-xs font-semibold transition ${
              method === m.key ? 'bg-brand text-white' : 'text-ink/60 hover:bg-mist'
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {method === 'cash' && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map(p => (
              <button
                key={p}
                type="button"
                onClick={() => setCashGiven(String(p))}
                className="rounded border border-border bg-mist px-2 py-1 text-[11px] font-medium text-ink hover:bg-canvas"
              >
                {sym}{p}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setCashGiven(String(Math.ceil(grandTotal)))}
              className="rounded border border-brand/30 bg-brand/5 px-2 py-1 text-[11px] font-medium text-brand"
            >
              Exact
            </button>
          </div>
          <input
            type="number"
            value={cashGiven}
            onChange={e => setCashGiven(e.target.value)}
            placeholder="Cash received (optional — for change)"
            className="w-full rounded-lg border border-border px-3 py-2 text-sm text-ink outline-none transition focus:border-brand/50 focus:ring-2 focus:ring-brand/20"
          />
          {cashGivenNum > 0 && (
            <div className={`flex items-center justify-between rounded-lg px-3 py-2 ${
              change >= 0 ? 'bg-emerald-50 border border-emerald-200' : 'bg-red-50 border border-red-100'
            }`}>
              <span className="text-xs font-medium">{change >= 0 ? 'Change' : 'Short by'}</span>
              <span className={`text-sm font-bold ${change >= 0 ? 'text-emerald-700' : 'text-red-500'}`}>
                {fmtINR(sym, Math.abs(change))}
              </span>
            </div>
          )}
        </div>
      )}

      {(method === 'upi' || method === 'card') && (
        <div className="rounded-lg border border-border bg-mist px-3 py-3 text-center">
          <p className="text-xs text-ink/60">
            {method === 'upi' ? 'Customer scans UPI QR code.' : 'Swipe or tap card on POS terminal.'}
          </p>
          <p className="mt-1 text-sm font-semibold text-ink">Collect {fmtINR(sym, grandTotal)}</p>
        </div>
      )}

      {method === 'split' && (
        <div className="space-y-2">
          {(['cash', 'upi', 'card'] as const).map(k => (
            <div key={k} className="flex items-center gap-2">
              <label className="w-10 text-xs font-medium capitalize text-ink/60">{k}</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={k === 'cash' ? splitCash : k === 'upi' ? splitUpi : splitCard}
                onChange={e => {
                  if (k === 'cash') setSplitCash(e.target.value);
                  else if (k === 'upi') setSplitUpi(e.target.value);
                  else setSplitCard(e.target.value);
                }}
                placeholder="0.00"
                className="flex-1 rounded-lg border border-border px-3 py-1.5 text-sm text-ink outline-none transition focus:border-brand/50 focus:ring-2 focus:ring-brand/20"
              />
            </div>
          ))}
          <div className={`flex items-center justify-between rounded-lg px-3 py-2 ${
            Math.abs(splitDiff) < 0.005 ? 'bg-emerald-50 border border-emerald-200' : 'bg-amber-50 border border-amber-200'
          }`}>
            <span className="text-xs font-medium">
              {Math.abs(splitDiff) < 0.005 ? 'Balanced' : splitDiff > 0 ? 'Over by' : 'Short by'}
            </span>
            <span className={`text-sm font-bold ${Math.abs(splitDiff) < 0.005 ? 'text-emerald-700' : 'text-amber-700'}`}>
              {Math.abs(splitDiff) < 0.005 ? '✓' : fmtINR(sym, Math.abs(splitDiff))}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

const FAVS_CAT = '__favs__';
const BEST_CAT = '__best__';
type SortBy = 'default' | 'name' | 'price-asc' | 'price-desc';

export function NewOrderPanel() {
  const {
    cart, addToCart, removeFromCart, updateQty, updateItemNotes,
    clearCart, holdBill, shift, setActiveTab,
    orderPrefill, setOrderPrefill,
  } = useCashier();
  const { settings } = useSettings();
  const { hotelId, role } = useAuth();
  const isOnline = useIsOnline();
  const sym = settings?.currencySymbol ?? '₹';
  // Pay before kitchen: orders are paid while placing them and only then reach the kitchen
  const payFirst = settings?.payBeforeKitchen === true;
  const perms = useCashierPermissions();

  // Hotel-scoped localStorage keys
  const favsKey   = hotelId ? `pos_favs_${hotelId}`   : '';
  const recentKey = hotelId ? `pos_recent_${hotelId}` : '';

  // ── Order meta ─────────────────────────────────────────────────────────────
  const [orderType, setOrderType] = useState<OrderType>('takeaway');
  const [dineIn, setDineIn]   = useState<DineInMeta>({ tableId: '', tableNumber: '', guestCount: '1', notes: '', customerName: '', phone: '' });
  const [takeAway, setTakeAway] = useState<TakeAwayMeta>({ customerName: '', phone: '', notes: '' });
  const [delivery, setDelivery] = useState<DeliveryMeta>({ customerName: '', phone: '', address: '', deliveryPartner: '', deliveryCharge: '0', notes: '' });

  // ── Product data ───────────────────────────────────────────────────────────
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts]     = useState<Product[]>([]);
  const [tables, setTables]         = useState<Table[]>([]);
  const [tablesLoading, setTablesLoading] = useState(true);
  const [prodLoading, setProdLoading] = useState(true);
  const [activeCat, setActiveCat]   = useState<string>('');
  const pillsRef = useRef<HTMLDivElement | null>(null);
  const billRef  = useRef<HTMLDivElement>(null);
  // Category list open/closed, remembered on this device
  const [railOpen, setRailOpen] = useState<boolean>(() => {
    try { return localStorage.getItem('pos_cat_rail') === 'open'; } catch { return false; }
  });
  const toggleRail = (open: boolean) => {
    setRailOpen(open);
    try { localStorage.setItem('pos_cat_rail', open ? 'open' : 'closed'); } catch { /* private mode */ }
  };
  const [search, setSearch]         = useState('');
  // Dishes as photo cards or a compact list (remembered on this device), and their order
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(() => {
    try { return localStorage.getItem('pos_view') === 'list' ? 'list' : 'grid'; } catch { return 'grid'; }
  });
  const changeView = (v: 'grid' | 'list') => {
    setViewMode(v);
    try { localStorage.setItem('pos_view', v); } catch { /* private mode */ }
  };
  const [sortBy, setSortBy] = useState<SortBy>('default');
  const [showOffers, setShowOffers] = useState(false);

  // Category row: one line that scrolls sideways; arrows show only when more categories are hidden
  const [pillScroll, setPillScroll] = useState({ left: false, right: false });
  const updatePillScroll = useCallback(() => {
    const el = pillsRef.current;
    if (!el) return;
    const left  = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setPillScroll(p => (p.left === left && p.right === right ? p : { left, right }));
  }, []);
  const [pillsEl, setPillsEl] = useState<HTMLDivElement | null>(null);
  const pillsCbRef = useCallback((el: HTMLDivElement | null) => { pillsRef.current = el; setPillsEl(el); }, []);
  useEffect(() => {
    if (!pillsEl) return;
    updatePillScroll();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updatePillScroll);
    ro.observe(pillsEl);
    Array.from(pillsEl.children).forEach(c => ro.observe(c));
    return () => ro.disconnect();
  }, [pillsEl, categories, updatePillScroll]);
  const scrollPills = (dir: 1 | -1) => {
    const el = pillsRef.current;
    if (el) el.scrollBy({ left: dir * Math.max(160, el.clientWidth * 0.7), behavior: 'smooth' });
  };
  const pickCat = (id: string, btn: HTMLElement) => {
    setActiveCat(activeCat === id ? '' : id);
    btn.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  };

  // ── Favorites (hotel-scoped localStorage) ──────────────────────────────────
  const [favorites, setFavorites] = useState<string[]>(() => {
    if (!favsKey) return [];
    try { return JSON.parse(localStorage.getItem(favsKey) ?? '[]') as string[]; }
    catch { return []; }
  });

  // ── Recent products (hotel-scoped localStorage) ────────────────────────────
  const [recentIds, setRecentIds] = useState<string[]>(() => {
    if (!recentKey) return [];
    try { return JSON.parse(localStorage.getItem(recentKey) ?? '[]') as string[]; }
    catch { return []; }
  });

  // ── Top today (from product sales report) ─────────────────────────────────
  const [topToday, setTopToday] = useState<ProductSalesRow[]>([]);

  // ── Payment state ──────────────────────────────────────────────────────────
  const [showPayment, setShowPayment] = useState(false);
  const [discount, setDiscount]       = useState('');
  const [payMethod, setPayMethod]     = useState<PayMethod>('cash');
  const [splitCash, setSplitCash]     = useState('');
  const [splitUpi, setSplitUpi]       = useState('');
  const [splitCard, setSplitCard]     = useState('');
  const [cashGiven, setCashGiven]     = useState('');
  const [submitting, setSubmitting]   = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [successOrder, setSuccessOrder] = useState<string | null>(null);
  const [savedOffline, setSavedOffline] = useState(false);
  const [waReceiptPhone, setWaReceiptPhone] = useState<string | null>(null);
  // One offlineId per bill attempt: a resubmit of the SAME cart reuses it, so a response lost
  // after the server saved the order can never produce a second order. Any cart change resets it.
  const attemptIdRef = useRef<string | null>(null);
  useEffect(() => { attemptIdRef.current = null; }, [cart]);
  const [prodError, setProdError]     = useState<string | null>(null);
  const [servedFromCache, setServedFromCache] = useState(false);
  const [lastSynced, setLastSynced]   = useState<string | null>(null);

  // ── Coupon state ───────────────────────────────────────────────────────────
  const [couponInput, setCouponInput]       = useState('');
  const [appliedCoupon, setAppliedCoupon]   = useState<CouponValidateResult | null>(null);
  // Coupon + gift voucher rows fold behind one link until used (most bills have neither)
  const [showCodes, setShowCodes] = useState(false);
  const [couponLoading, setCouponLoading]   = useState(false);
  const [couponError, setCouponError]       = useState<string | null>(null);

  // ── Gift voucher state ─────────────────────────────────────────────────────
  const [voucherInput, setVoucherInput]     = useState('');
  const [appliedVoucher, setAppliedVoucher] = useState<{ code: string; balance: number } | null>(null);
  const [voucherLoading, setVoucherLoading] = useState(false);
  const [voucherError, setVoucherError]     = useState<string | null>(null);

  // ── Loyalty lookup ─────────────────────────────────────────────────────────
  const [loyaltyInfo, setLoyaltyInfo]         = useState<LoyaltyLookupResult | null>(null);
  const [loyaltyLoading, setLoyaltyLoading]   = useState(false);
  const [loyaltyRedemption, setLoyaltyRedemption] = useState(0);

  // ── Modifier dialog ────────────────────────────────────────────────────────
  const [modifierProduct, setModifierProduct] = useState<Product | null>(null);

  // ── Barcode scanner ────────────────────────────────────────────────────────
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);

  useBarcodeScanner({
    enabled: !modifierProduct && !unknownBarcode,
    onProductFound: (product) => {
      handleAddProduct(product);
    },
    onUnknownCode: (code) => {
      setUnknownBarcode(code);
    },
  });

  // ── Apply orderPrefill on mount / change (hold-resume + table → new-order flow) ──
  useEffect(() => {
    if (!orderPrefill) return;
    setOrderType(orderPrefill.orderType);
    if (orderPrefill.orderType === 'dine-in') {
      setDineIn(d => ({
        ...d,
        tableId:      orderPrefill.tableId      ?? d.tableId,
        tableNumber:  orderPrefill.tableNumber  ?? d.tableNumber,
        customerName: orderPrefill.customerName ?? d.customerName,
        phone:        orderPrefill.customerPhone ?? d.phone,
      }));
    } else if (orderPrefill.orderType === 'takeaway') {
      setTakeAway(d => ({
        ...d,
        customerName: orderPrefill.customerName ?? d.customerName,
        phone:        orderPrefill.customerPhone ?? d.phone,
      }));
    } else if (orderPrefill.orderType === 'delivery') {
      setDelivery(d => ({
        ...d,
        customerName:    orderPrefill.customerName   ?? d.customerName,
        phone:           orderPrefill.customerPhone  ?? d.phone,
        address:         orderPrefill.deliveryAddress ?? d.address,
        deliveryCharge:  orderPrefill.deliveryCharge != null
          ? String(orderPrefill.deliveryCharge)
          : d.deliveryCharge,
      }));
    }
    // Batch 3 (3B): restore the order notes of a held bill (they were lost on resume)
    if (orderPrefill.notes) {
      const n = orderPrefill.notes;
      if (orderPrefill.orderType === 'dine-in') setDineIn(d => ({ ...d, notes: n }));
      else if (orderPrefill.orderType === 'takeaway') setTakeAway(d => ({ ...d, notes: n }));
      else if (orderPrefill.orderType === 'delivery') setDelivery(d => ({ ...d, notes: n }));
    }
    // Restore discount, coupon, voucher, loyalty from held bill
    if (orderPrefill.discountAmount) setDiscount(String(orderPrefill.discountAmount));
    if (orderPrefill.couponCode)     setCouponInput(orderPrefill.couponCode);
    if (orderPrefill.voucherCode)    setVoucherInput(orderPrefill.voucherCode);
    if (orderPrefill.loyaltyPoints)  setLoyaltyRedemption(orderPrefill.loyaltyPoints);
    setOrderPrefill(null);
  }, [orderPrefill, setOrderPrefill]);

  // ── Load products + categories + top today ─────────────────────────────────
  const loadProducts = useCallback(async () => {
    let cancelled = false;
    setProdLoading(true);
    const today = istDateString();
    // Tables go into the Table drop-down as soon as they arrive. They used to wait for the menu
    // and today's sales report too, so on a slow server the drop-down showed only
    // "Walk-in / No table" for a while and a dine-in bill could go out without its table.
    setTablesLoading(true);
    void fetchTables()
      .then(list => { if (!cancelled) setTables(list.filter((t: Table) => t.status !== 'inactive')); })
      .catch(() => { /* no tables (feature off / offline): walk-in only */ })
      .finally(() => { if (!cancelled) setTablesLoading(false); });
    const [catRes, prodRes, topRes] = await Promise.allSettled([
      fetchCategories(),
      fetchProducts(),   // all dishes: out-of-stock ones show greyed and can be switched back on
      // "Top Today" uses the admin-only product report; cashiers would get 403
      role === 'admin' ? fetchProductSalesReport(today) : Promise.reject(new Error('admin only')),
    ]);
    if (!cancelled) {
      if (catRes.status === 'fulfilled') {
        setCategories(catRes.value);
        if (hotelId) void cacheCategories(hotelId, catRes.value);
      } else if (hotelId) {
        const cached = await getLocalCategories(hotelId);
        if (cached.length > 0) setCategories(cached);
      }

      if (prodRes.status === 'fulfilled') {
        setProducts(prodRes.value);
        setProdError(null);
        setServedFromCache(false);
        setLastSynced(null);
        if (hotelId) {
          void cacheProducts(hotelId, prodRes.value);
          void setSyncMeta(hotelId, 'products');
        }
      } else if (hotelId) {
        const [cached, syncedAt] = await Promise.all([
          getLocalProducts(hotelId),
          getSyncMeta(hotelId, 'products'),
        ]);
        if (cached.length > 0) {
          setProducts(cached);
          const timeStr = syncedAt
            ? new Date(syncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            : null;
          setServedFromCache(true);
          setLastSynced(timeStr);
          setProdError(null);
        } else {
          setProdError('Failed to load products. Tap the search bar or refresh to retry.');
          setServedFromCache(false);
        }
      } else {
        setProdError('Failed to load products. Tap the search bar or refresh to retry.');
        setServedFromCache(false);
      }

      if (topRes.status === 'fulfilled') {
        setTopToday(
          [...topRes.value.products]
            .sort((a, b) => b.totalQuantity - a.totalQuantity)
            .slice(0, 5),
        );
      }
      setProdLoading(false);
    }
    return () => { cancelled = true; };
  }, [hotelId, role]);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  // ── Favorite toggle ────────────────────────────────────────────────────────
  function toggleFav(productId: string) {
    setFavorites(prev => {
      const next = prev.includes(productId)
        ? prev.filter(id => id !== productId)
        : [productId, ...prev];
      if (favsKey) localStorage.setItem(favsKey, JSON.stringify(next));
      return next;
    });
  }

  // ── Recent product tracking ────────────────────────────────────────────────
  function addToRecent(productId: string) {
    setRecentIds(prev => {
      const next = [productId, ...prev.filter(id => id !== productId)].slice(0, 8);
      if (recentKey) localStorage.setItem(recentKey, JSON.stringify(next));
      return next;
    });
  }

  // ── Filtered product list ──────────────────────────────────────────────────
  // A product's category may arrive as an id or as { _id, name }
  const categoryIdOf = (p: Product): string =>
    p.category && typeof p.category === 'object' ? String(p.category._id) : String(p.category ?? '');
  const categoryCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of products) m.set(categoryIdOf(p), (m.get(categoryIdOf(p)) ?? 0) + 1);
    return m;
  }, [products]); // eslint-disable-line react-hooks/exhaustive-deps
  // Quantity of each dish in the order (all its lines: sizes / add-ons are separate lines)
  const cartByProduct = useMemo(() => {
    const m = new Map<string, { qty: number; lines: CartItem[] }>();
    for (const item of cart) {
      const e = m.get(item.productId) ?? { qty: 0, lines: [] };
      e.qty += item.quantity; e.lines.push(item);
      m.set(item.productId, e);
    }
    return m;
  }, [cart]);
  const productImages = useMemo(() => new Map(products.map(p => [p._id, p.image])), [products]);

  // ── Derived: top today product objects (the Bestsellers button) ────────────

  const topProducts = topToday
    .map(row => ({ row, product: products.find(p => p.name === row.productName) }))
    .filter((x): x is { row: ProductSalesRow; product: Product } => !!x.product && x.product.isAvailable);
  const bestIds = topProducts.map(x => x.product._id);

  const filteredProducts = products.filter(p => {
    if (activeCat === FAVS_CAT) return favorites.includes(p._id);
    if (activeCat === BEST_CAT) return bestIds.includes(p._id);
    const inCat = !activeCat || categoryIdOf(p) === activeCat;
    const inSearch = !search ||
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      (p.shortCode ?? '').toLowerCase().includes(search.toLowerCase());
    return inCat && inSearch;
  });
  const visibleProducts = sortBy === 'name'
    ? [...filteredProducts].sort((a, b) => a.name.localeCompare(b.name))
    : sortBy === 'price-asc'
      ? [...filteredProducts].sort((a, b) => a.price - b.price)
      : sortBy === 'price-desc'
        ? [...filteredProducts].sort((a, b) => b.price - a.price)
        : activeCat === BEST_CAT
          ? [...filteredProducts].sort((a, b) => bestIds.indexOf(a._id) - bestIds.indexOf(b._id))
          : filteredProducts;

  // ── Cart totals ────────────────────────────────────────────────────────────
  const discountAmt = parseFloat(discount) || 0;
  const deliveryChargeAmt = orderType === 'delivery' ? (parseFloat(delivery.deliveryCharge) || 0) : 0;
  const couponDiscountPreview = appliedCoupon?.discountAmount ?? 0;
  const { subtotal, taxTotal, grandTotal: baseGrandTotal } = calcCartTotals(cart, discountAmt);
  // voucherDiscountPreview: client-side display only; server computes authoritatively from giftVoucherCode
  const postCouponTotal = Math.max(0, baseGrandTotal - couponDiscountPreview);
  const voucherDiscountPreview = appliedVoucher
    ? Math.round(Math.min(appliedVoucher.balance, postCouponTotal) * 100) / 100
    : 0;
  // grandTotal is client-side preview only; server recalculates authoritatively from couponCode/giftVoucherCode
  const grandTotal = Math.max(0, postCouponTotal - voucherDiscountPreview) + deliveryChargeAmt;

  // ── Loyalty lookup — runs when phone / grand total changes ─────────────────
  useEffect(() => {
    if (orderType === 'dine-in') { setLoyaltyInfo(null); setLoyaltyRedemption(0); return; }
    const rawPhone = orderType === 'takeaway' ? takeAway.phone : delivery.phone;
    const digits = rawPhone.replace(/\D/g, '');
    if (digits.length < 10) { setLoyaltyInfo(null); setLoyaltyRedemption(0); return; }
    let cancelled = false;
    setLoyaltyLoading(true);
    const t = setTimeout(() => {
      void (async () => {
        const result = await lookupCustomer(rawPhone, grandTotal);
        if (cancelled) return;
        setLoyaltyInfo(result.found ? result.data : null);
        setLoyaltyRedemption(0);
        setLoyaltyLoading(false);
      })();
    }, 500);
    return () => { cancelled = true; clearTimeout(t); setLoyaltyLoading(false); };
  }, [orderType, takeAway.phone, delivery.phone, grandTotal]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Add to cart (via modifier dialog or direct) ────────────────────────────
  // Mark a dish out of stock / back in stock (cashier, kitchen, admin)
  const canToggleStock = role === 'admin' || role === 'cashier' || role === 'kitchen';
  async function handleToggleStock(p: Product) {
    const next = !p.isAvailable;
    const ok = window.confirm(next
      ? `Mark "${p.name}" back in stock?`
      : `Mark "${p.name}" as out of stock? It can't be ordered (here or by QR) until it's back.`);
    if (!ok) return;
    try {
      await setProductAvailability(p._id, next);
      setProducts(prev => prev.map(x => x._id === p._id ? { ...x, isAvailable: next } : x));
    } catch (e) {
      window.alert(e instanceof Error ? e.message : 'Could not change stock status');
    }
  }

  function handleAddProduct(p: Product) {
    if (!p.isAvailable) return;
    // Phase 5 · Batch 6 (P4-INV-03): not more than the counted stock in the bill
    if (typeof p.stock === 'number' && p.stock >= 0) {
      const inBill = cart.filter(i => i.productId === p._id).reduce((n, i) => n + i.quantity, 0);
      if (inBill >= p.stock) {
        setSubmitError(p.stock === 0 ? `${p.name} is sold out.` : `Only ${p.stock} ${p.name} left.`);
        return;
      }
    }
    const hasVariants = (p.variants ?? []).length > 0;
    const hasModifiers = (p.modifierGroups ?? []).length > 0;
    if (!hasVariants && !hasModifiers) {
      addToCart({
        productId: p._id,
        productName: p.name,
        price: p.price,
        modifierTotal: 0,
        quantity: 1,
        taxPercent: p.taxPercent ?? 0,
        notes: '',
      });
      addToRecent(p._id);
    } else {
      setModifierProduct(p);
    }
  }

  function handleModifierConfirm(result: ModifierResult) {
    if (!modifierProduct) return;
    const modifierTotal = result.selectedModifiers.reduce((s, m) => s + m.modifierPrice, 0);
    addToCart({
      productId: modifierProduct._id,
      productName: modifierProduct.name,
      price: result.effectivePrice,
      modifierTotal,
      quantity: result.quantity,
      taxPercent: modifierProduct.taxPercent ?? 0,
      notes: result.notes,
      selectedModifiers: result.selectedModifiers,
      variantId: result.variantId,
      variantName: result.variantName,
    });
    addToRecent(modifierProduct._id);
    setModifierProduct(null);
  }

  // ── Coupon apply ───────────────────────────────────────────────────────────
  async function handleApplyCoupon() {
    const code = couponInput.trim().toUpperCase();
    if (!code) return;
    setCouponLoading(true);
    setCouponError(null);
    try {
      const result = await validateCoupon(code, subtotal + taxTotal);
      setAppliedCoupon(result);
      setCouponInput('');
    } catch (err: any) {
      setCouponError(err?.message ?? 'Invalid coupon code');
    } finally {
      setCouponLoading(false);
    }
  }

  // ── Gift voucher check + apply (server validates; amount is NOT trusted from client) ──
  async function handleApplyVoucher() {
    const code = voucherInput.trim().toUpperCase();
    if (!code) return;
    setVoucherLoading(true);
    setVoucherError(null);
    try {
      const result = await checkGiftVoucher(code);
      if (!result.valid || !result.voucher.isActive) {
        setVoucherError('Voucher is inactive or not found');
        return;
      }
      if (result.voucher.expiresAt && new Date(result.voucher.expiresAt) < new Date()) {
        setVoucherError('Voucher has expired');
        return;
      }
      if (result.voucher.balance <= 0) {
        setVoucherError('Voucher has no remaining balance');
        return;
      }
      setAppliedVoucher({ code: result.voucher.voucherCode, balance: result.voucher.balance });
      setVoucherInput('');
    } catch (err: any) {
      setVoucherError(err?.message ?? 'Invalid voucher code');
    } finally {
      setVoucherLoading(false);
    }
  }

  // ── Hold bill ──────────────────────────────────────────────────────────────
  function handleHold() {
    if (cart.length === 0) return;

    const cashierName = shift?.cashierName ?? 'Cashier';
    const label = (() => {
      if (orderType === 'dine-in' && dineIn.tableNumber) return `Table ${dineIn.tableNumber}`;
      if (orderType === 'takeaway' && takeAway.customerName) return takeAway.customerName;
      if (orderType === 'delivery' && delivery.customerName) return delivery.customerName;
      return `${orderType} order`;
    })();

    const bill: Omit<HeldBill, 'id' | 'heldAt'> = {
      label,
      cashierName,
      orderType,
      items: [...cart],
      subtotal,
      taxTotal,
      discountAmount: discountAmt,
      grandTotal,
      ...(orderType === 'dine-in' ? {
        tableId: dineIn.tableId,
        tableNumber: dineIn.tableNumber,
        customerName: dineIn.customerName,
        customerPhone: dineIn.phone,
        notes: dineIn.notes,
      } : orderType === 'takeaway' ? {
        customerName: takeAway.customerName,
        customerPhone: takeAway.phone,
        notes: takeAway.notes,
      } : {
        customerName: delivery.customerName,
        customerPhone: delivery.phone,
        address: delivery.address,
        deliveryPartner: delivery.deliveryPartner,
        deliveryCharge: parseFloat(delivery.deliveryCharge) || 0,
        notes: delivery.notes,
      }),
    };

    holdBill(bill);
    clearCart();
    setDiscount('');
    setAppliedCoupon(null); setCouponInput(''); setCouponError(null);
    setAppliedVoucher(null); setVoucherInput(''); setVoucherError(null);
    setShowPayment(false);
    setActiveTab('hold');
  }

  // ── Submit order ───────────────────────────────────────────────────────────
  // pay=false is a KOT: the order goes to the kitchen and is paid later from Pending Bills.
  async function handleConfirmOrder(opts: { pay: boolean; print: boolean } = { pay: true, print: false }) {
    if (cart.length === 0) return;
    // Phase 5 · Batch 5 (owner Decision 3): money is taken here only with an open shift. Checked
    // before the order is created, so a refused payment does not leave an unpaid order behind.
    const takesPayment = opts.pay && (payFirst || orderType !== 'dine-in');
    if (takesPayment && shift?.status !== 'open') {
      setSubmitError('Open a shift before taking payments. Go to the Shift tab, open a shift, then take the payment.');
      return;
    }
    setSubmitting(true);
    setSubmitError(null);

    let pendingPayload: Parameters<typeof createOrder>[0] | undefined;
    if (!attemptIdRef.current) attemptIdRef.current = newOfflineId();
    const offlineId = attemptIdRef.current;

    const resetCheckout = () => {
      clearCart();
      setDiscount('');
      setAppliedCoupon(null); setCouponInput(''); setCouponError(null);
      setAppliedVoucher(null); setVoucherInput(''); setVoucherError(null);
      setShowPayment(false);
      setCashGiven('');
      setSplitCash(''); setSplitUpi(''); setSplitCard('');
      setLoyaltyInfo(null); setLoyaltyRedemption(0);
    };

    try {
      const items = cart.map(i => ({
        product: i.productId,
        productName: i.productName,
        quantity: i.quantity,
        price: i.price + (i.modifierTotal ?? 0),
        taxPercent: i.taxPercent,
        // Batch 3: the chosen size. It was not sent, so the server billed the base price.
        ...(i.variantId ? { variantId: i.variantId, variantName: i.variantName } : {}),
        selectedModifiers: (i.selectedModifiers ?? []).map(m => ({
          ...m,
          modifierTotal: m.modifierPrice * i.quantity,
        })),
        ...(i.notes ? { notes: i.notes } : {}),
      }));

      const splitDetails =
        payMethod === 'split'
          ? {
              cash: parseFloat(splitCash) || 0,
              upi: parseFloat(splitUpi) || 0,
              card: parseFloat(splitCard) || 0,
            }
          : undefined;

      let orderSource: 'dine-in' | 'takeaway' | 'admin' = 'takeaway';
      let payload: Parameters<typeof createOrder>[0] = {
        items,
        orderSource,
        discountAmount: discountAmt || undefined,
        couponCode: appliedCoupon?.code || undefined,
        giftVoucherCode: appliedVoucher?.code || undefined,
        paymentMethod: payMethod,
        ...(opts.pay && payFirst ? { payNow: true } : {}),
        ...(splitDetails ? { splitDetails } : {}),
        offlineId,
      };

      if (orderType === 'dine-in') {
        orderSource = 'dine-in';
        payload = {
          ...payload,
          orderSource,
          tableId: dineIn.tableId || undefined,
          tableNumber: dineIn.tableNumber || undefined,
          customerName: dineIn.customerName || undefined,
          customerPhone: dineIn.phone || undefined,
          notes: dineIn.notes || undefined,
          // Phase 5 · Batch 7: the Guests box was never sent, so the count was lost
          guestCount: Number(dineIn.guestCount) >= 1 ? Math.floor(Number(dineIn.guestCount)) : undefined,
          isParcel: false,
        };
      } else if (orderType === 'takeaway') {
        orderSource = 'takeaway';
        const loyaltyDisc = loyaltyRedemption > 0 && loyaltyInfo?.config
          ? Math.round(loyaltyRedemption * loyaltyInfo.config.pointValueInPaisa) / 100
          : 0;
        payload = {
          ...payload,
          orderSource,
          customerName: takeAway.customerName || undefined,
          customerPhone: takeAway.phone || undefined,
          notes: takeAway.notes || undefined,
          isParcel: true,
          ...(loyaltyRedemption > 0 ? { redeemedPoints: loyaltyRedemption, loyaltyDiscount: loyaltyDisc } : {}),
        };
      } else {
        orderSource = 'admin';
        const deliveryNote = [
          delivery.address,
          delivery.deliveryPartner && `Via: ${delivery.deliveryPartner}`,
          delivery.notes,
        ].filter(Boolean).join(' | ');
        const loyaltyDiscDel = loyaltyRedemption > 0 && loyaltyInfo?.config
          ? Math.round(loyaltyRedemption * loyaltyInfo.config.pointValueInPaisa) / 100
          : 0;
        payload = {
          ...payload,
          orderSource,
          customerName: delivery.customerName || undefined,
          customerPhone: delivery.phone || undefined,
          notes: deliveryNote || undefined,
          isParcel: true,
          discountAmount: discountAmt || undefined,
          deliveryCharge: parseFloat(delivery.deliveryCharge) || 0,
          ...(loyaltyRedemption > 0 ? { redeemedPoints: loyaltyRedemption, loyaltyDiscount: loyaltyDiscDel } : {}),
        };
      }

      pendingPayload = payload;
      // Batch 3: the server refuses the bill if a price changed since this screen was loaded.
      // Not part of the queued copy: a bill saved offline has already been given to the customer.
      const created = await createOrder({ ...payload, expectedSubtotal: subtotal });

      // Pay before kitchen: the server records the payment (payNow) and the order goes to the
      // kitchen paid; it is closed later when handed over / served. Otherwise takeaway and
      // delivery paid now are closed straight away.
      const completeNow = opts.pay && !payFirst && orderType !== 'dine-in';
      if (completeNow) {
        // Takeaway and counter delivery go straight from pending to completed on the server.
        // Don't send a 'served' step: cashiers may not set it (403 "Access denied").
        await completeOrder(created._id);
      }

      if (opts.print) {
        printBill(
          { ...created, status: completeNow ? 'completed' : created.status,
            paymentMethod: completeNow || created.paymentTime ? payMethod : null },
          { hotelName: settings?.hotelName, address: settings?.address, phone: settings?.phone,
            gstNumber: settings?.gstNumber, footerText: settings?.footerText, currencySymbol: sym },
        );
      }

      setSavedOffline(false);
      setWaReceiptPhone(
        orderType === 'dine-in'  ? (dineIn.phone   || null) :
        orderType === 'takeaway' ? (takeAway.phone  || null) :
                                   (delivery.phone  || null),
      );
      setSuccessOrder(created.orderNumber);
      resetCheckout();

      setTimeout(() => { setSuccessOrder(null); setWaReceiptPhone(null); }, 3000);

      if (orderType === 'dine-in') {
        setActiveTab('pending');
      }
    } catch (err) {
      // Only a connection failure is saved for later. A refusal from the server (validation,
      // stock, permissions) is shown as it is — queueing it would resubmit an invalid bill.
      const failure = classifySyncError(err);
      if (failure.kind === 'retryable' && hotelId && pendingPayload) {
        try {
          await enqueueOrder(hotelId, pendingPayload, {
            offlineId,
            afterCreate: opts.pay && !payFirst ? afterCreateFor(pendingPayload.orderSource) : { markServed: false, complete: false },
          });
          setSavedOffline(true);
          setWaReceiptPhone(
            orderType === 'dine-in'  ? (dineIn.phone   || null) :
            orderType === 'takeaway' ? (takeAway.phone  || null) :
                                       (delivery.phone  || null),
          );
          setSuccessOrder(offlineId);
          resetCheckout();
          setTimeout(() => { setSuccessOrder(null); setSavedOffline(false); setWaReceiptPhone(null); }, 3000);
        } catch (queueErr) {
          setSubmitError(queueErr instanceof Error ? queueErr.message : 'Could not save the bill offline');
        }
      } else {
        setSubmitError(err instanceof Error ? err.message : 'Failed to place order');
        if ((err as { code?: string } | null)?.code === 'PRICE_CHANGED') void loadProducts();
      }
    } finally {
      setSubmitting(false);
    }
  }

  // ── Split / cash validation ────────────────────────────────────────────────
  const splitTotal = (parseFloat(splitCash) || 0) + (parseFloat(splitUpi) || 0) + (parseFloat(splitCard) || 0);
  const splitOk = payMethod !== 'split' || Math.abs(splitTotal - grandTotal) < 0.005;   // to the paisa
  // Blank "cash received" means exact cash; a typed amount must cover the bill
  const cashOk  = payMethod !== 'cash'  || cashGiven.trim() === '' || (parseFloat(cashGiven) || 0) >= grandTotal;
  const activeCustomer = orderType === 'dine-in' ? dineIn : orderType === 'takeaway' ? takeAway : delivery;
  // Mobile number is mandatory and must be exactly 10 digits
  const phoneOk = isPhone10(activeCustomer.phone);
  const customerOk = activeCustomer.customerName.trim() !== '' && phoneOk;
  const canConfirm = cart.length > 0 && splitOk && cashOk && customerOk;
  const canKot     = cart.length > 0 && customerOk;
  const offersOpen = showOffers || showCodes || !!appliedCoupon || !!appliedVoucher || !!couponInput || !!voucherInput || discount !== '';
  // "GST (5%)" when the hotel has a GSTIN and every dish has the same rate; otherwise "Tax"
  const taxRates = [...new Set(cart.map(i => i.taxPercent))];
  const taxLabel = `${settings?.gstNumber ? 'GST' : 'Tax'}${taxRates.length === 1 && (taxRates[0] ?? 0) > 0 ? ` (${taxRates[0]}%)` : ''}`;

  // ── Success overlay ────────────────────────────────────────────────────────
  if (successOrder) {
    return (
      <div className="flex flex-col items-center justify-center py-16 space-y-4">
        <div className="rounded-full bg-emerald-100 p-4">
          <Check size={32} className="text-emerald-600" />
        </div>
        <p className="text-lg font-bold text-ink">{savedOffline ? 'Saved Offline' : 'Order Placed!'}</p>
        <p className="text-sm text-ink/60">
          {savedOffline ? 'This bill will be sent automatically when the connection returns.' : `Order #${successOrder}`}
        </p>
        <p className="text-xs text-ink/40">Redirecting…</p>
        {waReceiptPhone && (
          <p className="text-xs text-green-600 dark:text-green-400 flex items-center gap-1">
            <span>📲</span>
            {savedOffline
              ? 'WhatsApp receipt will send after sync'
              : `WhatsApp receipt queued`}
          </p>
        )}
      </div>
    );
  }

  const fieldCls = 'block w-full min-w-0 rounded-lg border border-border bg-canvas py-2 pl-9 pr-3 text-[13px] text-ink outline-none placeholder:text-ink/40 focus:border-brand/50';
  const fieldIcon = (icon: React.ReactNode) => (
    <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink/40">{icon}</span>
  );
  const itemCount = cart.reduce((s, i) => s + i.quantity, 0);
  const listHeading = search
    ? `Results for “${search}”`
    : activeCat === FAVS_CAT ? 'Favorites'
    : activeCat === BEST_CAT ? 'Bestsellers'
    : activeCat ? catLabel(categories.find(c => c._id === activeCat)?.name ?? 'Items')
    : 'All Items';
  const canPayOpen = cart.length > 0 && customerOk;
  const payAllowed = orderType !== 'dine-in' || payFirst;
  const moreItems: MoreItem[] = [
    { key: 'hold', label: 'Hold', hint: 'save for later', onClick: handleHold },
    ...(!payFirst && orderType !== 'dine-in' ? [{
      key: 'kot', label: 'KOT', hint: 'send to kitchen, pay later', disabled: submitting || !canKot,
      onClick: () => void handleConfirmOrder({ pay: false, print: false }),
    }] : []),
    ...(!payFirst ? [{
      key: 'kot-print', label: 'KOT & Print', hint: 'send to kitchen + print bill', disabled: submitting || !canKot,
      onClick: () => void handleConfirmOrder({ pay: false, print: true }),
    }] : []),
    ...(payAllowed ? [{
      key: 'pay-print', label: 'Pay & Print', hint: 'take payment, then print the bill', disabled: submitting || !canPayOpen,
      onClick: () => setShowPayment(true),
    }] : []),
  ];

  return (
    <>
    <div aria-hidden={showPayment || undefined} className="flex flex-col gap-4 lg:h-full lg:flex-row">
      {/* ── MIDDLE: menu (search + categories + dishes) ───────────────────────── */}
      {/* Wide screens: this column scrolls on its own (search + categories pinned). Narrow: the page scrolls, cart below */}
      <div className="min-w-0 space-y-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pr-1">
        <div className="sticky top-0 z-10 space-y-3 bg-mist pb-1">
        {/* Search · Favorites · Bestsellers */}
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink/35" />
            <input
              id="cashier-bill-search"
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search products…"
              className="search-input w-full py-2.5 pl-9 pr-9 text-sm"
            />
            {search ? (
              <button type="button" onClick={() => setSearch('')} aria-label="Clear search" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink/35 hover:text-ink/60">
                <X size={14} />
              </button>
            ) : (
              <span title="Barcode scanner ready: scan a dish's short code" className="absolute right-3 top-1/2 -translate-y-1/2 text-ink/35">
                <ScanBarcode size={16} aria-hidden="true" />
              </span>
            )}
          </div>
          <button
            type="button"
            aria-pressed={activeCat === FAVS_CAT}
            onClick={() => { setSearch(''); setActiveCat(activeCat === FAVS_CAT ? '' : FAVS_CAT); }}
            className={`flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-2.5 text-xs font-semibold transition ${
              activeCat === FAVS_CAT ? 'border-brand bg-brand text-white' : 'border-border bg-canvas text-ink/75 hover:border-brand/40'
            }`}
          >
            <Heart size={14} className={activeCat === FAVS_CAT ? 'fill-white' : ''} />
            Favorites
            {favorites.length > 0 && (
              <span className={`rounded-full px-1.5 text-[10px] font-bold ${activeCat === FAVS_CAT ? 'bg-white/25 text-white' : 'bg-mist text-ink/60'}`}>{favorites.length}</span>
            )}
          </button>
          {/* Today's top sellers come from an admin-only report, so cashiers don't get this button */}
          {role === 'admin' && (
          <button
            type="button"
            aria-pressed={activeCat === BEST_CAT}
            title="Today's top-selling dishes"
            onClick={() => { setSearch(''); setActiveCat(activeCat === BEST_CAT ? '' : BEST_CAT); }}
            className={`flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-2.5 text-xs font-semibold transition ${
              activeCat === BEST_CAT ? 'border-brand bg-brand text-white' : 'border-border bg-canvas text-ink/75 hover:border-brand/40'
            }`}
          >
            <Star size={14} className={activeCat === BEST_CAT ? 'fill-white' : 'fill-amber-400 text-amber-400'} />
            Bestsellers
          </button>
          )}
        </div>

        {/* Category tiles: one line that scrolls sideways; arrows when some are hidden */}
        {!search && (
          <div className="flex items-center gap-1.5">
          {(pillScroll.left || pillScroll.right) && (
            <button
              type="button"
              aria-label="Scroll categories left"
              disabled={!pillScroll.left}
              onClick={() => scrollPills(-1)}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border bg-canvas text-ink/70 shadow-sm transition hover:text-ink disabled:opacity-30"
            >
              <ChevronLeft size={15} />
            </button>
          )}
          <div ref={pillsCbRef} onScroll={updatePillScroll} role="group" aria-label="Categories" className="flex min-w-0 flex-1 gap-2 overflow-x-auto scroll-smooth scrollbar-hide p-0.5">
            <CatTile
              active={!activeCat}
              label="All Items"
              onClick={() => { pillsRef.current?.scrollTo({ left: 0 }); setActiveCat(''); }}
              icon={<LayoutGrid size={20} />}
            />
            {categories.map((cat, i) => (
              <CatTile
                key={cat._id}
                tone={i}
                active={activeCat === cat._id}
                label={catLabel(cat.name)}
                image={cat.image || undefined}
                onClick={e => pickCat(cat._id, e.currentTarget)}
                icon={<span aria-hidden="true" className="text-[1.6rem] leading-none text-black">{categoryEmoji(cat.name)}</span>}
              />
            ))}
          </div>
          {(pillScroll.left || pillScroll.right) && (
            <button
              type="button"
              aria-label="Scroll categories right"
              disabled={!pillScroll.right}
              onClick={() => scrollPills(1)}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border bg-canvas text-ink/70 shadow-sm transition hover:text-ink disabled:opacity-30"
            >
              <ChevronRight size={15} />
            </button>
          )}
          </div>
        )}
        </div>

        {/* Heading · grid / list · sort */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-ink">
            {listHeading} <span className="font-medium text-ink/45">({visibleProducts.length})</span>
          </h2>
          <div className="flex items-center gap-2">
            <div role="group" aria-label="Layout" className="flex rounded-lg border border-border bg-canvas p-0.5">
              <button
                type="button"
                aria-label="Grid view"
                aria-pressed={viewMode === 'grid'}
                onClick={() => changeView('grid')}
                className={`flex h-7 w-8 items-center justify-center rounded-md transition ${viewMode === 'grid' ? 'bg-brand/10 text-brand' : 'text-ink/45 hover:text-ink'}`}
              >
                <LayoutGrid size={15} />
              </button>
              <button
                type="button"
                aria-label="List view"
                aria-pressed={viewMode === 'list'}
                onClick={() => changeView('list')}
                className={`flex h-7 w-8 items-center justify-center rounded-md transition ${viewMode === 'list' ? 'bg-brand/10 text-brand' : 'text-ink/45 hover:text-ink'}`}
              >
                <List size={15} />
              </button>
            </div>
            <select
              aria-label="Sort dishes"
              value={sortBy}
              onChange={e => setSortBy(e.target.value as SortBy)}
              className="rounded-lg border border-border bg-canvas py-1.5 pl-2.5 pr-7 text-xs font-medium text-ink outline-none focus:border-brand/50"
            >
              <option value="default">Sort: Default</option>
              <option value="name">Sort: Name A–Z</option>
              <option value="price-asc">Sort: Price low to high</option>
              <option value="price-desc">Sort: Price high to low</option>
            </select>
          </div>
        </div>

        {servedFromCache && !prodLoading && (
          <div className="flex items-center gap-2 rounded-lg border border-amber-100 bg-amber-50 px-3 py-2">
            <AlertCircle size={13} className="text-amber-500" />
            <p className="text-xs text-amber-700">
              Offline — showing cached products
              {lastSynced ? ` (Last synced: ${lastSynced})` : ''}
            </p>
          </div>
        )}
        {prodError && !prodLoading && (
          <div className="flex items-center gap-2 rounded-lg border border-red-100 bg-red-50 px-3 py-2">
            <AlertCircle size={13} className="text-red-500" />
            <p className="text-xs text-red-600">{prodError}</p>
          </div>
        )}
        {prodLoading ? (
          <div className="flex flex-1 items-center justify-center py-12">
            <Loader2 size={20} className="animate-spin text-ink/30" />
          </div>
        ) : visibleProducts.length === 0 ? (
          <div className="py-10 text-center">
            {activeCat === FAVS_CAT ? (
              <>
                <Heart size={20} className="mx-auto mb-2 text-ink/20" />
                <p className="text-sm text-ink/40">No favorites yet</p>
                <p className="text-xs text-ink/30 mt-0.5">Tap the ♥ on any dish to add it here</p>
              </>
            ) : activeCat === BEST_CAT ? (
              <>
                <Star size={20} className="mx-auto mb-2 text-ink/20" />
                <p className="text-sm text-ink/40">No sales yet today</p>
                <p className="text-xs text-ink/30 mt-0.5">Today's top-selling dishes show here</p>
              </>
            ) : (
              <p className="text-sm text-ink/40">No products found</p>
            )}
          </div>
        ) : (
          <div className={viewMode === 'list'
            ? 'grid grid-cols-1 gap-2 pb-2 xl:grid-cols-2'
            : 'grid grid-cols-[repeat(auto-fill,minmax(8.75rem,1fr))] gap-3 pb-2'}>
            {visibleProducts.map(p => (
              <ProductCard
                key={p._id}
                product={p}
                layout={viewMode}
                onAdd={handleAddProduct}
                onToggleFav={toggleFav}
                isFav={favorites.includes(p._id)}
                onToggleStock={canToggleStock ? handleToggleStock : undefined}
                cartQty={cartByProduct.get(p._id)?.qty ?? 0}
                onDec={(() => {
                  const lines = cartByProduct.get(p._id)?.lines ?? [];
                  return lines.length === 1 ? () => updateQty(lines[0]!.id, lines[0]!.quantity - 1) : undefined;
                })()}
                sym={sym}
              />
            ))}
          </div>
        )}

        {/* Narrow screens: the bill sits below the menu — keep a shortcut to it in view */}
        {cart.length > 0 && (
          <div className="sticky bottom-0 z-10 pb-1 pt-2 lg:hidden">
            <button
              type="button"
              onClick={() => billRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              className="flex w-full items-center justify-between rounded-xl bg-coffee px-4 py-3 text-sm font-semibold text-white shadow-lg"
            >
              <span>View order · {itemCount} item{itemCount === 1 ? '' : 's'}</span>
              <span>{fmtINR(sym, grandTotal)}</span>
            </button>
          </div>
        )}
      </div>

      {/* ── RIGHT: order panel ──────────────────────────────────────────────── */}
      {/* Scrolls on its own on wide screens so the page itself never scrolls */}
      <div ref={billRef} className="w-full shrink-0 scroll-mt-4 space-y-3 lg:min-h-0 lg:w-96 lg:overflow-y-auto lg:rounded-xl lg:border lg:border-border lg:bg-canvas lg:p-3 lg:pb-0 lg:shadow-sm xl:w-[26rem] 2xl:w-[30rem]">
        {/* Order type */}
        <div className="flex gap-1 rounded-xl border border-border bg-canvas p-1">
          <TypeTab active={orderType === 'dine-in'}  icon={<UtensilsCrossed size={14} />} label="Dine In"   onClick={() => setOrderType('dine-in')} />
          <TypeTab active={orderType === 'takeaway'} icon={<ShoppingBag size={14} />}     label="Takeaway"  onClick={() => setOrderType('takeaway')} />
          <TypeTab active={orderType === 'delivery'} icon={<Bike size={14} />}            label="Delivery"  onClick={() => setOrderType('delivery')} />
        </div>

        {/* Customer details — Dine In */}
        {orderType === 'dine-in' && (
          <div className="space-y-2">
            <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-2">
              <select
                aria-label="Table"
                value={dineIn.tableId}
                onChange={e => {
                  const t = tables.find(x => x._id === e.target.value);
                  setDineIn(d => ({ ...d, tableId: e.target.value, tableNumber: t ? String(t.number) : '' }));
                }}
                className="min-w-0 rounded-lg border border-border bg-canvas px-2.5 py-2 text-[13px] text-ink outline-none focus:border-brand/50"
              >
                <option value="">Walk-in / No table</option>
                {tablesLoading && tables.length === 0 && (
                  <option value="__loading" disabled>Loading tables…</option>
                )}
                {/* Free tables, plus one picked from a table screen (it may already be occupied) */}
                {tables.filter(t => t.status === 'available' || t._id === dineIn.tableId).map(t => (
                  <option key={t._id} value={t._id}>
                    T{t.number} ({t.capacity} pax){t.status === 'available' ? '' : ' · occupied'}
                  </option>
                ))}
              </select>
              <div className="relative min-w-0">
                {fieldIcon(<Users size={14} />)}
                <input
                  type="number"
                  min="1"
                  aria-label="Guests"
                  title="Guests"
                  value={dineIn.guestCount}
                  onChange={e => setDineIn(d => ({ ...d, guestCount: e.target.value }))}
                  className={fieldCls}
                />
              </div>
            </div>
            <div className="relative">
              {fieldIcon(<User size={14} />)}
              <input type="text" aria-label="Customer name" value={dineIn.customerName}
                onChange={e => setDineIn(d => ({ ...d, customerName: e.target.value }))}
                placeholder="Customer name *" className={fieldCls} />
            </div>
            <div className="relative">
              {fieldIcon(<Phone size={14} />)}
              <input type="tel" aria-label="Phone" value={dineIn.phone} inputMode="numeric" title="10-digit mobile number"
                onChange={e => setDineIn(d => ({ ...d, phone: cleanPhone(e.target.value) }))}
                placeholder="10-digit mobile *" className={phoneCls(dineIn.phone, fieldCls)} />
            </div>
            <div className="relative">
              {fieldIcon(<FileText size={14} />)}
              <input type="text" aria-label="Order notes" value={dineIn.notes}
                onChange={e => setDineIn(d => ({ ...d, notes: e.target.value }))}
                placeholder="Order notes…" className={fieldCls} />
            </div>
          </div>
        )}

        {/* Customer details — Takeaway */}
        {orderType === 'takeaway' && (
          <div className="space-y-2">
            <div className="relative">
              {fieldIcon(<User size={14} />)}
              <input type="text" aria-label="Customer name" value={takeAway.customerName}
                onChange={e => setTakeAway(d => ({ ...d, customerName: e.target.value }))}
                placeholder="Customer name *" className={fieldCls} />
            </div>
            <div className="relative">
              {fieldIcon(<Phone size={14} />)}
              <input type="tel" aria-label="Phone" value={takeAway.phone} inputMode="numeric" title="10-digit mobile number"
                onChange={e => setTakeAway(d => ({ ...d, phone: cleanPhone(e.target.value) }))}
                placeholder="10-digit mobile *" className={phoneCls(takeAway.phone, fieldCls)} />
            </div>
            <div className="relative">
              {fieldIcon(<FileText size={14} />)}
              <input type="text" aria-label="Order notes" value={takeAway.notes}
                onChange={e => setTakeAway(d => ({ ...d, notes: e.target.value }))}
                placeholder="Order notes…" className={fieldCls} />
            </div>
          </div>
        )}

        {/* Customer details — Delivery */}
        {orderType === 'delivery' && (
          <div className="space-y-2">
            <div className="relative">
              {fieldIcon(<User size={14} />)}
              <input type="text" aria-label="Customer name" value={delivery.customerName}
                onChange={e => setDelivery(d => ({ ...d, customerName: e.target.value }))}
                placeholder="Customer name *" className={fieldCls} />
            </div>
            <div className="relative">
              {fieldIcon(<Phone size={14} />)}
              <input type="tel" aria-label="Phone" value={delivery.phone} inputMode="numeric" title="10-digit mobile number"
                onChange={e => setDelivery(d => ({ ...d, phone: cleanPhone(e.target.value) }))}
                placeholder="10-digit mobile *" className={phoneCls(delivery.phone, fieldCls)} />
            </div>
            <div className="relative">
              {fieldIcon(<MapPin size={14} />)}
              <input type="text" aria-label="Delivery address" value={delivery.address}
                onChange={e => setDelivery(d => ({ ...d, address: e.target.value }))}
                placeholder="Delivery address *" className={fieldCls} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input type="text" aria-label="Delivery partner" value={delivery.deliveryPartner}
                onChange={e => setDelivery(d => ({ ...d, deliveryPartner: e.target.value }))}
                placeholder="Delivery partner"
                className="min-w-0 rounded-lg border border-border bg-canvas px-3 py-2 text-[13px] text-ink outline-none placeholder:text-ink/40 focus:border-brand/50" />
              <input type="number" min="0" aria-label="Delivery charge" value={delivery.deliveryCharge}
                onChange={e => setDelivery(d => ({ ...d, deliveryCharge: e.target.value }))}
                placeholder="Delivery charge"
                className="min-w-0 rounded-lg border border-border bg-canvas px-3 py-2 text-[13px] text-ink outline-none placeholder:text-ink/40 focus:border-brand/50" />
            </div>
          </div>
        )}

        {/* ── Loyalty lookup widget (takeaway / delivery) ──────────────────── */}
        {orderType !== 'dine-in' && (
          loyaltyLoading ? (
            <div className="flex items-center gap-2 rounded-xl border border-border bg-canvas px-3 py-2 text-[11px] text-ink/40">
              <Loader2 size={12} className="animate-spin" />
              Looking up loyalty…
            </div>
          ) : loyaltyInfo ? (
            <div className="rounded-xl border border-border bg-canvas p-3 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Star size={12} className="text-brand" />
                  <span className="text-[11px] font-semibold text-ink">{loyaltyInfo.customer.name}</span>
                  <span className={`rounded-full border px-1.5 py-0.5 text-[9px] font-bold tracking-wide ${
                    loyaltyInfo.customer.tier === 'Platinum' ? 'bg-slate-100 text-slate-700 border-slate-300' :
                    loyaltyInfo.customer.tier === 'Gold'     ? 'bg-amber-50 text-amber-700 border-amber-200' :
                    loyaltyInfo.customer.tier === 'Silver'   ? 'bg-gray-100 text-gray-600 border-gray-200' :
                                                               'bg-orange-50 text-orange-700 border-orange-200'
                  }`}>{loyaltyInfo.customer.tier}</span>
                </div>
                <span className="text-[11px] font-bold tabular-nums text-brand">
                  {(loyaltyInfo.customer as any).orgLoyaltyBalance !== undefined
                    ? <>{((loyaltyInfo.customer as any).orgLoyaltyBalance as number).toLocaleString()} org pts</>
                    : <>{loyaltyInfo.customer.loyaltyBalance.toLocaleString()} pts</>}
                </span>
              </div>
              {loyaltyInfo.customer.loyaltyOptOut ? (
                <p className="text-[10px] text-ink/40">Customer opted out of loyalty</p>
              ) : !isOnline && loyaltyInfo.redeemablePoints > 0 ? (
                <p className="text-[10px] text-amber-600">Loyalty redemption requires an internet connection</p>
              ) : loyaltyInfo.redeemablePoints > 0 && loyaltyInfo.config ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[10px] text-ink/50">
                    <span>Redeem {loyaltyRedemption} pts → {formatMoney(sym, Math.round(loyaltyRedemption * loyaltyInfo.config.pointValueInPaisa) / 100)} off</span>
                    <span>Max: {loyaltyInfo.redeemablePoints} pts</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={loyaltyInfo.redeemablePoints}
                    step={loyaltyInfo.config.minimumRedeemPoints || 1}
                    value={loyaltyRedemption}
                    onChange={e => setLoyaltyRedemption(Number(e.target.value))}
                    className="w-full accent-brand"
                    disabled={!isOnline}
                  />
                  {loyaltyRedemption > 0 && (
                    <div className="flex items-center justify-between rounded-lg bg-brand/10 px-2 py-1">
                      <span className="text-[10px] font-medium text-brand">Loyalty discount applied</span>
                      <span className="text-[11px] font-bold text-brand">
                        -{formatMoney(sym, Math.round(loyaltyRedemption * loyaltyInfo.config.pointValueInPaisa) / 100)}
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-[10px] text-ink/40">
                  {loyaltyInfo.redeemablePoints === 0
                    ? (() => {
                        const orgBal = (loyaltyInfo.customer as any).orgLoyaltyBalance;
                        const bal = orgBal !== undefined ? orgBal : loyaltyInfo.customer.loyaltyBalance;
                        return `Balance: ${bal} pts (below minimum redeem threshold)`;
                      })()
                    : 'Loyalty not enabled'}
                </p>
              )}
            </div>
          ) : null
        )}

        {/* Order Summary header */}
        <div className="flex items-center justify-between pt-1">
          <p className="text-[15px] font-bold text-ink">
            Order Summary
            {cart.length > 0 && <span className="ml-1.5 text-xs font-medium text-ink/50">({itemCount} {itemCount === 1 ? 'Item' : 'Items'})</span>}
          </p>
          {cart.length > 0 && (
            <button
              type="button"
              onClick={clearCart}
              className="flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-semibold text-red-500 transition hover:bg-red-50 hover:text-red-600"
            >
              <Trash2 size={13} />
              Clear
            </button>
          )}
        </div>

        {/* Empty order */}
        {cart.length === 0 && (
          <div className="rounded-xl border border-dashed border-border py-8 text-center">
            <ShoppingCart size={20} className="mx-auto mb-2 text-ink/20" />
            <p className="text-xs text-ink/40">No items yet. Pick from the menu to start the order.</p>
          </div>
        )}

        {/* Selected dishes */}
        {cart.length > 0 && (
          <div>
            {cart.map(item => (
              <CartRow
                key={item.id}
                item={item}
                onQty={updateQty}
                onRemove={removeFromCart}
                onNotes={updateItemNotes}
                sym={sym}
                image={productImages.get(item.productId)}
              />
            ))}
          </div>
        )}

        {/* Discount, coupon, gift voucher: opens from the Discount line of the bill */}
        {cart.length > 0 && offersOpen && (
          <div role="group" aria-label="Discounts & offers" className="rounded-xl border border-border bg-canvas p-3 space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink/45">Discounts &amp; offers</p>
              <button type="button" onClick={() => { setShowOffers(false); setShowCodes(false); }} aria-label="Close discounts" className="rounded p-0.5 text-ink/35 hover:bg-mist hover:text-ink/70">
                <X size={13} />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs text-ink/55 shrink-0">Discount</span>
              {perms.canApplyDiscount ? (
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  aria-label="Discount amount"
                  value={discount}
                  onChange={e => setDiscount(e.target.value)}
                  placeholder="0"
                  className="flex-1 rounded border border-border bg-mist px-2 py-0.5 text-right text-xs text-ink outline-none focus:border-brand/40"
                />
              ) : (
                <span
                  className="flex-1 rounded border border-border/50 bg-mist/60 px-2 py-0.5 text-right text-xs text-ink/30 cursor-not-allowed"
                  title="You do not have permission to apply discounts"
                >
                  Not permitted
                </span>
              )}
            </div>

            {/* Coupon and gift voucher: one link until needed; open by themselves when one is applied or
                being typed. (The discount row above stays visible.) */}
            {!(showCodes || appliedCoupon || appliedVoucher || couponInput || voucherInput) ? (
              <button type="button" onClick={() => setShowCodes(true)} className="text-[11px] font-medium text-brand hover:underline">
                + Coupon / gift voucher
              </button>
            ) : (<>
            {/* Coupon row */}
            {appliedCoupon ? (
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-semibold text-emerald-600">{appliedCoupon.code}</span>
                  <button
                    type="button"
                    onClick={() => { setAppliedCoupon(null); setCouponInput(''); setCouponError(null); }}
                    className="text-ink/30 hover:text-red-400"
                    title="Remove coupon"
                  >
                    <X size={11} />
                  </button>
                </div>
                <span className="text-xs font-medium text-emerald-600">-{fmtINR(sym, appliedCoupon.discountAmount)}</span>
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-ink/55 shrink-0">Coupon</span>
                  <input
                    type="text"
                    value={couponInput}
                    onChange={e => { setCouponInput(e.target.value.toUpperCase()); setCouponError(null); }}
                    onKeyDown={e => { if (e.key === 'Enter') void handleApplyCoupon(); }}
                    placeholder="Enter code"
                    className="flex-1 rounded border border-border bg-mist px-2 py-0.5 text-right text-xs font-mono text-ink outline-none focus:border-brand/40 uppercase"
                  />
                  <button
                    type="button"
                    onClick={() => void handleApplyCoupon()}
                    disabled={couponLoading || !couponInput.trim()}
                    className="shrink-0 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-40"
                  >
                    {couponLoading ? '…' : 'Apply'}
                  </button>
                </div>
                {couponError && <p className="text-[10px] text-red-500 text-right">{couponError}</p>}
              </div>
            )}

            {/* Gift voucher row */}
            {appliedVoucher ? (
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-semibold text-violet-600">{appliedVoucher.code}</span>
                  <span className="text-[10px] text-ink/40">bal {fmtINR(sym, appliedVoucher.balance)}</span>
                  <button
                    type="button"
                    onClick={() => { setAppliedVoucher(null); setVoucherInput(''); setVoucherError(null); }}
                    className="text-ink/30 hover:text-red-400"
                    title="Remove voucher"
                  >
                    <X size={11} />
                  </button>
                </div>
                <span className="text-xs font-medium text-violet-600">-{fmtINR(sym, voucherDiscountPreview)}</span>
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-ink/55 shrink-0">Voucher</span>
                  <input
                    type="text"
                    value={voucherInput}
                    onChange={e => { setVoucherInput(e.target.value.toUpperCase()); setVoucherError(null); }}
                    onKeyDown={e => { if (e.key === 'Enter') void handleApplyVoucher(); }}
                    placeholder="GV-XXXXXXXX"
                    className="flex-1 rounded border border-border bg-mist px-2 py-0.5 text-right text-xs font-mono text-ink outline-none focus:border-brand/40 uppercase"
                  />
                  <button
                    type="button"
                    onClick={() => void handleApplyVoucher()}
                    disabled={voucherLoading || !voucherInput.trim()}
                    className="shrink-0 rounded border border-violet-200 bg-violet-50 px-2 py-0.5 text-xs font-semibold text-violet-700 hover:bg-violet-100 disabled:opacity-40"
                  >
                    {voucherLoading ? '…' : 'Apply'}
                  </button>
                </div>
                {voucherError && <p className="text-[10px] text-red-500 text-right">{voucherError}</p>}
              </div>
            )}
            </>)}
          </div>
        )}

        {/* Error */}
        {submitError && !showPayment && (
          <div className="flex items-center gap-2 rounded-lg border border-red-100 bg-red-50 px-3 py-2">
            <AlertCircle size={13} className="text-red-500" />
            <p className="text-xs text-red-600">{submitError}</p>
          </div>
        )}

        {/* Bill footer: totals + actions, always in view at the bottom */}
        {cart.length > 0 && (
          <div className="sticky bottom-0 -mx-3 space-y-2.5 border-t border-border bg-canvas px-3 pb-3 pt-2.5 shadow-[0_-6px_14px_-8px_rgb(60_40_30/0.18)]">
            {/* Same preview figures as before; the server recalculates authoritatively. */}
            <div className="space-y-1 text-[13px]">
              {/* Short screens: subtotal and tax share one line so the ordered items stay visible */}
              <div className="flex justify-between text-ink/65 [@media(max-height:820px)]:hidden"><span>Subtotal</span><span className="font-medium text-ink">{fmtINR(sym, subtotal)}</span></div>
              <div className="flex justify-between text-ink/65 [@media(max-height:820px)]:hidden"><span>{taxLabel}</span><span className="font-medium text-ink">{fmtINR(sym, taxTotal)}</span></div>
              <div className="hidden justify-between text-ink/65 [@media(max-height:820px)]:flex">
                <span>Subtotal <span className="font-medium text-ink">{fmtINR(sym, subtotal)}</span></span>
                <span>{taxLabel} <span className="font-medium text-ink">{fmtINR(sym, taxTotal)}</span></span>
              </div>
              {deliveryChargeAmt > 0 && (
                <div className="flex justify-between text-ink/65"><span>Delivery charge</span><span className="font-medium text-ink">{fmtINR(sym, deliveryChargeAmt)}</span></div>
              )}
              <button
                type="button"
                onClick={() => setShowOffers(v => !v)}
                aria-expanded={offersOpen}
                title="Discount, coupon or gift voucher"
                className="flex w-full items-center justify-between rounded text-green-700 hover:underline"
              >
                <span className="flex items-center gap-1.5"><Tag size={13} />Discount</span>
                <span className="font-semibold">−{fmtINR(sym, Math.max(0, subtotal + taxTotal + deliveryChargeAmt - grandTotal))}</span>
              </button>
            </div>
            <div className="flex items-end justify-between border-t border-border pt-2">
              <span className="text-base font-bold text-ink">Grand Total</span>
              <span className="text-[1.75rem] font-extrabold leading-none tracking-tight text-coffee [@media(max-height:820px)]:text-[1.5rem]">{fmtINR(sym, grandTotal)}</span>
            </div>

            {/* ••• (Hold, KOT & Print, Pay & Print) and the main action */}
            <div className="flex gap-2">
              <MoreMenu items={moreItems} />
              {payAllowed ? (
                <button
                  type="button"
                  onClick={() => setShowPayment(true)}
                  disabled={submitting || !canPayOpen}
                  aria-busy={submitting}
                  className="flex h-12 flex-1 items-center justify-between rounded-xl bg-pay px-4 text-base font-bold text-white shadow-md transition hover:bg-teal-800 disabled:opacity-50"
                >
                  <span className="flex items-center gap-2">
                    {submitting ? <Loader2 size={17} className="animate-spin" /> : <CreditCard size={17} />}
                    Pay {fmtINR(sym, grandTotal)}
                  </span>
                  <ChevronRight size={18} aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  title="Kitchen Order Ticket — sends the order to the kitchen; pay later from Pending Bills"
                  onClick={() => void handleConfirmOrder({ pay: false, print: false })}
                  disabled={submitting || !canKot}
                  aria-busy={submitting}
                  className="flex h-12 flex-1 items-center justify-between rounded-xl bg-slate-700 px-4 text-white shadow-md transition hover:bg-slate-800 disabled:opacity-50"
                >
                  <span className="flex items-center gap-2 text-base font-bold">
                    {submitting ? <Loader2 size={17} className="animate-spin" /> : <ChefHat size={17} />}
                    KOT
                    <span className="text-xs font-normal opacity-80">send to kitchen</span>
                  </span>
                  <ChevronRight size={18} aria-hidden="true" />
                </button>
              )}
            </div>
            {orderType === 'dine-in' && !payFirst && (
              <p className="text-center text-[11px] text-ink/50">Dine-in: send the KOT now and take payment from Pending Bills.</p>
            )}
            {payFirst && (
              <p className="text-center text-[11px] text-ink/50">Orders go to the kitchen after payment.</p>
            )}
            {!customerOk && (
              <p className="text-center text-[11px] text-amber-700">
                {activeCustomer.phone.length > 0 && !phoneOk
                  ? `Mobile number must be 10 digits (${activeCustomer.phone.length}/10).`
                  : 'Enter the customer name and 10-digit mobile number above to continue.'}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Modifier dialog — opens on product click */}
      {modifierProduct && (
        <ModifierDialog
          product={modifierProduct}
          sym={sym}
          onConfirm={handleModifierConfirm}
          onClose={() => setModifierProduct(null)}
        />
      )}

      {/* Unknown barcode dialog */}
      {unknownBarcode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
          <div className="w-full max-w-sm rounded-2xl border border-border bg-canvas p-5 shadow-2xl">
            <div className="mb-4 flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-100">
                <ScanBarcode size={18} className="text-amber-600" />
              </div>
              <div>
                <p className="text-sm font-semibold text-ink">Unknown Barcode</p>
                <p className="text-xs text-ink/55">No product matched this code</p>
              </div>
            </div>

            <div className="mb-4 rounded-lg border border-border bg-mist px-3 py-2 text-center">
              <span className="font-mono text-sm font-bold tracking-wider text-ink">
                {unknownBarcode}
              </span>
            </div>

            <p className="mb-4 text-xs text-ink/55">
              No product has the short code <span className="font-semibold text-ink">{unknownBarcode}</span>.
              You can search manually or add the product via Menu Management.
            </p>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setSearch(unknownBarcode);
                  setUnknownBarcode(null);
                }}
                className="flex-1 rounded-xl border border-brand/30 bg-brand/5 py-2 text-sm font-semibold text-brand transition hover:bg-brand/10"
              >
                Search manually
              </button>
              <button
                type="button"
                onClick={() => setUnknownBarcode(null)}
                className="flex-1 rounded-xl border border-border bg-mist py-2 text-sm font-semibold text-ink/70 transition hover:bg-canvas"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
    {showPayment && (
      <PayDialog
        grandTotal={grandTotal}
        sym={sym}
        method={payMethod}
        setMethod={setPayMethod}
        splitCash={splitCash} setSplitCash={setSplitCash}
        splitUpi={splitUpi}   setSplitUpi={setSplitUpi}
        splitCard={splitCard} setSplitCard={setSplitCard}
        cashGiven={cashGiven} setCashGiven={setCashGiven}
        canPay={canConfirm}
        submitting={submitting}
        error={submitError}
        onPay={print => void handleConfirmOrder({ pay: true, print })}
        onClose={() => setShowPayment(false)}
      />
    )}
    </>
  );
}
