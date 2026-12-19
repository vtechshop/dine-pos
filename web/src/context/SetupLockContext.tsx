// Loads how far the hotel is with its setup (the "Get started" counts) for the hotel admin and
// says whether DinePOS is locked until the first 4 steps are done (see utils/setupLock.ts).
// Never locks on doubt: if a count cannot be loaded (slow server, no internet) nothing is locked.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { useSettings } from './SettingsContext';
import { fetchTables } from '../api/tables';
import { fetchCategories, fetchProducts } from '../api/products';
import { fetchCashiers } from '../api/staff';
import { fetchOrders } from '../api/orders';
import { setupSteps, type SetupCounts, type SetupStep } from '../utils/getStarted';
import { isSetupLocked, lockSteps } from '../utils/setupLock';

interface SetupLockValue {
  /** Counts loaded (null until then, or for roles other than the hotel admin). */
  counts: SetupCounts | null;
  /** All 6 "Get started" steps, with done flags (empty until loaded). */
  steps: SetupStep[];
  /** The steps that must be done to unlock (tables left out when the plan has no Tables). */
  required: SetupStep[];
  locked: boolean;
  refresh: () => void;
}

const SetupLockContext = createContext<SetupLockValue>({
  counts: null, steps: [], required: [], locked: false, refresh: () => {},
});

export function useSetupLock(): SetupLockValue {
  return useContext(SetupLockContext);
}

/** Counts, or null when any count needed for the lock could not be loaded. */
async function loadCounts(tablesOn: boolean): Promise<SetupCounts | null> {
  const count = <T,>(p: Promise<T[]>) => p.then(a => a.length);
  const optional = <T,>(p: Promise<T>, fallback: T) => p.catch(() => fallback);
  try {
    const [tables, categories, items, cashiers, orders] = await Promise.all([
      tablesOn ? count(fetchTables()) : Promise.resolve(0),
      count(fetchCategories()),
      count(fetchProducts()),
      optional(count(fetchCashiers()), 0),
      optional(fetchOrders({ limit: 1 }).then(r => r.total), 0),
    ]);
    return { tables, categories, items, cashiers, orders };
  } catch {
    return null;
  }
}

export function SetupLockProvider({ children }: { children: ReactNode }) {
  const { role, hotelId } = useAuth();
  const { settings } = useSettings();
  const { pathname } = useLocation();
  const isAdmin = role === 'admin';
  const tablesOn = settings?.features?.tables !== false;
  const [counts, setCounts] = useState<SetupCounts | null>(null);
  const [tick, setTick] = useState(0);
  // Once unlocked in this session, stay unlocked (no more checks).
  const unlockedRef = useRef(false);

  const steps = useMemo(() => (counts ? setupSteps(settings, counts) : []), [settings, counts]);
  const locked = Boolean(isAdmin && settings && counts && !unlockedRef.current && isSetupLocked(steps, settings.features));
  if (counts && settings && !locked && isAdmin) unlockedRef.current = true;

  // A different hotel signs in on this device: start over. (Declared before the loader so it runs first.)
  useEffect(() => { unlockedRef.current = false; setCounts(null); }, [hotelId]);

  const ordersRef = useRef<number | null>(null);
  ordersRef.current = counts?.orders ?? null;

  // Load at start, and again on every page change while locked (a step may have just been done).
  // Once unlocked, only the Dashboard reloads them, and only while its Get started card can still
  // show (no order yet).
  useEffect(() => {
    if (!isAdmin || !hotelId) return;
    if (unlockedRef.current && !(pathname === '/dashboard' && ordersRef.current === 0)) return;
    let live = true;
    void loadCounts(tablesOn).then(c => { if (live && c) setCounts(c); });
    return () => { live = false; };
  }, [isAdmin, hotelId, tablesOn, pathname, tick]);

  const refresh = useCallback(() => setTick(t => t + 1), []);
  const value = useMemo<SetupLockValue>(() => ({
    counts, steps, required: settings ? lockSteps(steps, settings.features) : [], locked, refresh,
  }), [counts, steps, settings, locked, refresh]);

  return <SetupLockContext.Provider value={value}>{children}</SetupLockContext.Provider>;
}
