import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useReducer,
  type ReactNode,
} from 'react';
import type { CartEntry, SelectedModifier } from '../types/qr.ts';
import type { Product } from '@dinepos/shared/types';
import { cartMoney, qrBasePrice, type CartMoney } from '../utils/qrMoney.ts';
import { useMenu } from './MenuContext.tsx';

// ── CartLineId dedup key ──────────────────────────────────────────────────────

function buildCartLineId(productId: string, variantId?: string, mods?: SelectedModifier[]): string {
  const base = `${productId}:${variantId || 'base'}`;
  if (!mods?.length) return base;
  const modKey = mods.map(m => m.modifierOptionId).sort().join('|');
  return `${base}:${modKey}`;
}

// ── State ─────────────────────────────────────────────────────────────────────

interface CartState {
  items:      CartEntry[];
  totalItems: number;
  totalPrice: number;     // items before tax
  money:      CartMoney;  // subtotal, tax and the total the guest will be charged
}

// Input for addItem — caller does not supply cartLineId (generated internally)
export type CartEntryInput = Omit<CartEntry, 'quantity' | 'notes' | 'cartLineId'>;

type CartAction =
  | { type: 'ADD';     entry: CartEntryInput; quantity?: number; notes?: string }
  | { type: 'REMOVE';  cartLineId: string }
  | { type: 'SET_QTY'; cartLineId: string; quantity: number }
  | { type: 'SYNC_MENU'; products: Product[] }
  | { type: 'CLEAR' };

// The menu was updated: the line stays in the cart, at today's price (the server bills that price).
// A dish, size or add-on that is no longer on the menu is left exactly as it was.
function atCurrentPrice(item: CartEntry, products: Product[]): CartEntry {
  const product = products.find(p => p._id === item.productId);
  if (!product) return item;
  const price = item.variantId
    ? product.variants?.find(v => v._id === item.variantId)?.price ?? item.price
    : qrBasePrice(product);
  const groups = (product.modifierGroups ?? []) as { _id: string; options?: { _id: string; price: number }[] }[];
  const selectedModifiers = item.selectedModifiers?.map(m => {
    const now = groups.find(g => g?._id === m.modifierGroupId)?.options?.find(o => o._id === m.modifierOptionId)?.price ?? m.modifierPrice;
    return now === m.modifierPrice ? m : { ...m, modifierPrice: now, modifierTotal: now };
  });
  const modifierTotal = (selectedModifiers ?? []).reduce((s, m) => s + m.modifierPrice, 0);
  if (price === item.price && modifierTotal === item.modifierTotal && product.taxPercent === item.taxPercent) return item;
  return { ...item, price, modifierTotal, selectedModifiers, taxPercent: product.taxPercent };
}

function calcTotals(items: CartEntry[]) {
  return {
    totalItems: items.reduce((s, i) => s + i.quantity, 0),
    totalPrice: items.reduce((s, i) => s + (i.price + i.modifierTotal) * i.quantity, 0),
    money:      cartMoney(items),
  };
}

function cartReducer(state: CartState, action: CartAction): CartState {
  switch (action.type) {
    case 'ADD': {
      const cartLineId = buildCartLineId(
        action.entry.productId,
        action.entry.variantId,
        action.entry.selectedModifiers,
      );
      const existingIdx = state.items.findIndex(i => i.cartLineId === cartLineId);
      let next: CartEntry[];
      if (existingIdx >= 0) {
        next = state.items.map((i, idx) =>
          idx === existingIdx
            ? { ...i, quantity: i.quantity + (action.quantity ?? 1) }
            : i,
        );
      } else {
        next = [
          ...state.items,
          {
            ...action.entry,
            cartLineId,
            quantity: action.quantity ?? 1,
            notes:    action.notes ?? '',
          },
        ];
      }
      return { items: next, ...calcTotals(next) };
    }
    case 'REMOVE': {
      const next = state.items.filter(i => i.cartLineId !== action.cartLineId);
      return { items: next, ...calcTotals(next) };
    }
    case 'SET_QTY': {
      let next: CartEntry[];
      if (action.quantity <= 0) {
        next = state.items.filter(i => i.cartLineId !== action.cartLineId);
      } else {
        next = state.items.map(i =>
          i.cartLineId === action.cartLineId ? { ...i, quantity: action.quantity } : i,
        );
      }
      return { items: next, ...calcTotals(next) };
    }
    case 'SYNC_MENU': {
      const next = state.items.map(i => atCurrentPrice(i, action.products));
      return next.every((i, idx) => i === state.items[idx]) ? state : { items: next, ...calcTotals(next) };
    }
    case 'CLEAR':
      return { items: [], ...calcTotals([]) };
    default:
      return state;
  }
}

// ── Context ───────────────────────────────────────────────────────────────────

interface CartContextValue extends CartState {
  addItem:    (entry: CartEntryInput, quantity?: number, notes?: string) => void;
  removeItem: (cartLineId: string) => void;
  setQty:     (cartLineId: string, quantity: number) => void;
  clearCart:  () => void;
  // Sum of all quantities for a given productId (across all modifier configs)
  getQty:     (productId: string) => number;
  // cartLineId for a simple product (no modifiers/variants) — shorthand
  simpleLineId: (productId: string) => string;
}

const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(cartReducer, { items: [], ...calcTotals([]) });
  const { products } = useMenu();

  useEffect(() => { dispatch({ type: 'SYNC_MENU', products }); }, [products]);

  const addItem = useCallback(
    (entry: CartEntryInput, quantity?: number, notes?: string) =>
      dispatch({ type: 'ADD', entry, quantity, notes }),
    [],
  );
  const removeItem = useCallback(
    (cartLineId: string) => dispatch({ type: 'REMOVE', cartLineId }),
    [],
  );
  const setQty = useCallback(
    (cartLineId: string, quantity: number) => dispatch({ type: 'SET_QTY', cartLineId, quantity }),
    [],
  );
  const clearCart = useCallback(() => dispatch({ type: 'CLEAR' }), []);

  const getQty = useCallback(
    (productId: string) =>
      state.items
        .filter(i => i.productId === productId)
        .reduce((s, i) => s + i.quantity, 0),
    [state.items],
  );

  const simpleLineId = useCallback(
    (productId: string) => `${productId}:base`,
    [],
  );

  return (
    <CartContext.Provider value={{ ...state, addItem, removeItem, setQty, clearCart, getQty, simpleLineId }}>
      {children}
    </CartContext.Provider>
  );
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used inside <CartProvider>');
  return ctx;
}
