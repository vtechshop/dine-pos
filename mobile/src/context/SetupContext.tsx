// How far a hotel is with its setup, and whether the app is locked until then (same behaviour as the
// web app's SetupLockContext: every hotel, admin screens only). Never locks on doubt: if something
// cannot be loaded (slow server, no internet) nothing is locked.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useAuth } from './AuthContext';
import { useSettings } from './SettingsContext';
import { useFeatureFlags } from './FeatureFlagsContext';
import type { FeatureFlags } from '../types';
import { getCategories, getProducts, getSettings, getTables } from '../services/api';
import { registerSavedHandler } from '../utils/authEvents';
import { routeOpenWhileLocked, setupSteps, SetupStep } from '../utils/setupSteps';

interface SetupValue {
  steps: SetupStep[];
  locked: boolean;
  /** Registered but not approved: locked until approved, even with every step done. */
  approvalPending: boolean;
  isOpen: (route: string) => boolean;
  /** True once the hotel was locked in this session and is open now. */
  justUnlocked: boolean;
  clearJustUnlocked: () => void;
  refresh: () => void;
}

interface State { steps: SetupStep[]; locked: boolean; approvalPending: boolean; features?: FeatureFlags }
const OPEN: State = { steps: [], locked: false, approvalPending: false };

const SetupContext = createContext<SetupValue>({
  ...OPEN, isOpen: () => true, justUnlocked: false, clearJustUnlocked: () => {}, refresh: () => {},
});

export const useSetup = () => useContext(SetupContext);

async function loadState(): Promise<State> {
  const s = await getSettings();
  const pending = s.approvalPending === true;
  const [tables, categories, items] = await Promise.all([
    s.features?.tables === false ? 0 : getTables().then(a => a.length),
    getCategories().then(a => a.length),
    getProducts().then(a => a.length),
  ]);
  const steps = setupSteps(s, { tables, categories, items }, pending);
  return { steps, features: s.features, approvalPending: pending, locked: pending || steps.some(x => !x.done) };
}

export const SetupProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isLoggedIn } = useAuth();
  const { refreshSettings } = useSettings();
  const { setFlags } = useFeatureFlags();
  const [state, setState] = useState<State>(OPEN);
  const [justUnlocked, setJustUnlocked] = useState(false);
  const lockedRef = useRef(false);
  const loadId = useRef(0);

  const load = useCallback(async () => {
    const id = ++loadId.current;
    let next: State;
    try { next = await loadState(); } catch { return; } // keep what we know
    if (id !== loadId.current) return;
    if (lockedRef.current && !next.locked) {
      setJustUnlocked(true);
      refreshSettings();
      if (next.features) setFlags(next.features); // Super Admin may have changed the plan while approving
    }
    lockedRef.current = next.locked;
    setState(next);
  }, [refreshSettings, setFlags]);

  useEffect(() => {
    loadId.current++; // drop an answer still on its way for the previous login
    lockedRef.current = false;
    setState(OPEN);
    setJustUnlocked(false);
    if (isLoggedIn) load();
  }, [isLoggedIn, load]);

  // Once open, stay open: no more checks.
  const refresh = useCallback(() => { if (lockedRef.current) load(); }, [load]);

  // A detail, table, category or dish was just saved: tick the step without leaving the screen.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    registerSavedHandler((path) => {
      if (!/^\/(settings|tables|categories|products)(\/|\?|$)/.test(path)) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(refresh, 400);
    });
    return () => { registerSavedHandler(null); if (timer) clearTimeout(timer); };
  }, [refresh]);

  // Look again every minute, so everything opens soon after approval without signing in again.
  useEffect(() => {
    if (!state.approvalPending) return;
    const timer = setInterval(() => { if (AppState.currentState === 'active') refresh(); }, 60_000);
    return () => clearInterval(timer);
  }, [state.approvalPending, refresh]);

  const value = useMemo<SetupValue>(() => ({
    ...state,
    isOpen: (route) => !state.locked || routeOpenWhileLocked(route, state.approvalPending),
    justUnlocked, clearJustUnlocked: () => setJustUnlocked(false), refresh,
  }), [state, justUnlocked, refresh]);

  return <SetupContext.Provider value={value}>{children}</SetupContext.Provider>;
};
