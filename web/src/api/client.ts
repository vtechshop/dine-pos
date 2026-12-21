const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:5000/api';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

// ── Module-level auth callbacks registered by AuthContext on mount ─────────────
// Using a module singleton avoids passing callbacks through React props/context
// while keeping the API client free of React dependencies.
type TokenUpdatedFn = (token: string, refreshToken: string) => void;
type AuthExpiredFn  = () => void;

let _onTokenUpdated: TokenUpdatedFn | null = null;
let _onAuthExpired:  AuthExpiredFn  | null = null;

export function configureAuth(opts: {
  onTokenUpdated: TokenUpdatedFn;
  onAuthExpired:  AuthExpiredFn;
}): void {
  _onTokenUpdated = opts.onTokenUpdated;
  _onAuthExpired  = opts.onAuthExpired;
}

// ── Silent token refresh — singleton promise prevents concurrent refresh storms ─
//   ok          – a fresh token is in localStorage; retry the request
//   rejected    – the server refused the login (revoked / expired / inactive): sign out
//   unavailable – the server could not answer (restarting, busy, offline): keep the login
export type RefreshResult = 'ok' | 'rejected' | 'unavailable';

/** Only a definite "no" from the server ends the session; anything else is temporary. */
export function refreshFailureOutcome(status: number | null): Exclude<RefreshResult, 'ok'> {
  return status === 400 || status === 401 || status === 403 ? 'rejected' : 'unavailable';
}

const REFRESH_TIMEOUT_MS = 20_000;
let _refreshPromise: Promise<RefreshResult> | null = null;

async function refreshOnce(usedToken: string | null): Promise<RefreshResult> {
  // Another tab (or an earlier refresh in this tab) already renewed the login since this
  // request was sent: use that token. Refreshing again with the old refresh token would look
  // like token theft to the server, which then signs out every tab.
  const current = localStorage.getItem('pos_token');
  if (current && current !== usedToken) {
    const rt = localStorage.getItem('pos_refresh_token');
    if (rt) _onTokenUpdated?.(current, rt);
    return 'ok';
  }
  const rt = localStorage.getItem('pos_refresh_token');
  if (!rt) return 'rejected';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REFRESH_TIMEOUT_MS);
  try {
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ refreshToken: rt }),
      signal:  controller.signal,
    });
    if (!res.ok) return refreshFailureOutcome(res.status);
    const data = (await res.json()) as { token: string; refreshToken: string };
    localStorage.setItem('pos_token',         data.token);
    localStorage.setItem('pos_refresh_token', data.refreshToken);
    _onTokenUpdated?.(data.token, data.refreshToken);
    return 'ok';
  } catch {
    return 'unavailable';   // network error, timeout, or an unreadable reply
  } finally {
    clearTimeout(timer);
  }
}

function silentRefresh(usedToken: string | null): Promise<RefreshResult> {
  // Reuse an in-flight refresh rather than firing multiple concurrent ones
  if (_refreshPromise) return _refreshPromise;
  const run = () => refreshOnce(usedToken);
  // One refresh at a time across all open DinePOS tabs (Web Locks; run directly where missing)
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  const p: Promise<RefreshResult> = (async () => (
    locks?.request ? await locks.request('dinepos-token-refresh', run) : run()
  ))().finally(() => { _refreshPromise = null; });
  _refreshPromise = p;
  return p;
}

// Exposed so SocketContext can read the current token without importing React context
export function getStoredToken(): string | null {
  return localStorage.getItem('pos_token');
}

/** Fired on window after any successful change (POST, PUT, PATCH, DELETE); detail = { path, method }. */
export const SAVED_EVENT = 'dinepos:saved';

// ── Extended RequestInit — internal flag prevents recursive refresh on retry ───
interface ExtendedInit extends RequestInit {
  _isRetry?: boolean;
}

export async function apiFetch<T>(path: string, init: ExtendedInit = {}): Promise<T> {
  const { _isRetry = false, ...fetchInit } = init;
  const token = localStorage.getItem('pos_token');

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 20_000);

  const isFormData = fetchInit.body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...fetchInit,
      signal: fetchInit.signal ?? controller.signal,
      headers: {
        ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(fetchInit.headers as Record<string, string> | undefined),
      },
    }).finally(() => clearTimeout(timeoutId));
  } catch (err) {
    // Pages show error.message as is. The browser's own texts ("signal is aborted without
    // reason", "Failed to fetch") mean nothing to staff, so say what happened. The error kinds
    // stay the same (timeout / network) so the offline bill queue still retries them.
    if (!fetchInit.signal && controller.signal.aborted) {
      const timeout = new Error('The server took too long to answer. Please try again.');
      timeout.name = 'TimeoutError';
      throw timeout;
    }
    if (err instanceof TypeError) {
      throw new TypeError('Could not reach the server. Check the internet connection and try again.');
    }
    throw err;
  }

  if (!res.ok) {
    // ── H-03: 401 interception — attempt silent refresh then retry once ─────
    // Skip interception for auth endpoints: a 401 there is "wrong credentials",
    // not an expired session, so the page-reload redirect must not fire.
    const isAuthEndpoint = path === '/auth/login' || path === '/auth/cashier' || path === '/auth/kitchen';
    if (res.status === 401 && !_isRetry && !isAuthEndpoint) {
      const refreshed = await silentRefresh(token);
      if (refreshed === 'ok') {
        // Retry the original request with the new token now in localStorage
        return apiFetch<T>(path, { ...init, _isRetry: true });
      }
      if (refreshed === 'unavailable') {
        // The server could not answer (restart, busy, no internet). Keep the login; the next
        // request tries the refresh again.
        throw new ApiError(503, 'Could not reach the server. You are still signed in — try again in a moment.', 'REFRESH_UNAVAILABLE');
      }
      // Refresh failed: clear auth state and force back to correct login page.
      // Super admin sessions have no refresh token — hotel API 401s fired from
      // shared contexts (NotificationContext, SettingsProvider) must NOT
      // redirect; just throw so the catch in each context handles it silently.
      _onAuthExpired?.();
      if (
        localStorage.getItem('pos_role') !== 'superadmin' &&
        !window.location.pathname.includes('subscription-expired')
      ) {
        window.location.replace('/login');
      }
      throw new ApiError(401, 'Session expired');
    }
    const body = (await res.json().catch(() => ({}))) as { message?: string; code?: string; hotelName?: string; expiredOn?: string; subscriptionType?: string; hotelId?: string };
    if (res.status === 403 && (body.code === 'TRIAL_EXPIRED' || body.code === 'PLAN_EXPIRED')) {
      sessionStorage.setItem('sub_expired_info', JSON.stringify({
        code:             body.code,
        hotelName:        body.hotelName        ?? '',
        expiredOn:        body.expiredOn         ?? '',
        subscriptionType: body.subscriptionType  ?? 'trial',
        hotelId:          body.hotelId           ?? '',
      }));
      if (!window.location.pathname.includes('subscription-expired')) {
        window.location.replace('/subscription-expired');
      }
      throw new ApiError(403, body.message ?? 'Subscription expired', body.code);
    }
    throw new ApiError(res.status, body.message ?? `HTTP ${res.status}`, body.code);
  }

  // Tell the app something was saved (the setup guide re-checks its steps on it).
  const method = (fetchInit.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && typeof window !== 'undefined') {
    try { window.dispatchEvent(new CustomEvent(SAVED_EVENT, { detail: { path, method } })); } catch { /* old browser */ }
  }

  return res.json() as Promise<T>;
}
