import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import type { ReactNode } from 'react';
import type { Settings } from '../types';
import { fetchSettings } from '../api/settings';
import { useAuth } from './AuthContext';
import { SETTINGS_RETRY_DELAYS_MS, settingsLoadErrorText } from '../utils/settingsLoad';

interface SettingsContextType {
  settings: Settings | null;
  loading: boolean;
  /** Why the last load failed (shown on the Settings page); null when it worked. */
  error?: string | null;
  refresh(): Promise<void>;
}

const SettingsContext = createContext<SettingsContextType | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated, role, setHotelName } = useAuth();
  // Phase 5 · Batch 7 (P4-AUTH-03): Super Admin has no hotel settings (the call only got 401)
  const hotelSession = isAuthenticated && role !== 'superadmin';
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<boolean> => {
    setLoading(true);
    try {
      const s = await fetchSettings();
      setSettings(s);
      setError(null);
      if (s.hotelName) setHotelName(s.hotelName);
      return true;
    } catch (e) {
      // Non-fatal for the rest of the app (it uses defaults), but remembered so the Settings
      // page can say what went wrong instead of showing "Loading settings…" for ever.
      setError(settingsLoadErrorText(e));
      return false;
    } finally {
      setLoading(false);
    }
  }, [setHotelName]);

  const refresh = useCallback(async () => { await load(); }, [load]);

  // First load after login. If it fails (for example while the server restarts after an
  // update), try again a few times on its own.
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!hotelSession) { setSettings(null); setError(null); return; }
    let cancelled = false;
    const attempt = async (n: number) => {
      const ok = await load();
      if (ok || cancelled || n >= SETTINGS_RETRY_DELAYS_MS.length) return;
      retryTimer.current = setTimeout(() => { if (!cancelled) void attempt(n + 1); }, SETTINGS_RETRY_DELAYS_MS[n]);
    };
    void attempt(0);
    return () => { cancelled = true; if (retryTimer.current) clearTimeout(retryTimer.current); };
  }, [hotelSession, load]);

  return (
    <SettingsContext.Provider value={{ settings, loading, error, refresh }}>
      {children}
    </SettingsContext.Provider>
  );
}

export function useSettings(): SettingsContextType {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('useSettings must be inside SettingsProvider');
  return ctx;
}
