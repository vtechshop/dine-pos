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
import { SAVED_EVENT } from '../api/client';
import { setupSteps, type SetupCounts, type SetupStep } from '../utils/getStarted';
import { isSetupLocked, lockSteps, pathOpenWhileLocked, pathOpenWhilePending } from '../utils/setupLock';

interface SetupLockValue {
  /** Counts loaded (null until then, or for roles other than the hotel admin). */
  counts: SetupCounts | null;
  /** All 6 "Get started" steps, with done flags (empty until loaded). */
  steps: SetupStep[];
  /** The steps that must be done to unlock (tables left out when the plan has no Tables). */
  required: SetupStep[];
  locked: boolean;
  /** The owner is setting up before approval: locked until approved, even with every step done. */
  approvalPending: boolean;
  /** May this page be used right now (always true when not locked)? */
  isOpen: (pathname: string) => boolean;
  /** True once the hotel was locked in this session and has just finished its setup. */
  justUnlocked: boolean;
  clearJustUnlocked: () => void;
  refresh: () => void;
}

const SetupLockContext = createContext<SetupLockValue>({
  counts: null, steps: [], required: [], locked: false, approvalPending: false, isOpen: () => true, justUnlocked: false, clearJustUnlocked: () => {}, refresh: () => {},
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
  const { settings, refresh: refreshSettings } = useSettings();
  const { pathname } = useLocation();
  const isAdmin = role === 'admin';
  const tablesOn = settings?.features?.tables !== false;
  const [counts, setCounts] = useState<SetupCounts | null>(null);
  const [tick, setTick] = useState(0);
  // Once unlocked in this session, stay unlocked (no more checks).
  const unlockedRef = useRef(false);

  // Waiting for approval: the legal details (GST, FSSAI, PAN) are a step too (owner, 21 Dec 2026).
  const legalStep = Boolean(isAdmin && settings?.approvalPending === true);
  const steps = useMemo(() => (counts ? setupSteps(settings, counts, { legal: legalStep }) : []), [settings, counts, legalStep]);
  // Setting up before approval: only the setup pages, whatever the steps (the server says the same).
  const approvalPending = Boolean(isAdmin && settings?.approvalPending === true);
  const locked = approvalPending
    || Boolean(isAdmin && settings && counts && !unlockedRef.current && isSetupLocked(steps, settings.features));
  if (counts && settings && !locked && isAdmin) unlockedRef.current = true;

  // Seen locked in this session, then finished: say so once (the setup guide shows "All set").
  const wasLockedRef = useRef(false);
  const [justUnlocked, setJustUnlocked] = useState(false);
  useEffect(() => {
    if (locked) wasLockedRef.current = true;
    else if (wasLockedRef.current && counts && settings) { wasLockedRef.current = false; setJustUnlocked(true); }
  }, [locked, counts, settings]);
  const clearJustUnlocked = useCallback(() => setJustUnlocked(false), []);

  // A different hotel signs in on this device: start over. (Declared before the loader so it runs first.)
  useEffect(() => {
    unlockedRef.current = false; wasLockedRef.current = false; setJustUnlocked(false); setCounts(null);
  }, [hotelId]);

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

  // Waiting for approval: look again every minute, so everything opens soon after approval
  // (the "All set" bar then shows) without signing in again.
  useEffect(() => {
    if (!approvalPending) return;
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void refreshSettings(); }, 60_000);
    return () => clearInterval(timer);
  }, [approvalPending, refreshSettings]);

  const isOpen = useCallback((path: string) => !locked
    || (approvalPending ? pathOpenWhilePending(path) : pathOpenWhileLocked(path)), [locked, approvalPending]);

  // While locked, re-check the steps as soon as a table, category or dish is saved, so the
  // setup guide can show "Next step" without the admin leaving the page.
  useEffect(() => {
    if (!locked) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onSaved = (e: Event) => {
      const path = String((e as CustomEvent<{ path?: string }>).detail?.path ?? '');
      if (!/^\/(tables|categories|products|ai-menu)(\/|\?|$)/.test(path)) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(refresh, 400);
    };
    window.addEventListener(SAVED_EVENT, onSaved);
    return () => { window.removeEventListener(SAVED_EVENT, onSaved); if (timer) clearTimeout(timer); };
  }, [locked, refresh]);

  const value = useMemo<SetupLockValue>(() => ({
    counts, steps, required: settings ? lockSteps(steps, settings.features) : [], locked, approvalPending, isOpen,
    justUnlocked, clearJustUnlocked, refresh,
  }), [counts, steps, settings, locked, approvalPending, isOpen, justUnlocked, clearJustUnlocked, refresh]);

  return <SetupLockContext.Provider value={value}>{children}</SetupLockContext.Provider>;
}
