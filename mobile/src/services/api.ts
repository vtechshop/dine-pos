import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { API_BASE_URL } from '../utils/constants';
import { readFreeTableReply, freeTableBody, FreeTableOutcome } from '../utils/freeTable';
import { Category, Product, Order, Settings, DailyReport, Hotel, SuperAdminStats, Table, Reservation, Expense, WasteLog, PnLReport, Customer, Ingredient, GSTReport, TallyReport, GSTR1Json, RemoteConfig, Device, AppNotification, FeatureFlags, LoyaltyConfig, LoyaltyCustomer, LoyaltyTransaction, AggregatorIntegration, AggregatorSyncStatus, WebhookLog, ExecutiveDashboard, MorningBrief, BriefHistoryResponse, AIDailyReport, SalesForecast, InventoryForecast, AIAlertResult, AIRecommendationSet, AIStaffAnalyticsReport, AIKitchenAnalyticsReport, AIChatResponse, AIChatHistoryResponse, OcrJobsResponse, OcrReviewScreen, Coupon, CouponValidation, GiftVoucher, WalletTransaction, ModifierGroup } from '../types';
import { navigateGlobal } from '../utils/navigationRef';
import { emitSaved, emitSessionExpired } from '../utils/authEvents';

const API_URL_STORAGE_KEY  = '@hotel_pos_api_base_url';
const HOTEL_ID_STORAGE_KEY = '@hotel_pos_hotel_id';
// Separate key for kiosk device binding — never overwritten by staff login/logout
const KIOSK_HOTEL_ID_KEY   = '@kiosk_hotel_id';

// SecureStore keys (no @ — Android Keystore only allows [a-zA-Z0-9._-]).
// AsyncStorage legacy keys kept for one-time migration on first read.
const JWT_STORAGE_KEY          = '@hotel_pos_jwt_token';
const REFRESH_TOKEN_STORAGE_KEY = '@hotel_pos_refresh_token';
const SEC_JWT_KEY           = 'hotel_pos_jwt_token';
const SEC_REFRESH_KEY       = 'hotel_pos_refresh_token';

// Reads from SecureStore; on first access migrates from AsyncStorage if present.
const secureGet = async (secureKey: string, legacyKey: string): Promise<string | null> => {
  try {
    const val = await SecureStore.getItemAsync(secureKey);
    if (val !== null) return val;
    // One-time migration from AsyncStorage
    const legacy = await AsyncStorage.getItem(legacyKey);
    if (legacy) {
      await SecureStore.setItemAsync(secureKey, legacy);
      await AsyncStorage.removeItem(legacyKey);
      return legacy;
    }
    return null;
  } catch {
    // Fallback to AsyncStorage on devices where SecureStore is unavailable
    try { return await AsyncStorage.getItem(legacyKey); } catch { return null; }
  }
};

let _cachedBaseUrl: string | null = null;
let _cachedToken: string | null = null;
let _cachedRefreshToken: string | null = null;

export const getBaseUrl = async (): Promise<string> => {
  if (_cachedBaseUrl) return _cachedBaseUrl;
  try {
    // The server address can no longer be changed in Settings. Release builds always use the
    // built-in server, so a phone that saved a wrong address earlier reconnects on its own.
    const stored = __DEV__ ? await AsyncStorage.getItem(API_URL_STORAGE_KEY) : null;
    _cachedBaseUrl = stored?.trim() || API_BASE_URL;
  } catch {
    _cachedBaseUrl = API_BASE_URL;
  }
  return _cachedBaseUrl;
};

export const clearApiUrlCache = () => { _cachedBaseUrl = null; };

// Returns the socket.io server URL (strips /api suffix from base URL)
export const getSocketUrl = async (): Promise<string> => {
  const base = await getBaseUrl();
  return base.replace(/\/api$/, '');
};

// ── JWT helpers ─────────────────────────────────────────────────────────────

export const saveToken = async (token: string): Promise<void> => {
  _cachedToken = token;
  try {
    await SecureStore.setItemAsync(SEC_JWT_KEY, token);
  } catch {
    await AsyncStorage.setItem(JWT_STORAGE_KEY, token);
  }
};

export const getToken = async (): Promise<string | null> => {
  if (_cachedToken) return _cachedToken;
  _cachedToken = await secureGet(SEC_JWT_KEY, JWT_STORAGE_KEY);
  return _cachedToken;
};

export const clearToken = async (): Promise<void> => {
  _cachedToken = null;
  try { await SecureStore.deleteItemAsync(SEC_JWT_KEY); } catch { /* ignore */ }
  await AsyncStorage.removeItem(JWT_STORAGE_KEY);
  // hotelId is kept after logout so the customer kiosk menu still works
};

// ── Refresh token helpers ────────────────────────────────────────────────────

export const saveRefreshToken = async (token: string): Promise<void> => {
  _cachedRefreshToken = token;
  try {
    await SecureStore.setItemAsync(SEC_REFRESH_KEY, token);
  } catch {
    await AsyncStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, token);
  }
};

export const getRefreshToken = async (): Promise<string | null> => {
  if (_cachedRefreshToken) return _cachedRefreshToken;
  _cachedRefreshToken = await secureGet(SEC_REFRESH_KEY, REFRESH_TOKEN_STORAGE_KEY);
  return _cachedRefreshToken;
};

export const clearRefreshToken = async (): Promise<void> => {
  _cachedRefreshToken = null;
  try { await SecureStore.deleteItemAsync(SEC_REFRESH_KEY); } catch { /* ignore */ }
  await AsyncStorage.removeItem(REFRESH_TOKEN_STORAGE_KEY);
};

export const getStoredHotelId = async (): Promise<string | null> => {
  try {
    return await AsyncStorage.getItem(HOTEL_ID_STORAGE_KEY);
  } catch {
    return null;
  }
};

// Returns the kiosk-locked hotel ID (set once by admin via Settings → Lock as Kiosk Device).
// Never overwritten by staff login/logout — this is the correct source for customer-facing screens.
export const getKioskHotelId = async (): Promise<string | null> => {
  try {
    return await AsyncStorage.getItem(KIOSK_HOTEL_ID_KEY);
  } catch {
    return null;
  }
};

export const setKioskHotelId = async (hotelId: string): Promise<void> => {
  await AsyncStorage.setItem(KIOSK_HOTEL_ID_KEY, hotelId);
};

export const clearKioskHotelId = async (): Promise<void> => {
  await AsyncStorage.removeItem(KIOSK_HOTEL_ID_KEY);
};

// Customer-facing screens always use this — kiosk lock takes priority over login session.
export const getEffectiveHotelId = async (): Promise<string | null> => {
  const kiosk = await getKioskHotelId();
  if (kiosk) return kiosk;
  return getStoredHotelId();
};

// ── Super admin session token (SecureStore) ──────────────────────────────────

const SEC_SUPER_ADMIN_KEY = 'hotel_pos_super_admin_token';
let _cachedSuperAdminToken: string | null = null;

type SATokenExpiredCallback = () => void;
let _saTokenExpiredCb: SATokenExpiredCallback | null = null;
export const onSATokenExpired = (cb: SATokenExpiredCallback): void => {
  _saTokenExpiredCb = cb;
};

export const saveSuperAdminToken = async (token: string): Promise<void> => {
  _cachedSuperAdminToken = token;
  try { await SecureStore.setItemAsync(SEC_SUPER_ADMIN_KEY, token); } catch { /* in-memory only on failure */ }
};

export const getSuperAdminToken = async (): Promise<string | null> => {
  if (_cachedSuperAdminToken) return _cachedSuperAdminToken;
  try { _cachedSuperAdminToken = await SecureStore.getItemAsync(SEC_SUPER_ADMIN_KEY); } catch { _cachedSuperAdminToken = null; }
  return _cachedSuperAdminToken;
};

export const clearSuperAdminToken = async (): Promise<void> => {
  _cachedSuperAdminToken = null;
  try { await SecureStore.deleteItemAsync(SEC_SUPER_ADMIN_KEY); } catch { /* ignore */ }
};

// Legacy credential store — kept for backward compat during rollout
let superAdminCredentials = { id: '', pass: '' };
export const setSuperAdminCredentials = (id: string, pass: string) => {
  superAdminCredentials = { id, pass };
};

// ── JWT helpers (no external library) ────────────────────────────────────────

// Decodes the payload section of a JWT without verifying the signature.
export const decodeJwtPayload = (token: string): Record<string, any> | null => {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    // base64url → base64 + padding
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '=='.slice(0, (4 - (b64.length % 4)) % 4);
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
};

// Returns the JWT expiry as a unix-epoch ms value, or null if not decodable.
export const getJwtExpiryMs = async (): Promise<number | null> => {
  const token = await getToken();
  if (!token) return null;
  const payload = decodeJwtPayload(token);
  if (typeof payload?.exp !== 'number') return null;
  return payload.exp * 1000;
};

// ── Token refresh singleton ──────────────────────────────────────────────────
// Prevents concurrent 401s from firing multiple parallel refresh attempts.

let _refreshing: Promise<boolean> | null = null;

// Why the last refresh failed. Only 'rejected' (server said the refresh token is invalid / no
// token stored) means the session is really over. 'unreachable' = timeout, network, 429 or 5xx
// (e.g. Render cold start) — the tokens are still good, so the user must NOT be logged out.
export type RefreshOutcome = 'ok' | 'rejected' | 'unreachable';
let _lastRefreshOutcome: RefreshOutcome = 'ok';
export const getLastRefreshOutcome = (): RefreshOutcome => _lastRefreshOutcome;

// ── Proactive token refresh scheduler ───────────────────────────────────────
// Fires 5 minutes before the JWT expires so the user never hits a 401 mid-session.
let _proactiveRefreshTimer: ReturnType<typeof setTimeout> | null = null;

const scheduleProactiveRefresh = (expiryMs: number): void => {
  if (_proactiveRefreshTimer) clearTimeout(_proactiveRefreshTimer);
  const delay = expiryMs - Date.now() - 5 * 60 * 1000; // 5 min before expiry
  if (delay <= 0) return; // already expired or <5 min left — let reactive path handle it
  _proactiveRefreshTimer = setTimeout(async () => {
    _proactiveRefreshTimer = null;
    const ok = await tryRefreshTokens();
    if (ok) {
      const newExp = await getJwtExpiryMs();
      if (newExp) scheduleProactiveRefresh(newExp);
    }
  }, delay);
};

export const cancelProactiveRefresh = (): void => {
  if (_proactiveRefreshTimer) { clearTimeout(_proactiveRefreshTimer); _proactiveRefreshTimer = null; }
};

const _doRefresh = async (): Promise<boolean> => {
  const refreshToken = await getRefreshToken();
  if (!refreshToken) { _lastRefreshOutcome = 'rejected'; return false; }
  try {
    const result = await fetchAPI<{ token: string; refreshToken: string }>(
      '/auth/refresh',
      { method: 'POST', body: JSON.stringify({ refreshToken }) },
      true,   // skipAuth — no Bearer header needed
      0,      // no retries on the refresh call itself
      false,  // _isTokenRetry
      55_000, // 55s timeout — Render free tier can take ~50s to cold-start
    );
    await Promise.all([saveToken(result.token), saveRefreshToken(result.refreshToken)]);
    const expMs = await getJwtExpiryMs();
    if (expMs) scheduleProactiveRefresh(expMs);
    _lastRefreshOutcome = 'ok';
    return true;
  } catch (err: any) {
    // Only wipe tokens when the server explicitly rejected them (401/403).
    // Network timeouts leave the tokens intact so the next API call can retry
    // the refresh once the server has finished waking up (Render free-tier cold start).
    if (err?.status === 401 || err?.status === 403) {
      _lastRefreshOutcome = 'rejected';
      await Promise.all([clearToken(), clearRefreshToken()]);
    } else {
      _lastRefreshOutcome = 'unreachable';
    }
    return false;
  }
};

export const tryRefreshTokens = (): Promise<boolean> => {
  if (_refreshing) return _refreshing;
  _refreshing = _doRefresh().finally(() => { _refreshing = null; });
  return _refreshing;
};

// Validates the stored JWT locally (expiry check) and refreshes if needed.
// Safe to call at app launch — avoids a network round-trip when token is still fresh.
export const validateSession = async (): Promise<'valid' | 'refreshed' | 'expired' | 'unreachable'> => {
  const token = await getToken();
  if (!token) {
    const ok = await tryRefreshTokens();
    return ok ? 'refreshed' : getLastRefreshOutcome() === 'unreachable' ? 'unreachable' : 'expired';
  }
  const payload = decodeJwtPayload(token);
  // If we can't decode, trust the token and let the server reject if stale.
  if (typeof payload?.exp !== 'number') return 'valid';
  if (payload.exp * 1000 > Date.now()) return 'valid';
  // Token expired — attempt silent refresh. Server unreachable ≠ session over.
  const ok = await tryRefreshTokens();
  return ok ? 'refreshed' : getLastRefreshOutcome() === 'unreachable' ? 'unreachable' : 'expired';
};

// ── Generic fetch wrapper ────────────────────────────────────────────────────

// Server clock minus phone clock, from the last answer: a phone's date can be wrong.
let serverClockOffset = 0;
const noteServerTime = (res: Response): void => {
  const t = Date.parse(res.headers.get('date') || '');
  if (t) serverClockOffset = t - Date.now();
};
// Cashier and kitchen lists show the last 24 hours only; older orders stay with the admin (Orders).
const inLast24Hours = (iso?: string | null): boolean =>
  Date.parse(iso || '') >= Date.now() + serverClockOffset - 24 * 3600_000;

const fetchAPI = async <T>(
  endpoint: string,
  options?: RequestInit,
  skipAuth = false,
  retries = 2,
  _isTokenRetry = false,
  timeoutMs = 12_000,
): Promise<T> => {
  const baseUrl = await getBaseUrl();

  // 'no-cache' makes the server send fresh data instead of "304 Not Modified" when Android's HTTP
  // layer adds If-None-Match by itself. A 304 has no body, so any unchanged list (tables, menu…)
  // used to fail with "Failed to load" — e.g. Floor Map showed no tables.
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-cache',
    Pragma: 'no-cache',
  };
  if (!skipAuth) {
    const token = await getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
  }
  const mergedHeaders = options?.headers
    ? { ...headers, ...(options.headers as Record<string, string>) }
    : headers;

  let lastError: Error = new Error('Unknown error');

  let bustCache = false;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    // After a 304, retry with a unique URL so no cache can answer it.
    const url = bustCache
      ? `${baseUrl}${endpoint}${endpoint.includes('?') ? '&' : '?'}_ts=${Date.now()}`
      : `${baseUrl}${endpoint}`;

    try {
      const response = await fetch(url, {
        ...options,
        headers: mergedHeaders,
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      noteServerTime(response);

      if (!response.ok) {
        // 304 Not Modified: server data unchanged. The app doesn't maintain an HTTP
        // cache, so we can't substitute the previous body. Treat as retriable so the
        // next attempt (without conditional headers) gets a full 200 response.
        // This happens when Android's OkHttp layer adds If-None-Match automatically.
        if (response.status === 304) {
          lastError = new Error('Could not refresh data. Pull down to try again.');
          bustCache = true;
          continue;
        }

        const errBody = await response.json().catch(() => ({}));

        // 401: try refreshing tokens once (never on the refresh endpoint itself)
        if (response.status === 401 && !skipAuth && !_isTokenRetry && endpoint !== '/auth/refresh') {
          const refreshed = await tryRefreshTokens();
          if (refreshed) {
            return fetchAPI<T>(endpoint, options, skipAuth, retries, true);
          }
          if (getLastRefreshOutcome() === 'unreachable') {
            // Server slow / waking up / network blip — keep the user logged in and let them retry.
            const err: any = new Error('Server is not responding. Please try again in a moment.');
            err.code = 'REFRESH_UNREACHABLE';
            throw err;
          }
          // Refresh token really rejected — notify AuthContext to clear state and redirect.
          emitSessionExpired().catch(() => {});
          const err: any = new Error('Session expired. Please login again.');
          err.code = 'SESSION_EXPIRED';
          throw err;
        }

        // Don't retry other client errors (4xx)
        if (response.status < 500) {
          const err: any = new Error(errBody.message || 'Request failed');
          err.status = response.status;
          if (errBody.code) err.code = errBody.code;
          if (errBody.hotelId) err.hotelId = String(errBody.hotelId);
          if (errBody.code === 'TRIAL_EXPIRED' || errBody.code === 'PLAN_EXPIRED') {
            const expiredOnRaw = errBody.expiredOn;
            const expiredOn = expiredOnRaw
              ? new Date(expiredOnRaw).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
              : 'Unknown';
            // Backend sends hotelId in expired responses — persist it so Subscribe Now works
            // even on a fresh device where no prior login stored it.
            if (errBody.hotelId) {
              AsyncStorage.setItem(HOTEL_ID_STORAGE_KEY, String(errBody.hotelId)).catch(() => {});
            }
            navigateGlobal('SubscriptionExpired', {
              hotelName: errBody.hotelName || 'Your Business',
              expiredOn,
              subscriptionType: errBody.subscriptionType || 'trial',
            });
          }
          throw err;
        }
        // Retry server errors (5xx) after backoff
        lastError = new Error(errBody.message || `Server error (${response.status})`);
        if (attempt < retries) {
          await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
          continue;
        }
        throw lastError;
      }

      if (options?.method && options.method !== 'GET') emitSaved(endpoint);
      return response.json();
    } catch (error: any) {
      clearTimeout(timeoutId);

      if (error.name === 'AbortError') {
        lastError = new Error('Request timed out. Check your connection.');
      } else if (error.message === 'Network request failed') {
        lastError = new Error('Server unreachable. Check Wi-Fi and server.');
      } else {
        lastError = error;
      }

      // Retry on timeout or network errors
      const isRetryable = error.name === 'AbortError' || error.message === 'Network request failed';
      if (isRetryable && attempt < retries) {
        await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
        continue;
      }
      throw lastError;
    }
  }

  throw lastError;
};

// ==================== AUTH ====================

export const adminLogin = async (
  userId: string,
  password: string
): Promise<{
  success: boolean;
  token: string;
  refreshToken?: string;
  hotelId: string;
  hotelName: string;
  status?: string;
  trialDaysRemaining?: number;
  trialEndDate?: string;
  subscriptionPlan?: string;
  features?: FeatureFlags;
}> => {
  const result = await fetchAPI<{
    success: boolean;
    token: string;
    refreshToken?: string;
    hotelId: string;
    hotelName: string;
    status?: string;
    trialDaysRemaining?: number;
    trialEndDate?: string;
    subscriptionPlan?: string;
    features?: FeatureFlags;
  }>(
    '/auth/login',
    { method: 'POST', body: JSON.stringify({ userId, password }) },
    true // skip auth header on login
  );
  if (result.token) {
    await saveToken(result.token);
    const expMs = await getJwtExpiryMs();
    if (expMs) scheduleProactiveRefresh(expMs);
  }
  if (result.refreshToken) await saveRefreshToken(result.refreshToken);
  if (result.hotelId) await AsyncStorage.setItem(HOTEL_ID_STORAGE_KEY, result.hotelId);
  return result;
};

export const logout = async (): Promise<void> => {
  const refreshToken = await getRefreshToken();
  // Fire-and-forget server-side revocation — don't block or crash on failure
  if (refreshToken) {
    fetchAPI('/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
    }, true, 0).catch(() => {});
  }
  cancelProactiveRefresh();
  await Promise.all([clearToken(), clearRefreshToken()]);
};

// ==================== CATEGORIES ====================

export const getCategories = (timeoutMs?: number): Promise<Category[]> => {
  return fetchAPI<Category[]>('/categories', undefined, false, 2, false, timeoutMs ?? 12_000);
};

export const createCategory = (data: Partial<Category>): Promise<Category> => {
  return fetchAPI<Category>('/categories', {
    method: 'POST',
    body: JSON.stringify(data),
  });
};

export const updateCategory = (
  id: string,
  data: Partial<Category>
): Promise<Category> => {
  return fetchAPI<Category>(`/categories/${id}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
};

export const deleteCategory = (id: string): Promise<void> => {
  return fetchAPI(`/categories/${id}`, { method: 'DELETE' });
};

// ==================== PRODUCTS ====================

export const getProducts = (categoryId?: string, onlyAvailable?: boolean, timeoutMs?: number): Promise<Product[]> => {
  const params: string[] = [];
  if (categoryId) params.push(`category=${categoryId}`);
  if (onlyAvailable) params.push('available=true');
  const query = params.length > 0 ? `?${params.join('&')}` : '';
  return fetchAPI<Product[]>(`/products${query}`, undefined, false, 2, false, timeoutMs ?? 12_000);
};

export const createProduct = (data: Partial<Product>): Promise<Product> => {
  return fetchAPI<Product>('/products', {
    method: 'POST',
    body: JSON.stringify(data),
  });
};

export const updateProduct = (
  id: string,
  data: Partial<Product>
): Promise<Product> => {
  return fetchAPI<Product>(`/products/${id}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
};

export const deleteProduct = (id: string): Promise<void> => {
  return fetchAPI(`/products/${id}`, { method: 'DELETE' });
};

// ==================== IMAGE UPLOAD ====================

export const uploadImage = async (uri: string): Promise<string> => {
  const baseUrl = await getBaseUrl();
  const token = await getToken();

  const formData = new FormData();
  const filename = uri.split('/').pop() || 'photo.jpg';
  const match = /\.(\w+)$/.exec(filename);
  const type = match ? `image/${match[1].toLowerCase()}` : 'image/jpeg';

  formData.append('image', { uri, name: filename, type } as any);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 30000); // 30s for upload

  try {
    const response = await fetch(`${baseUrl}/uploads/image`, {
      method: 'POST',
      headers: {
        'Content-Type': 'multipart/form-data',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: formData,
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Upload failed');
    }

    const data: { url: string } = await response.json();
    return data.url; // e.g. "/uploads/filename.jpg"
  } catch (error: any) {
    clearTimeout(timeoutId);
    if (error.name === 'AbortError') throw new Error('Upload timed out.');
    throw error;
  }
};

export const uploadPlaceholderImage = async (sourceUrl: string): Promise<string> => {
  const data = await fetchAPI<{ url: string }>('/uploads/placeholder-image', {
    method: 'POST',
    body: JSON.stringify({ sourceUrl }),
  });
  return data.url;
};

// ==================== ORDERS ====================

export const getOrders = (
  params?: Record<string, string | string[]>
): Promise<{ orders: Order[]; total: number; page: number; pages: number }> => {
  // Arrays become repeated keys (?status=a&status=b) — the backend turns those into $in.
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (Array.isArray(v)) v.forEach(x => sp.append(k, x)); else sp.append(k, v);
  }
  const qs = sp.toString();
  const query = qs ? '?' + qs : '';
  return fetchAPI(`/orders${query}`);
};

export const getOrder = (id: string): Promise<Order> => {
  return fetchAPI<Order>(`/orders/${id}`);
};

export const createOrder = (data: Partial<Order>): Promise<Order> => {
  return fetchAPI<Order>('/orders', {
    method: 'POST',
    body: JSON.stringify(data),
  });
};

// Public order placement — no auth, used by customer QR menu kiosk
export const createPublicOrder = async (data: {
  hotel: string;
  source?: 'dine-in' | 'qr';
  items: Array<{
    product: string;
    productName: string;
    quantity: number;
    price: number;
    taxPercent: number;
    taxAmount: number;
    total: number;
  }>;
  tableNumber?: string;
  customerName?: string;
  customerPhone?: string;
  notes?: string;
  isParcel?: boolean;
  // Required by legacy backend handler which trusts client totals;
  // new backend recalculates server-side and ignores these.
  subtotal?: number;
  taxTotal?: number;
  grandTotal?: number;
  orderSource?: string;
  paymentMethod?: string;
  status?: string;
}): Promise<Order> => {
  return fetchAPI<Order>('/public/orders', {
    method: 'POST',
    body: JSON.stringify(data),
  }, true); // skipAuth — public endpoint, no JWT needed
};

export const updateOrder = (
  id: string,
  data: Partial<Order>
): Promise<Order> => {
  return fetchAPI<Order>(`/orders/${id}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
};

export const updateOrderStatus = (
  id: string,
  status: Order['status']
): Promise<Order> => {
  return fetchAPI<Order>(`/orders/${id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
};

// ==================== CUSTOMERS ====================

export const getCustomers = (params?: { from?: string; to?: string }, timeoutMs?: number): Promise<{ customers: Customer[]; total: number }> => {
  const query = params && params.from && params.to ? `?${new URLSearchParams(params).toString()}` : '';
  return fetchAPI(`/orders/customers${query}`, undefined, false, 2, false, timeoutMs ?? 12_000);
};

// ==================== REPORTS ====================

export const getProductSalesReport = (date?: string): Promise<{ date: string; products: { productName: string; totalQty: number; totalRevenue: number }[] }> => {
  const query = date ? `?date=${date}` : '';
  return fetchAPI(`/orders/reports/products${query}`);
};

export const getLowStockProducts = (threshold = 5): Promise<{ products: Product[]; threshold: number }> => {
  return fetchAPI(`/products/alerts/low-stock?threshold=${threshold}`);
};

export const getDailyReport = (date?: string): Promise<DailyReport> => {
  const query = date ? `?date=${date}` : '';
  return fetchAPI<DailyReport>(`/orders/reports/daily${query}`);
};

export const getRangeReport = (from: string, to: string): Promise<DailyReport> =>
  fetchAPI<DailyReport>(`/orders/reports/range?from=${from}&to=${to}`);

export const getGSTReport = (from: string, to: string): Promise<GSTReport> => {
  return fetchAPI<GSTReport>(`/reports/gst?from=${from}&to=${to}`);
};

export const getTallyExport = (from: string, to: string): Promise<TallyReport> => {
  return fetchAPI<TallyReport>(`/reports/tally?from=${from}&to=${to}`);
};

export const getGSTR1Json = async (from: string, to: string): Promise<{ file: GSTR1Json; notes: string[] }> => {
  const res = await fetchAPI<{ file: GSTR1Json; notes: string[] } | GSTR1Json>(`/reports/gstr1-json?from=${from}&to=${to}&notes=1`);
  return 'file' in res ? res : { file: res, notes: [] };   // a server without notes sends the file itself
};

// ==================== SETTINGS ====================

export const getSettings = (timeoutMs?: number): Promise<Settings> => {
  return fetchAPI<Settings>('/settings', undefined, false, 2, false, timeoutMs ?? 12_000);
};

export const updateSettings = (data: Partial<Settings>): Promise<Settings> => {
  return fetchAPI<Settings>('/settings', {
    method: 'PUT',
    body: JSON.stringify(data),
  });
};

// ==================== PUBLIC MENU (customer kiosk — no auth) ====================

export const getPublicMenu = async (): Promise<{
  hotel: { name: string; address: string; phone: string; currency: string };
  categories: Category[];
  products: Product[];
}> => {
  const hotelId = await getEffectiveHotelId();
  const query = hotelId ? `?hotel=${hotelId}` : '';
  return fetchAPI(`/public/menu${query}`, undefined, true);
};

// ==================== SEED ====================

export const seedData = (): Promise<{ message: string }> => {
  return fetchAPI('/seed', { method: 'POST' });
};

export const resetDemoData = (): Promise<{ message: string }> => {
  return fetchAPI('/seed', { method: 'DELETE' });
};

// ==================== HOTEL REGISTRATION ====================

/** loginId/password: the login the owner chooses; Super Admin approval makes it the hotel's Admin ID. */
export const registerHotel = (data: Partial<Hotel> & { loginId?: string; password?: string }): Promise<{ message: string; hotelId: string }> => {
  return fetchAPI('/hotels/register', { method: 'POST', body: JSON.stringify(data) }, true);
};

/** Live "is this login ID free?" for the registration form. */
export const checkLoginId = (id: string): Promise<{ available: boolean; message?: string }> => {
  return fetchAPI(`/hotels/login-id-available?id=${encodeURIComponent(id)}`, undefined, true);
};

export const checkHotelStatus = (phone: string): Promise<Partial<Hotel>> => {
  return fetchAPI(`/hotels/status/${phone}`, undefined, true);
};

export const resubmitHotel = (phone: string, data: Partial<Hotel>): Promise<{ message: string }> => {
  return fetchAPI(`/hotels/resubmit/${phone}`, { method: 'PUT', body: JSON.stringify(data) }, true);
};

/** Forgot password: sends a reset request to Super Admin, as the web sign-in page does. Same reply whether or not the hotel exists. */
export const requestPasswordReset = (identifier: string): Promise<{ message: string }> => {
  return fetchAPI('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ identifier }) }, true);
};

/** Signed-in hotel admin changes their own password. Not retried: a repeat after success would say "Current password is wrong". */
export const changePassword = (currentPassword: string, newPassword: string): Promise<{ message: string }> => {
  return fetchAPI('/auth/change-password', { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) }, false, 0);
};

// ── DinePOS subscription for an expired hotel (no login available) ──
// The server only allows these for hotels that are really expired.
export const getSaasStatusPublic = (hotelId: string): Promise<{ isActive: boolean; status: string; annualPrice?: number }> =>
  fetchAPI(`/saas/status-public?hotelId=${encodeURIComponent(hotelId)}`, undefined, true);

/** Starts a Razorpay subscription; returns the hosted checkout link. Not retried, so one tap = one checkout. */
export const subscribeSaasPublic = (hotelId: string): Promise<{ subscriptionId: string; checkoutUrl: string; status: string }> =>
  fetchAPI('/saas/subscribe-public', { method: 'POST', body: JSON.stringify({ hotelId }) }, true, 0);

export const getSubscriptionInfo = (): Promise<{
  subscriptionStatus: string;
  subscriptionType: string;
  trialEndDate: string | null;
  subscriptionEndDate: string | null;
  daysRemaining: number;
  isExpired: boolean;
  hotelName: string;
}> => fetchAPI('/hotels/subscription');

// ==================== VERIFICATION ====================

export const verifyIFSC = (ifsc: string): Promise<{ valid: boolean; bank?: string; branch?: string; city?: string; state?: string }> => {
  return fetchAPI(`/verify/ifsc/${ifsc}`, undefined, true);
};

export const verifyPincode = (pincode: string): Promise<{ valid: boolean; city?: string; state?: string }> => {
  return fetchAPI(`/verify/pincode/${pincode}`, undefined, true);
};

export const verifyPAN = (pan: string): Promise<{ valid: boolean; holderType?: string; message?: string }> => {
  return fetchAPI('/verify/pan', { method: 'POST', body: JSON.stringify({ pan }) }, true);
};

export const verifyGST = (gst: string): Promise<{ valid: boolean; state?: string; panInGst?: string; message?: string }> => {
  return fetchAPI('/verify/gst', { method: 'POST', body: JSON.stringify({ gst }) }, true);
};

export const verifyFSSAI = (fssai: string): Promise<{ valid: boolean; state?: string; licenseType?: string; message?: string }> => {
  return fetchAPI('/verify/fssai', { method: 'POST', body: JSON.stringify({ fssai }) }, true);
};

// ==================== SUPER ADMIN ====================

const superAdminFetch = async <T>(endpoint: string, options?: RequestInit): Promise<T> => {
  const [baseUrl, token] = await Promise.all([getBaseUrl(), getSuperAdminToken()]);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  } else {
    // Legacy fallback: raw credential headers for backward compat
    headers['x-super-admin-id']   = superAdminCredentials.id;
    headers['x-super-admin-pass'] = superAdminCredentials.pass;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(`${baseUrl}${endpoint}`, { headers, ...options, signal: controller.signal });
    if (response.status === 401) {
      await clearSuperAdminToken();
      _saTokenExpiredCb?.();
      throw new Error('Session expired. Please login again.');
    }
    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Request failed');
    }
    return response.json();
  } catch (error: any) {
    if (error.name === 'AbortError') throw new Error('Request timed out. Please try again.');
    if (error.message === 'Network request failed') throw new Error('Server unreachable.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
};

export const superAdminLogin = async (userId: string, password: string): Promise<{ success: boolean }> => {
  const result = await fetchAPI<{ success: boolean; token?: string }>(
    '/superadmin/login', { method: 'POST', body: JSON.stringify({ userId, password }) }, true,
  );
  if (result.token) await saveSuperAdminToken(result.token);
  return result;
};

// ── Super Admin Dashboard DTOs ────────────────────────────────────────────────

export interface SADashboard {
  hotelStats: {
    total: number; pending: number; trial: number;
    active: number; expired: number; suspended: number; rejected: number;
  };
  devices: { total: number; online: number };
  todayRevenue: number;
  monthlyRevenue: number;
  churnRisk: number;
  openTickets: number;
  latestRegistrations: {
    _id: string; hotelName: string; ownerName: string;
    phone: string; city: string; state: string;
    status: string; subscriptionType: string; createdAt: string;
  }[];
  pendingRenewals: {
    _id: string; hotelName: string; ownerName: string; phone: string;
    status: string; subscriptionType: string;
    trialEndDate?: string; subscriptionEndDate?: string;
  }[];
  recentTickets: {
    _id: string; hotelName: string; hotelPhone: string;
    subject: string; category: string; priority: string;
    status: string; createdAt: string;
  }[];
  systemHealth: {
    mongo: string; redis: string; api: string;
    memory: { usedMB: number; totalMB: number; rssMB: number; percentage: number };
    uptimeSeconds: number; loadAvg: number;
  };
  appVersions: {
    latestVersion: string; forceUpdateEnabled: boolean;
    totalDevices: number; outdatedDeviceCount: number;
    distribution: { version: string; count: number; percentage: number; isLatest: boolean }[];
  };
  generatedAt: string;
}

export interface SASubscriptionRevenue {
  mrr: number;
  arr: number;
  expectedRenewalRevenue: number;
  renewingCount: number;
  breakdown: { plan: string; count: number; monthlyPrice: number; contribution: number }[];
  recentSubscriptions: { _id: string; plan: string; amount: number; status: string; createdAt: string }[];
}

export interface SAHotelGrowth {
  period: string;
  totalInPeriod: number;
  data: { _id: Record<string, number>; total: number; approved: number; trial: number; active: number }[];
}

export interface SAFailedPayments {
  pending: number; failed: number; overdue: number; total: number;
  recent: { _id: string; plan: string; amount: number; status: string; updatedAt: string }[];
}

export interface SADeviceLicensing {
  total: number; active: number; blocked: number;
  byPlan: { plan: string; allowedPerHotel: number; hotelCount: number; totalAllowed: number; activeDevices: number }[];
}

export interface SATopHotel {
  hotelId: string; hotelName: string; city: string; plan: string;
  value?: number; lastSeen?: string; deviceCount?: number;
}

export interface SATopHotels {
  by: string; period: string; hotels: SATopHotel[];
}

// ── Super Admin Dashboard API calls ──────────────────────────────────────────

export const getSADashboard = (): Promise<SADashboard> =>
  superAdminFetch('/superadmin/dashboard');

export const getSASubscriptionRevenue = (): Promise<SASubscriptionRevenue> =>
  superAdminFetch('/superadmin/dashboard/subscription-revenue');

export const getSAHotelGrowth = (period: '7d' | '30d' | '12m' = '30d'): Promise<SAHotelGrowth> =>
  superAdminFetch(`/superadmin/dashboard/hotel-growth?period=${period}`);

export const getSAFailedPayments = (): Promise<SAFailedPayments> =>
  superAdminFetch('/superadmin/dashboard/failed-payments');

export const getSADeviceLicensing = (): Promise<SADeviceLicensing> =>
  superAdminFetch('/superadmin/dashboard/device-licensing');

export const getSATopHotels = (
  by: 'revenue' | 'orders' | 'activity' = 'revenue',
  period: 'today' | 'week' | 'month' = 'today',
  limit = 10,
): Promise<SATopHotels> =>
  superAdminFetch(`/superadmin/dashboard/top-hotels?by=${by}&period=${period}&limit=${limit}`);

export const getSuperAdminStats = (): Promise<SuperAdminStats> => {
  return superAdminFetch('/superadmin/stats');
};

export const getAllHotels = (
  status?: string,
  search?: string,
  page: number = 1,
  limit: number = 50,
): Promise<{ hotels: Hotel[]; total: number; page: number; pages: number }> => {
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (search) params.set('search', search);
  params.set('page', String(page));
  params.set('limit', String(limit));
  return superAdminFetch(`/superadmin/hotels?${params.toString()}`);
};

export const getHotelDetail = (id: string): Promise<Hotel> => {
  return superAdminFetch(`/superadmin/hotels/${id}`);
};

export const approveHotelWithCredentials = (
  id: string,
  adminId: string,
  password: string
): Promise<{ message: string }> => {
  return superAdminFetch(`/superadmin/hotels/${id}/credentials`, {
    method: 'PUT',
    body: JSON.stringify({ adminId, password }),
  });
};

export const approveHotel = (
  id: string,
  trialDays: number = 14,
  features?: Partial<FeatureFlags>
): Promise<{
  message: string;
  hotel: Hotel;
  credentials: { adminId: string; password: string; kitchenPin: string };
  emailPayload: Record<string, string>;
  whatsappPayload: Record<string, string>;
}> => {
  return superAdminFetch(`/superadmin/hotels/${id}/approve`, {
    method: 'PUT',
    body: JSON.stringify({ trialDays, features }),
  });
};

export const rejectHotel = (id: string, reason: string): Promise<{ message: string }> => {
  return superAdminFetch(`/superadmin/hotels/${id}/reject`, { method: 'PUT', body: JSON.stringify({ reason }) });
};

/** Support unlock: clears the chosen write-once legal/bank fields so the hotel can re-enter them. */
export const unlockHotelLegal = (id: string, fields: string[]): Promise<{ message: string; fields: string[] }> =>
  superAdminFetch(`/superadmin/hotels/${id}/legal-unlock`, { method: 'PATCH', body: JSON.stringify({ fields }) });

export const suspendHotel = (id: string): Promise<{ message: string }> => {
  return superAdminFetch(`/superadmin/hotels/${id}/suspend`, { method: 'PUT' });
};

export const activateHotel = (id: string): Promise<{ message: string }> => {
  return superAdminFetch(`/superadmin/hotels/${id}/activate`, { method: 'PUT' });
};

export const setHotelPremium = (
  id: string,
  isPremium: boolean,
  premiumPlan?: string,
  premiumExpiry?: string | null,
  trialDays?: number,
): Promise<{ message: string }> => {
  return superAdminFetch(`/superadmin/hotels/${id}/premium`, {
    method: 'PUT',
    body: JSON.stringify({ isPremium, premiumPlan, premiumExpiry, trialDays }),
  });
};

// ==================== SUPPORT TICKETS ====================

export interface Ticket {
  _id: string;
  hotelName: string;
  hotelPhone: string;
  subject: string;
  description: string;
  category: 'technical' | 'billing' | 'account' | 'other';
  priority: 'low' | 'medium' | 'high';
  status: 'open' | 'in-progress' | 'resolved' | 'closed';
  replies: { message: string; by: 'hotel' | 'superadmin'; createdAt: string }[];
  createdAt: string;
}

// Tickets need the hotel login: the server shows each hotel only its own tickets.
export const raiseTicket = (data: Partial<Ticket>): Promise<Ticket> => {
  return fetchAPI('/tickets', { method: 'POST', body: JSON.stringify(data) });
};

export const getMyTickets = (phone: string): Promise<Ticket[]> => {
  return fetchAPI(`/tickets/hotel/${phone}`);
};

export const replyToTicket = (id: string, message: string): Promise<Ticket> => {
  return fetchAPI(`/tickets/${id}/reply`, { method: 'POST', body: JSON.stringify({ message }) });
};

export const getAllTickets = (status?: string): Promise<Ticket[]> => {
  const q = status && status !== 'all' ? `?status=${status}` : '';
  return superAdminFetch(`/tickets${q}`);
};

export const adminReplyTicket = (id: string, message: string): Promise<Ticket> => {
  return superAdminFetch(`/tickets/${id}/admin-reply`, { method: 'POST', body: JSON.stringify({ message }) });
};

export const updateTicketStatus = (id: string, status: string): Promise<Ticket> => {
  return superAdminFetch(`/tickets/${id}/status`, { method: 'PUT', body: JSON.stringify({ status }) });
};

// ==================== MULTI-BRANCH DASHBOARD ====================

export const getBranchRevenue = (date?: string): Promise<{
  date: string;
  totalRevenue: number;
  totalOrders: number;
  branches: { hotelId: string; hotelName: string; city: string; revenue: number; orders: number; avgOrder: number }[];
}> => {
  const q = date ? `?date=${date}` : '';
  return superAdminFetch(`/superadmin/branch-revenue${q}`);
};

// ==================== TABLES ====================

export const getTables = (timeoutMs?: number): Promise<Table[]> =>
  fetchAPI<Table[]>('/tables', undefined, false, 2, false, timeoutMs ?? 12_000);

export const createTable = (data: Partial<Table>): Promise<Table> =>
  fetchAPI<Table>('/tables', { method: 'POST', body: JSON.stringify(data) });

export const updateTable = (id: string, data: Partial<Table>): Promise<Table> =>
  fetchAPI<Table>(`/tables/${id}`, { method: 'PUT', body: JSON.stringify(data) });

export const updateTableStatus = (id: string, status: Table['status'], currentOrderId?: string): Promise<Table> =>
  fetchAPI<Table>(`/tables/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status, currentOrderId }) });

export const deleteTable = (id: string): Promise<void> =>
  fetchAPI(`/tables/${id}`, { method: 'DELETE' });

// ==================== RESERVATIONS ====================

export const getReservations = (date?: string): Promise<Reservation[]> => {
  const q = date ? `?date=${date}` : '';
  return fetchAPI<{ reservations: Reservation[] }>(`/reservations${q}`).then(r => r.reservations ?? []);
};

export const createReservation = (data: Partial<Reservation>): Promise<Reservation> =>
  fetchAPI<Reservation>('/reservations', { method: 'POST', body: JSON.stringify(data) });

export const updateReservation = (id: string, data: Partial<Reservation>): Promise<Reservation> =>
  fetchAPI<Reservation>(`/reservations/${id}`, { method: 'PUT', body: JSON.stringify(data) });

export const updateReservationStatus = (id: string, status: Reservation['status']): Promise<Reservation> =>
  fetchAPI<Reservation>(`/reservations/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });

export const deleteReservation = (id: string): Promise<void> =>
  fetchAPI(`/reservations/${id}`, { method: 'DELETE' });

// ==================== LOYALTY ====================

export const getLoyaltyConfig = (): Promise<{ config: LoyaltyConfig }> =>
  fetchAPI('/loyalty/config');

export const updateLoyaltyConfig = (data: Partial<LoyaltyConfig>): Promise<{ config: LoyaltyConfig }> =>
  fetchAPI('/loyalty/config', { method: 'PUT', body: JSON.stringify(data) });

export const getLoyaltyCustomers = (params?: { phone?: string; name?: string; page?: number }): Promise<{ customers: LoyaltyCustomer[]; total: number }> => {
  const q = params ? '?' + new URLSearchParams(Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)]))).toString() : '';
  return fetchAPI(`/loyalty/customers${q}`);
};

export const getLoyaltyCustomerTransactions = (id: string, page = 1): Promise<{ customer: Pick<LoyaltyCustomer, 'customerId' | 'name' | 'phone' | 'loyaltyBalance'>; transactions: LoyaltyTransaction[]; total: number }> =>
  fetchAPI(`/loyalty/customers/${id}/transactions?page=${page}&limit=20`);

export const createLoyaltyCustomer = (data: {
  name: string; phone: string; email?: string; birthday?: string;
  anniversary?: string; gstCustomer?: boolean; companyName?: string; gstin?: string;
  tags?: string[]; notes?: string; marketingOptIn?: boolean;
}): Promise<{ customer: LoyaltyCustomer }> =>
  fetchAPI('/loyalty/customers', { method: 'POST', body: JSON.stringify(data) });

export const updateLoyaltyCustomer = (id: string, data: Partial<LoyaltyCustomer>): Promise<{ customer: LoyaltyCustomer }> =>
  fetchAPI(`/loyalty/customers/${id}`, { method: 'PATCH', body: JSON.stringify(data) });

export const adjustLoyaltyPoints = (id: string, points: number, remarks: string): Promise<{ newBalance: number; customerId: string; customer: LoyaltyCustomer }> =>
  fetchAPI(`/loyalty/customers/${id}/adjust`, { method: 'POST', body: JSON.stringify({ points, remarks }) });

// ==================== COUPONS ====================

export const getCoupons = (params?: { page?: number; active?: boolean }): Promise<{ coupons: Coupon[]; total: number }> => {
  const q = params ? '?' + new URLSearchParams(Object.fromEntries(Object.entries(params).map(([k,v]) => [k, String(v)]))) : '';
  return fetchAPI(`/coupons${q}`);
};

export const createCoupon = (data: Partial<Coupon>): Promise<{ coupon: Coupon }> =>
  fetchAPI('/coupons', { method: 'POST', body: JSON.stringify(data) });

export const validateCoupon = (code: string, orderTotal: number, customerId?: string): Promise<CouponValidation> =>
  fetchAPI('/coupons/validate', { method: 'POST', body: JSON.stringify({ code, orderTotal, customerId }) });

export const deactivateCoupon = (id: string): Promise<{ coupon: Coupon }> =>
  fetchAPI(`/coupons/${id}`, { method: 'PATCH', body: JSON.stringify({ isActive: false }) });

export const activateCoupon = (id: string): Promise<{ coupon: Coupon }> =>
  fetchAPI(`/coupons/${id}`, { method: 'PATCH', body: JSON.stringify({ isActive: true }) });

// ==================== GIFT VOUCHERS ====================

export const getGiftVouchers = (params?: { page?: number; active?: boolean }): Promise<{ vouchers: GiftVoucher[]; total: number }> => {
  const q = params ? '?' + new URLSearchParams(Object.fromEntries(Object.entries(params).map(([k,v]) => [k, String(v)]))) : '';
  return fetchAPI(`/gift-vouchers${q}`);
};

export const issueGiftVoucher = (data: { amount: number; issuedToName?: string; issuedToPhone?: string; issuedToCustomerId?: string; expiresAt?: string }): Promise<{ voucher: GiftVoucher }> =>
  fetchAPI('/gift-vouchers', { method: 'POST', body: JSON.stringify(data) });

export const checkGiftVoucher = (code: string): Promise<{ valid: boolean; voucher?: GiftVoucher; message?: string }> =>
  fetchAPI(`/gift-vouchers/${encodeURIComponent(code)}/check`);

export const redeemGiftVoucher = (code: string, amount: number, orderId?: string): Promise<{ success: boolean; redeemedAmount: number; newBalance: number }> =>
  fetchAPI('/gift-vouchers/redeem', { method: 'POST', body: JSON.stringify({ code, amount, orderId }) });

export const topupGiftVoucher = (code: string, amount: number): Promise<{ success: boolean; newBalance: number }> =>
  fetchAPI('/gift-vouchers/topup', { method: 'POST', body: JSON.stringify({ code, amount }) });

export const applyCoupon = (couponId: string): Promise<{ success: boolean; usageCount: number }> =>
  fetchAPI(`/coupons/${couponId}/apply`, { method: 'POST', body: JSON.stringify({}) });

// ==================== WALLET ====================

export const getWalletBalance = (customerId: string): Promise<{ walletBalance: number; customerId: string; name: string }> =>
  fetchAPI(`/wallet/customers/${customerId}/balance`);

export const topupWallet = (customerId: string, amount: number, paymentRef?: string, remarks?: string): Promise<{ success: boolean; walletBalance: number }> =>
  fetchAPI(`/wallet/customers/${customerId}/topup`, { method: 'POST', body: JSON.stringify({ amount, paymentRef, remarks }) });

export const deductWallet = (customerId: string, amount: number, orderId?: string): Promise<{ success: boolean; walletBalance: number; deducted: number }> =>
  fetchAPI(`/wallet/customers/${customerId}/deduct`, { method: 'POST', body: JSON.stringify({ amount, orderId }) });

export const getWalletHistory = (customerId: string, page = 1): Promise<{ walletBalance: number; transactions: WalletTransaction[]; total: number }> =>
  fetchAPI(`/wallet/customers/${customerId}/history?page=${page}&limit=20`);

// ==================== EXPENSES ====================

export const getExpenses = (params?: { date?: string; from?: string; to?: string }): Promise<Expense[]> => {
  const q = '?' + new URLSearchParams({ ...(params as any), limit: '200' }).toString();
  // Backend returns { expenses, total, limit, skip }; older builds returned an array.
  return fetchAPI<{ expenses?: Expense[] } | Expense[]>(`/expenses${q}`).then((r) =>
    Array.isArray(r) ? r : (r?.expenses ?? []));
};

export const getPnLReport = (params?: { date?: string; from?: string; to?: string }): Promise<PnLReport> => {
  const q = params ? '?' + new URLSearchParams(params as Record<string, string>).toString() : '';
  return fetchAPI<PnLReport>(`/expenses/pnl${q}`);
};

export const createExpense = (data: Partial<Expense>): Promise<Expense> =>
  fetchAPI<Expense>('/expenses', { method: 'POST', body: JSON.stringify(data) });

export const updateExpense = (id: string, data: Partial<Expense>): Promise<Expense> =>
  fetchAPI<Expense>(`/expenses/${id}`, { method: 'PUT', body: JSON.stringify(data) });

export const deleteExpense = (id: string): Promise<void> =>
  fetchAPI(`/expenses/${id}`, { method: 'DELETE' });

// ==================== WASTE LOGS ====================

export const getWasteLogs = (date?: string): Promise<WasteLog[]> => {
  const q = '?' + new URLSearchParams({ ...(date ? { date } : {}), limit: '200' }).toString();
  // Backend returns { logs, total, limit, skip }; older builds returned an array.
  return fetchAPI<{ logs?: WasteLog[] } | WasteLog[]>(`/waste${q}`).then((r) =>
    Array.isArray(r) ? r : (r?.logs ?? []));
};

export const getWasteAnalytics = (date?: string): Promise<{
  date: string; totalLoss: number; totalEntries: number;
  topItems: { productName: string; totalQty: number; totalLoss: number }[];
  byReason: { _id: string; count: number; totalLoss: number }[];
}> => {
  const q = date ? `?date=${date}` : '';
  return fetchAPI(`/waste/analytics${q}`);
};

export const createWasteLog = (data: Partial<WasteLog>): Promise<WasteLog> =>
  fetchAPI<WasteLog>('/waste', { method: 'POST', body: JSON.stringify(data) });

export const deleteWasteLog = (id: string): Promise<void> =>
  fetchAPI(`/waste/${id}`, { method: 'DELETE' });

// ==================== INGREDIENTS (Raw Material Inventory) ====================

export const getIngredients = (): Promise<Ingredient[]> =>
  // Backend returns { ingredients, total, limit, skip } since 2a9c3ff; older builds returned an array.
  fetchAPI<{ ingredients?: Ingredient[] } | Ingredient[]>('/ingredients?limit=200').then((r) =>
    Array.isArray(r) ? r : (r?.ingredients ?? []));

export const getLowStockIngredients = (): Promise<{ ingredients: Ingredient[] }> =>
  fetchAPI('/ingredients/alerts/low-stock');

export const createIngredient = (data: Partial<Ingredient>): Promise<Ingredient> =>
  fetchAPI<Ingredient>('/ingredients', { method: 'POST', body: JSON.stringify(data) });

export const updateIngredient = (id: string, data: Partial<Ingredient>): Promise<Ingredient> =>
  fetchAPI<Ingredient>(`/ingredients/${id}`, { method: 'PUT', body: JSON.stringify(data) });

export const restockIngredient = (id: string, quantity: number): Promise<Ingredient> =>
  fetchAPI<Ingredient>(`/ingredients/${id}/restock`, { method: 'PATCH', body: JSON.stringify({ quantity }) });

export const deleteIngredient = (id: string): Promise<void> =>
  fetchAPI(`/ingredients/${id}`, { method: 'DELETE' });

// ==================== REMOTE CONFIG ====================

export const getRemoteConfig = (): Promise<RemoteConfig> =>
  fetchAPI<RemoteConfig>('/remote-config', undefined, true);

// ==================== DEVICES ====================

export const registerDevice = (data: {
  deviceId: string;
  deviceName: string;
  platform: 'android' | 'ios' | 'web';
  appVersion: string;
  osVersion: string;
  pushToken?: string;
  refreshToken?: string;
  rememberDevice?: boolean;
  adminId?: string;
}): Promise<{ message: string; device: Device }> =>
  fetchAPI('/devices/register', { method: 'POST', body: JSON.stringify(data) });

export const deviceHeartbeat = (deviceId: string, appVersion?: string): Promise<{ ok: boolean }> =>
  fetchAPI('/devices/heartbeat', { method: 'POST', body: JSON.stringify({ deviceId, appVersion }) });

export const getMyDevices = (): Promise<Device[]> =>
  fetchAPI<Device[]>('/devices');

export const logoutDevice = (deviceId: string): Promise<{ ok: boolean }> =>
  fetchAPI(`/devices/${deviceId}/logout`, { method: 'PATCH' });

export const logoutAllDevices = (): Promise<{ ok: boolean }> =>
  fetchAPI('/devices/logout-all', { method: 'DELETE' });

export const deleteDevice = (deviceId: string): Promise<{ ok: boolean }> =>
  fetchAPI(`/devices/${deviceId}`, { method: 'DELETE' });

// ==================== NOTIFICATIONS ====================

export const getNotifications = (): Promise<{ notifications: AppNotification[]; unreadCount: number }> =>
  fetchAPI('/notifications');

export const markNotificationRead = (id: string): Promise<{ ok: boolean }> =>
  fetchAPI(`/notifications/${id}/read`, { method: 'PUT' });

export const markAllNotificationsRead = (): Promise<{ ok: boolean }> =>
  fetchAPI('/notifications/read-all', { method: 'PUT' });

// ==================== CHAT ====================

export const getChatTables = (): Promise<any[]> =>
  fetchAPI('/chat');

export const getChatMessages = (tableNumber: string): Promise<any[]> =>
  // Backend returns { messages, total, limit, skip }; older builds returned an array.
  fetchAPI<any>(`/chat/${tableNumber}`).then((r) =>
    Array.isArray(r) ? r : (r?.messages ?? []));

export const markChatRead = (tableNumber: string): Promise<void> =>
  fetchAPI(`/chat/${tableNumber}/read`, { method: 'PATCH' });

// ==================== SUPER ADMIN — SAAS FEATURES ====================

export const expireHotel = (id: string): Promise<{ message: string }> =>
  superAdminFetch(`/superadmin/hotels/${id}/expire`, { method: 'PUT' });

export const startHotelTrial = (id: string, days?: number): Promise<{ message: string; hotel: Hotel }> =>
  superAdminFetch(`/superadmin/hotels/${id}/trial`, { method: 'PUT', body: JSON.stringify({ days }) });

export const extendHotelTrial = (id: string, days: number): Promise<{ message: string; hotel: Hotel }> =>
  superAdminFetch(`/superadmin/hotels/${id}/trial`, { method: 'PUT', body: JSON.stringify({ days, extend: true }) });

export const extendTrialDays = (id: string, days: number): Promise<{ message: string; hotel: Hotel }> =>
  superAdminFetch(`/superadmin/hotels/${id}/extend-trial`, { method: 'PUT', body: JSON.stringify({ days }) });

export const convertToPaidPlan = (
  id: string,
  plan: 'starter' | 'professional' | 'enterprise',
  durationDays: number,
): Promise<{ message: string; hotel: Hotel }> =>
  superAdminFetch(`/superadmin/hotels/${id}/plan`, { method: 'PUT', body: JSON.stringify({ plan, durationDays }) });

export const updateHotelFeatures = (id: string, features: Partial<FeatureFlags>): Promise<{ message: string; features: FeatureFlags }> =>
  superAdminFetch(`/superadmin/hotels/${id}/features`, { method: 'PUT', body: JSON.stringify(features) });

export const getUsageAnalytics = (): Promise<{
  hotels: {
    hotelId: string;
    hotelName: string;
    ordersToday: number;
    revenueToday: number;
    deviceCount: number;
    appVersions: string[];
    lastActivity: string | null;
  }[];
}> => superAdminFetch('/superadmin/analytics');

export const getAllDevices = (hotelId?: string): Promise<Device[]> => {
  const q = hotelId ? `?hotelId=${hotelId}` : '';
  return superAdminFetch(`/superadmin/devices${q}`);
};

export const getBroadcastNotifications = (): Promise<AppNotification[]> =>
  superAdminFetch('/superadmin/notifications');

export const createBroadcastNotification = (data: {
  title: string;
  message: string;
  type?: AppNotification['type'];
  targetHotels?: string[];
  expiresAt?: string | null;
}): Promise<{ message: string; notification: AppNotification }> =>
  superAdminFetch('/superadmin/notifications', { method: 'POST', body: JSON.stringify(data) });

export const deleteBroadcastNotification = (id: string): Promise<{ message: string }> =>
  superAdminFetch(`/superadmin/notifications/${id}`, { method: 'DELETE' });

export const getRemoteConfigAdmin = (): Promise<RemoteConfig> =>
  superAdminFetch('/superadmin/remote-config');

export const updateRemoteConfig = (data: Partial<RemoteConfig>): Promise<{ message: string; config: RemoteConfig }> =>
  superAdminFetch('/superadmin/remote-config', { method: 'PUT', body: JSON.stringify(data) });

export const getSystemHealth = (): Promise<{
  mongo: { state: number; stateLabel: string };
  totalDevices: number;
  onlineDevices: number;
  timestamp: string;
}> => superAdminFetch('/superadmin/health');

// ── Staff fetch: raw fetch with 12 s timeout (mirrors apiRequest timeout) ─────
const staffFetch = async (url: string, opts: RequestInit = {}): Promise<Response> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    noteServerTime(res);
    return res;
  } catch (e: any) {
    if (e?.name === 'AbortError') throw new Error('Request timed out. Check your connection.');
    throw e;
  } finally {
    clearTimeout(timer);
  }
};

// ==================== KITCHEN DISPLAY ====================

const KITCHEN_TOKEN_KEY = '@hotel_pos_kitchen_token';
const SEC_KITCHEN_KEY   = 'hotel_pos_kitchen_token';
let _cachedKitchenToken: string | null = null;

export const saveKitchenToken = async (token: string): Promise<void> => {
  _cachedKitchenToken = token;
  try { await SecureStore.setItemAsync(SEC_KITCHEN_KEY, token); } catch { await AsyncStorage.setItem(KITCHEN_TOKEN_KEY, token); }
};

export const getKitchenToken = async (): Promise<string | null> => {
  if (_cachedKitchenToken) return _cachedKitchenToken;
  _cachedKitchenToken = await secureGet(SEC_KITCHEN_KEY, KITCHEN_TOKEN_KEY);
  return _cachedKitchenToken;
};

export const clearKitchenToken = async (): Promise<void> => {
  _cachedKitchenToken = null;
  try { await SecureStore.deleteItemAsync(SEC_KITCHEN_KEY); } catch { /* ignore */ }
  await AsyncStorage.removeItem(KITCHEN_TOKEN_KEY);
};

export const kitchenLogin = async (hotelId: string, pin: string): Promise<string> => {
  const base = await getBaseUrl();
  const res = await staffFetch(`${base}/auth/kitchen`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hotelId, pin }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Login failed');
  // Persist hotelId so display screens can join the correct socket room
  // even on dedicated devices where admin never logged in
  await AsyncStorage.setItem(HOTEL_ID_STORAGE_KEY, hotelId);
  return data.token;
};

export interface KitchenOrderItem {
  productName: string;
  quantity: number;
  variantName?: string;
  notes?: string;
  selectedModifiers?: { modifierOptionName: string }[];
}
export interface KitchenOrder {
  _id: string;
  orderNumber: string;
  tableNumber: string;
  customerName: string;
  notes: string;
  status: 'pending' | 'preparing' | 'ready';
  isParcel: boolean;
  orderSource?: string;
  acceptedAt?: string | null;
  deliveryAddress?: string;
  createdAt: string;
  items: KitchenOrderItem[];
}

// The kitchen calls below use the admin login when an admin is signed in (Home → Kitchen),
// otherwise the kitchen PIN session.
export const getKitchenOrders = async (): Promise<KitchenOrder[]> => {
  if (await getToken()) {
    // The admin also gets older orders that were never finished, as this is where they are moved
    // on. They go after the last 24 hours' orders, so today's work stays on top.
    const all = await fetchAPI<KitchenOrder[]>('/orders/kitchen');
    return [...all.filter(o => inLast24Hours(o.createdAt)), ...all.filter(o => !inLast24Hours(o.createdAt))];
  }
  const [base, token] = await Promise.all([getBaseUrl(), getKitchenToken()]);
  const res = await staffFetch(`${base}/orders/kitchen`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as any).message || 'Failed to fetch kitchen orders');
  }
  const orders: KitchenOrder[] = await res.json();
  return orders.filter(o => inLast24Hours(o.createdAt));
};

export const updateKitchenOrderStatus = async (orderId: string, status: string): Promise<void> => {
  if (await getToken()) {
    await fetchAPI(`/orders/${orderId}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }, false, 0);
    return;
  }
  const [base, token] = await Promise.all([getBaseUrl(), getKitchenToken()]);
  const res = await staffFetch(`${base}/orders/${orderId}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ status }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as any).message || 'Failed to update order');
  }
};

/** Menu items for the kitchen's out-of-stock list. */
export const getKitchenProducts = async (): Promise<Product[]> => {
  if (await getToken()) return getProducts();
  const [base, token] = await Promise.all([getBaseUrl(), getKitchenToken()]);
  const res = await staffFetch(`${base}/products`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as any).message || 'Failed to load menu items');
  }
  return res.json();
};

/**
 * Mark a dish in / out of stock from the kitchen. The server only changes
 * isAvailable; a stock-tracked dish with 0 left can't be switched back on
 * (code NO_STOCK) — the admin updates its count in Products → the dish → Stock first.
 */
export const setKitchenProductAvailability = async (productId: string, isAvailable: boolean): Promise<void> => {
  if (await getToken()) {
    try {
      await fetchAPI(`/products/${productId}/availability`, { method: 'PATCH', body: JSON.stringify({ isAvailable }) }, false, 0);
    } catch (e: any) {
      if (e?.code === 'NO_STOCK') throw new Error('0 left. Update its count in Menu → this dish → Stock first.');
      throw e;
    }
    return;
  }
  const [base, token] = await Promise.all([getBaseUrl(), getKitchenToken()]);
  const res = await staffFetch(`${base}/products/${productId}/availability`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ isAvailable }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({})) as { message?: string; code?: string };
    throw new Error(
      data.code === 'NO_STOCK'
        ? '0 left. The admin must update its count in Menu → this dish → Stock first.'
        : data.message || 'Could not update this dish',
    );
  }
};

// ==================== WAITER DISPLAY ====================

const WAITER_TOKEN_KEY = '@hotel_pos_waiter_token';
const SEC_WAITER_KEY   = 'hotel_pos_waiter_token';
let _cachedWaiterToken: string | null = null;

export const saveWaiterToken = async (token: string): Promise<void> => {
  _cachedWaiterToken = token;
  try { await SecureStore.setItemAsync(SEC_WAITER_KEY, token); } catch { await AsyncStorage.setItem(WAITER_TOKEN_KEY, token); }
};

export const getWaiterToken = async (): Promise<string | null> => {
  if (_cachedWaiterToken) return _cachedWaiterToken;
  _cachedWaiterToken = await secureGet(SEC_WAITER_KEY, WAITER_TOKEN_KEY);
  return _cachedWaiterToken;
};

export const clearWaiterToken = async (): Promise<void> => {
  _cachedWaiterToken = null;
  try { await SecureStore.deleteItemAsync(SEC_WAITER_KEY); } catch { /* ignore */ }
  await AsyncStorage.removeItem(WAITER_TOKEN_KEY);
};

export const waiterLogin = async (hotelId: string, employeeCode: string, pin: string): Promise<{ token: string; waiter: { _id: string; name: string; employeeCode: string; mobile: string } }> => {
  const base = await getBaseUrl();
  const res = await staffFetch(`${base}/auth/waiter`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hotelId, employeeCode, pin }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error((data as any).message || 'Login failed');
  // Persist hotelId so display screens can join the correct socket room
  await AsyncStorage.setItem(HOTEL_ID_STORAGE_KEY, hotelId);
  return data;
};

export interface WaiterProfile {
  _id: string;
  name: string;
  employeeCode: string;
  mobile: string;
  isActive: boolean;
  createdAt: string;
}

export const getWaiters = async (): Promise<WaiterProfile[]> => {
  const [base, token] = await Promise.all([getBaseUrl(), getToken()]);
  const res = await staffFetch(`${base}/waiters`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error('Failed to fetch waiters');
  return res.json();
};

export const addWaiter = async (payload: { name: string; employeeCode: string; pin: string; mobile?: string }): Promise<WaiterProfile> => {
  const [base, token] = await Promise.all([getBaseUrl(), getToken()]);
  const res = await staffFetch(`${base}/waiters`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error((data as any).message || 'Failed to add waiter');
  return data;
};

export const updateWaiter = async (id: string, payload: { name?: string; mobile?: string; employeeCode?: string }): Promise<WaiterProfile> => {
  const [base, token] = await Promise.all([getBaseUrl(), getToken()]);
  const res = await staffFetch(`${base}/waiters/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error((data as any).message || 'Failed to update waiter');
  return data;
};

export const resetWaiterPin = async (id: string, pin: string): Promise<void> => {
  const [base, token] = await Promise.all([getBaseUrl(), getToken()]);
  const res = await staffFetch(`${base}/waiters/${id}/pin`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ pin }),
  });
  if (!res.ok) throw new Error('Failed to reset PIN');
};

export const toggleWaiter = async (id: string): Promise<{ isActive: boolean }> => {
  const [base, token] = await Promise.all([getBaseUrl(), getToken()]);
  const res = await staffFetch(`${base}/waiters/${id}/toggle`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error('Failed to toggle waiter');
  return res.json();
};

export const deleteWaiter = async (id: string): Promise<void> => {
  const [base, token] = await Promise.all([getBaseUrl(), getToken()]);
  const res = await staffFetch(`${base}/waiters/${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error('Failed to delete waiter');
};

export interface WaiterOrderItem { productName: string; quantity: number }
export interface WaiterOrder {
  _id: string;
  orderNumber: string;
  tableNumber: string;
  customerName: string;
  notes: string;
  status: 'ready';
  isParcel: boolean;
  createdAt: string;
  items: WaiterOrderItem[];
}

export const getWaiterTables = async (): Promise<Table[]> => {
  const [base, token] = await Promise.all([getBaseUrl(), getWaiterToken()]);
  const res = await staffFetch(`${base}/tables`, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 403) {
    const body: any = await res.json().catch(() => ({}));
    if (body?.code === 'FEATURE_DISABLED') throw new Error('TABLES_OFF');
  }
  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data) ? data : [];
};

/** A table stays Busy until staff free it by hand; unpaid* say what is still owed on it. */
export interface WaiterTableSummary { tableNumber: string; orderCount: number; hasReady: boolean; unpaidCount?: number; unpaidTotal?: number }

/**
 * Free a busy table by hand (paying no longer frees it).
 * - 'freed': done.
 * - 'unpaid': a bill is still unpaid; `message` asks "Free it anyway?" — call again with force.
 * Anything else (open session, no access, offline) throws with the server's message.
 */
export const freeWaiterTable = async (tableId: string, force = false): Promise<FreeTableOutcome> => {
  const [base, token] = await Promise.all([getBaseUrl(), getWaiterToken()]);
  const res = await staffFetch(`${base}/tables/${tableId}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(freeTableBody(force)),
  });
  const data: any = await res.json().catch(() => ({}));
  return readFreeTableReply(res.status, data);
};

export const getWaiterTableSummary = async (): Promise<WaiterTableSummary[]> => {
  const [base, token] = await Promise.all([getBaseUrl(), getWaiterToken()]);
  const res = await staffFetch(`${base}/orders/waiter/table-summary`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) return [];
  return res.json();
};

export interface WaiterOrderPayload {
  tableNumber: string;
  customerName: string;
  customerPhone: string;
  notes?: string;
  items: Array<{
    product: string;
    productName: string;
    quantity: number;
    price: number;
    taxPercent: number;
    selectedModifiers?: any[];
    variantId?: string;
  }>;
}

export const createWaiterOrder = async (payload: WaiterOrderPayload): Promise<{ _id: string; orderNumber: string }> => {
  const [base, token] = await Promise.all([getBaseUrl(), getWaiterToken()]);
  const res = await staffFetch(`${base}/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ ...payload, isParcel: false, orderSource: 'waiter' }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error((data as any).message || 'Failed to create order');
  return data;
};

/** Cashier counter order: a table order (dine-in) or a takeaway parcel. */
export const createCashierOrder = async (
  payload: WaiterOrderPayload,
  opts: { takeaway: boolean },
): Promise<{ _id: string; orderNumber: string }> => {
  const [base, token] = await Promise.all([getBaseUrl(), getCashierToken()]);
  const res = await staffFetch(`${base}/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ ...payload, isParcel: opts.takeaway, orderSource: opts.takeaway ? 'takeaway' : 'dine-in' }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error((data as any).message || 'Failed to create order');
  return data;
};

/** Tables for the cashier's New Order picker. */
export const getCashierTables = async (): Promise<Table[]> => {
  const [base, token] = await Promise.all([getBaseUrl(), getCashierToken()]);
  const res = await staffFetch(`${base}/tables`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data) ? data : (data?.tables ?? data?.data ?? []);
};

export const getWaiterOrders = async (): Promise<WaiterOrder[]> => {
  const [base, token] = await Promise.all([getBaseUrl(), getWaiterToken()]);
  const res = await staffFetch(`${base}/orders/waiter`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error('Failed to fetch waiter orders');
  return res.json();
};

export const markOrderServed = async (orderId: string): Promise<void> => {
  const [base, token] = await Promise.all([getBaseUrl(), getWaiterToken()]);
  const res = await staffFetch(`${base}/orders/${orderId}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ status: 'served' }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as any).message || 'Failed to mark served');
  }
};

// ==================== CASHIER DISPLAY ====================

const CASHIER_TOKEN_KEY = '@hotel_pos_cashier_token';
const SEC_CASHIER_KEY   = 'hotel_pos_cashier_token';
let _cachedCashierToken: string | null = null;

export const saveCashierToken = async (token: string): Promise<void> => {
  _cachedCashierToken = token;
  try { await SecureStore.setItemAsync(SEC_CASHIER_KEY, token); } catch { await AsyncStorage.setItem(CASHIER_TOKEN_KEY, token); }
};

export const getCashierToken = async (): Promise<string | null> => {
  if (_cachedCashierToken) return _cachedCashierToken;
  _cachedCashierToken = await secureGet(SEC_CASHIER_KEY, CASHIER_TOKEN_KEY);
  return _cachedCashierToken;
};

export const clearCashierToken = async (): Promise<void> => {
  _cachedCashierToken = null;
  try { await SecureStore.deleteItemAsync(SEC_CASHIER_KEY); } catch { /* ignore */ }
  await AsyncStorage.removeItem(CASHIER_TOKEN_KEY);
};

export const cashierLogin = async (hotelId: string, employeeCode: string, pin: string): Promise<{ token: string; cashier: { _id: string; name: string; employeeCode: string; mobile: string } }> => {
  const base = await getBaseUrl();
  const res = await staffFetch(`${base}/auth/cashier`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hotelId, employeeCode, pin }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Login failed');
  // Persist hotelId so display screens can join the correct socket room
  await AsyncStorage.setItem(HOTEL_ID_STORAGE_KEY, hotelId);
  return data;
};

export interface CashierProfile {
  _id: string;
  name: string;
  employeeCode: string;
  mobile: string;
  isActive: boolean;
  createdAt: string;
}

export const getCashiers = async (): Promise<CashierProfile[]> => {
  const [base, token] = await Promise.all([getBaseUrl(), getToken()]);
  const res = await staffFetch(`${base}/cashiers`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error('Failed to load cashiers');
  return res.json();
};

export const addCashier = async (payload: { name: string; employeeCode: string; pin: string; mobile?: string }): Promise<CashierProfile> => {
  const [base, token] = await Promise.all([getBaseUrl(), getToken()]);
  const res = await staffFetch(`${base}/cashiers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Failed to add cashier');
  return data;
};

export const updateCashier = async (id: string, payload: { name?: string; mobile?: string; employeeCode?: string }): Promise<CashierProfile> => {
  const [base, token] = await Promise.all([getBaseUrl(), getToken()]);
  const res = await staffFetch(`${base}/cashiers/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Failed to update cashier');
  return data;
};

export const resetCashierPin = async (id: string, pin: string): Promise<void> => {
  const [base, token] = await Promise.all([getBaseUrl(), getToken()]);
  const res = await staffFetch(`${base}/cashiers/${id}/pin`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ pin }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as any).message || 'Failed to reset PIN');
  }
};

export const toggleCashier = async (id: string): Promise<{ isActive: boolean }> => {
  const [base, token] = await Promise.all([getBaseUrl(), getToken()]);
  const res = await staffFetch(`${base}/cashiers/${id}/toggle`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Failed to toggle cashier');
  return data;
};

export const deleteCashier = async (id: string): Promise<void> => {
  const [base, token] = await Promise.all([getBaseUrl(), getToken()]);
  const res = await staffFetch(`${base}/cashiers/${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as any).message || 'Failed to delete cashier');
  }
};

export interface CashierOrderItem { productName: string; quantity: number; price: number; total: number }
export interface CashierOrder {
  _id: string;
  orderNumber: string;
  tableNumber: string;
  customerName: string;
  notes: string;
  status: 'pending' | 'preparing' | 'ready' | 'served' | 'completed';
  paymentMethod: 'cash' | 'upi' | 'card' | 'split';
  grandTotal: number;
  subtotal: number;
  taxTotal: number;
  discountAmount: number;
  orderSource: string;
  isParcel: boolean;
  createdAt: string;
  completedBy: string;
  completedAt: string | null;
  cashierId: string;
  items: CashierOrderItem[];
}

export const getCashierOrders = async (): Promise<CashierOrder[]> => {
  const [base, token] = await Promise.all([getBaseUrl(), getCashierToken()]);
  const res = await staffFetch(`${base}/orders/cashier`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error('Failed to load orders');
  const orders: CashierOrder[] = await res.json();
  // An older order paid in the last 24 hours stays too, so the day's collection adds up.
  return orders.filter(o => inLast24Hours(o.createdAt) || inLast24Hours(o.completedAt));
};

export type PaymentDetails = {
  transactionId?: string;
  upiApp?: string;
  payments?: Array<{ mode: string; amount: number; transactionId?: string }>;
  splitDetails?: { cash?: number; upi?: number; card?: number };
};

export const completeOrderPayment = async (
  orderId: string,
  paymentMethod: string,
  details?: PaymentDetails,
): Promise<Order> => {
  const [base, token] = await Promise.all([getBaseUrl(), getCashierToken()]);
  const res = await staffFetch(`${base}/orders/${orderId}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ status: 'completed', paymentMethod, ...details }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as any).message || 'Failed to complete order');
  }
  return res.json() as Promise<Order>;
};

// Cashier path — mark a ready order as complete using cashier token
export const markOrderCompleteCashier = async (orderId: string): Promise<void> => {
  const [base, token] = await Promise.all([getBaseUrl(), getCashierToken()]);
  const res = await staffFetch(`${base}/orders/${orderId}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ status: 'completed' }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as any).message || 'Failed to mark order complete');
  }
};

// Admin (billing) path — uses admin JWT, not cashier token
export const completeOrderWithDetails = (
  orderId: string,
  paymentMethod: string,
  details?: PaymentDetails,
): Promise<Order> =>
  fetchAPI<Order>(`/orders/${orderId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'completed', paymentMethod, ...details }),
  });

// Cancel an orphaned order (billing mode: payment failed after createOrder succeeded)
export const cancelOrderAdmin = (orderId: string): Promise<Order> =>
  fetchAPI<Order>(`/orders/${orderId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'cancelled' }),
  });

// ==================== BILL HISTORY ====================

// Search/filter orders — uses admin JWT; supports q, status, from, to, page, limit.
export const searchOrders = async (params: {
  q?: string;
  status?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}): Promise<{ orders: Order[]; total: number; page: number; pages: number }> => {
  const p: Record<string, string> = {};
  if (params.q)      p.q      = params.q;
  if (params.status) p.status = params.status;
  if (params.from)   p.from   = params.from;
  if (params.to)     p.to     = params.to;
  if (params.page)   p.page   = String(params.page);
  if (params.limit)  p.limit  = String(params.limit);
  // Bill History is opened from the cashier dashboard: use the cashier token when there is one.
  const cashierToken = await getCashierToken();
  if (!cashierToken) return getOrders(p);
  const base = await getBaseUrl();
  const res = await staffFetch(`${base}/orders?${new URLSearchParams(p).toString()}`, {
    headers: { Authorization: `Bearer ${cashierToken}` },
  });
  // A leftover cashier token on an admin phone must not block the admin's own Bill History.
  if (res.status === 401 && (await getToken())) return getOrders(p);
  if (res.status === 401) throw new Error('Cashier session expired. Please log in with your PIN again.');
  if (!res.ok) throw new Error('Failed to load bill history');
  return res.json();
};

// Cancel an order with a reason (admin only — backend enforces role).
export const cancelOrder = (orderId: string, reason: string): Promise<Order> =>
  fetchAPI<Order>(`/orders/${orderId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'cancelled', reason }),
  });

// ==================== AGGREGATOR / ONLINE DELIVERY ====================

export interface OnlineDeliveryOrder {
  _id: string;
  orderNumber: string;
  orderSource: 'swiggy' | 'zomato';
  platformOrderId: string;
  status: 'pending' | 'preparing' | 'ready' | 'served' | 'completed' | 'cancelled';
  customerName: string;
  customerPhone?: string;
  deliveryAddress: string;
  deliveryFee: number;
  platformCommission: number;
  grandTotal: number;
  subtotal: number;
  taxTotal: number;
  discountAmount?: number;
  items: { productName: string; quantity: number; price: number }[];
  notes: string;
  acceptedAt: string | null;
  rejectedAt: string | null;
  rejectionReason: string;
  deliveryPartnerName: string;
  estimatedPickupTime?: string | null;
  createdAt: string;
}

/**
 * For screens a cashier can open from the Cashier dashboard (Online Orders): use the cashier's
 * own token when a cashier is signed in. These used the admin token only, so on a staff device
 * (no admin login) every call returned 401 → "Session expired. Please login again."
 * Falls back to the admin session if there is no cashier token or it was rejected.
 */
const staffAwareFetch = async <T>(endpoint: string, options: RequestInit = {}): Promise<T> => {
  const cashierToken = await getCashierToken();
  if (cashierToken) {
    const base = await getBaseUrl();
    const res = await staffFetch(`${base}${endpoint}`, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options.headers as any), Authorization: `Bearer ${cashierToken}` },
    });
    if (res.status === 401 && (await getToken())) return fetchAPI<T>(endpoint, options);
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) throw new Error('Cashier session expired. Please log in with your PIN again.');
    if (!res.ok) {
      const err: any = new Error(body?.message || 'Request failed');
      err.status = res.status; if (body?.code) err.code = body.code;
      throw err;
    }
    return body as T;
  }
  return fetchAPI<T>(endpoint, options);
};

export const getOnlineOrders = (
  params?: { platform?: string; status?: string; date?: string; limit?: string; page?: string }
): Promise<{ orders: OnlineDeliveryOrder[]; total: number; page: number; pages: number }> => {
  const query = params ? '?' + new URLSearchParams(params as Record<string, string>).toString() : '';
  return staffAwareFetch(`/aggregator/orders${query}`);
};

export const acceptOnlineOrder = (orderId: string, prepMinutes?: number): Promise<{ ok: boolean }> =>
  staffAwareFetch(`/aggregator/orders/${orderId}/accept`, {
    method: 'POST',
    body: JSON.stringify({ prepMinutes: prepMinutes ?? 20 }),
  });

export const rejectOnlineOrder = (orderId: string, reason: string): Promise<{ ok: boolean }> =>
  staffAwareFetch(`/aggregator/orders/${orderId}/reject`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });

export const dispatchOnlineOrder = (orderId: string): Promise<{ ok: boolean }> =>
  staffAwareFetch(`/aggregator/orders/${orderId}/dispatch`, { method: 'POST' });

/** Order status change from Online Orders — cashier token when a cashier is signed in. */
export const updateOnlineOrderStatus = (id: string, status: Order['status']): Promise<Order> =>
  staffAwareFetch<Order>(`/orders/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });

/** Socket auth for staff screens: cashier token first, else admin token. */
export const getStaffOrAdminToken = async (): Promise<string | null> =>
  (await getCashierToken()) || (await getToken());

// ── Aggregator integration management ─────────────────────────────────────────

export const getAggregatorIntegrations = (): Promise<{ integrations: AggregatorIntegration[] }> =>
  fetchAPI('/aggregator/integrations');

export const getAggregatorIntegration = (platform: string): Promise<{ integration: AggregatorIntegration }> =>
  fetchAPI(`/aggregator/integrations/${platform}`);

export const updateAggregatorIntegration = (
  platform: string,
  data: Partial<Pick<AggregatorIntegration, 'enabled' | 'storeId' | 'apiKey' | 'apiSecret' | 'webhookSecret' | 'autoAccept'>>,
): Promise<{ integration: AggregatorIntegration }> =>
  fetchAPI(`/aggregator/integrations/${platform}`, { method: 'PUT', body: JSON.stringify(data) });

export const syncAggregatorMenu = (
  platform: string,
): Promise<{ success: boolean; result: { syncedCount: number; failedCount: number } }> =>
  fetchAPI(`/aggregator/integrations/${platform}/sync-menu`, { method: 'POST' });

export const getAggregatorSyncStatus = (platform: string): Promise<{ status: AggregatorSyncStatus }> =>
  fetchAPI(`/aggregator/integrations/${platform}/sync-status`);

export const getWebhookLogs = (params?: {
  platform?: string; status?: string; page?: string; limit?: string;
}): Promise<{ logs: WebhookLog[]; total: number; page: number; pages: number }> => {
  const q = params ? '?' + new URLSearchParams(params as Record<string, string>).toString() : '';
  return fetchAPI(`/aggregator/webhook-logs${q}`);
};

export const retryWebhook = (id: string): Promise<{ ok: boolean }> =>
  fetchAPI(`/aggregator/webhook-logs/${id}/retry`, { method: 'POST' });

// ── Customer menu cache ────────────────────────────────────────────────────────
const MENU_CACHE_TTL = 60 * 60 * 1000; // 1 hour
export const MENU_CACHE_KEY = (hotelId: string) => `@customer_menu_${hotelId}`;

export const saveMenuCache = async (hotelId: string, categories: Category[], products: Product[]): Promise<void> => {
  await AsyncStorage.setItem(MENU_CACHE_KEY(hotelId), JSON.stringify({ categories, products, cachedAt: Date.now() }));
};

export const loadMenuCache = async (hotelId: string): Promise<{ categories: Category[]; products: Product[] } | null> => {
  const raw = await AsyncStorage.getItem(MENU_CACHE_KEY(hotelId));
  if (!raw) return null;
  const { categories, products, cachedAt } = JSON.parse(raw);
  if (Date.now() - cachedAt > MENU_CACHE_TTL) return null; // stale
  return { categories, products };
};

// ── Customer order queue (offline orders waiting to sync) ─────────────────────
const CUSTOMER_ORDER_QUEUE_KEY = '@customer_order_queue';

export interface QueuedCustomerOrder {
  id: string;
  hotelId: string;
  localToken: string;
  orderData: Parameters<typeof createPublicOrder>[0];
  queuedAt: number;
}

export const enqueueCustomerOrder = async (
  hotelId: string,
  localToken: string,
  orderData: Parameters<typeof createPublicOrder>[0],
): Promise<string> => {
  const id = `local_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const existing: QueuedCustomerOrder[] = JSON.parse(
    await AsyncStorage.getItem(CUSTOMER_ORDER_QUEUE_KEY) || '[]'
  );
  await AsyncStorage.setItem(
    CUSTOMER_ORDER_QUEUE_KEY,
    JSON.stringify([...existing, { id, hotelId, localToken, orderData, queuedAt: Date.now() }])
  );
  return id;
};

export const flushCustomerOrderQueue = async (): Promise<void> => {
  const raw = await AsyncStorage.getItem(CUSTOMER_ORDER_QUEUE_KEY);
  if (!raw) return;
  const queue: QueuedCustomerOrder[] = JSON.parse(raw);
  if (queue.length === 0) return;

  const remaining: QueuedCustomerOrder[] = [];
  for (const entry of queue) {
    try {
      await createPublicOrder(entry.orderData);
      // Success — server emits new_order socket → kitchen/admin notified automatically
    } catch {
      remaining.push(entry); // keep for next retry
    }
  }
  await AsyncStorage.setItem(CUSTOMER_ORDER_QUEUE_KEY, JSON.stringify(remaining));
};

// ── Vendors ───────────────────────────────────────────────────────────────────

import type { Vendor } from '../types';

export interface VendorInput {
  businessName:       string;
  contactPerson?:     string;
  mobile:             string;
  alternateMobile?:   string;
  email?:             string;
  gstNumber?:         string;
  pan?:               string;
  address?:           string;
  city?:              string;
  state?:             string;
  pincode?:           string;
  paymentTerms?:      string;
  creditLimit?:       number;
  openingBalance?:    number;
  notes?:             string;
  isActive?:          boolean;
}

export const getVendors = (params?: { search?: string; active?: string; limit?: number }): Promise<{ vendors: Vendor[]; total: number }> => {
  const q = new URLSearchParams();
  if (params?.search) q.set('search', params.search);
  if (params?.active !== undefined) q.set('active', params.active);
  q.set('limit', String(params?.limit ?? 100));
  const qs = q.toString();
  return fetchAPI(`/vendors${qs ? `?${qs}` : ''}`);
};

export const getVendor = (id: string): Promise<Vendor> =>
  fetchAPI<Vendor>(`/vendors/${id}`);

export const createVendor = (data: VendorInput): Promise<Vendor> =>
  fetchAPI<Vendor>('/vendors', { method: 'POST', body: JSON.stringify(data) });

export const updateVendor = (id: string, data: Partial<VendorInput>): Promise<Vendor> =>
  fetchAPI<Vendor>(`/vendors/${id}`, { method: 'PUT', body: JSON.stringify(data) });

export const deleteVendor = (id: string): Promise<void> =>
  fetchAPI(`/vendors/${id}`, { method: 'DELETE' });

// ── Purchase Orders ───────────────────────────────────────────────────────────

import type { PurchaseOrder } from '../types';

export interface POItemInput {
  productId?:   string;
  productName:  string;
  variantId?:   string;
  variantName?: string;
  orderedQty:   number;
  receivedQty?: number;
  unit:         string;
  unitPrice:    number;
  discount?:    number;
  taxPercent?:  number;
  notes?:       string;
}

export interface POInput {
  vendorId:              string;
  status?:               string;
  orderDate?:            string;
  expectedDeliveryDate?: string | null;
  currency?:             string;
  notes?:                string;
  items:                 POItemInput[];
  discount?:             number;
  tax?:                  number;
  shipping?:             number;
}

function poQS(params?: Record<string, string | number | undefined>): string {
  if (!params) return '';
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}

export const getPurchaseOrders = (params?: {
  search?: string; status?: string; vendorId?: string;
  from?: string; to?: string; limit?: number; skip?: number;
}): Promise<{ purchaseOrders: PurchaseOrder[]; total: number }> =>
  fetchAPI(`/purchase-orders${poQS(params as Record<string, string | number | undefined>)}`);

export const getPurchaseOrder = (id: string): Promise<PurchaseOrder> =>
  fetchAPI<PurchaseOrder>(`/purchase-orders/${id}`);

export const createPurchaseOrder = (data: POInput): Promise<PurchaseOrder> =>
  fetchAPI<PurchaseOrder>('/purchase-orders', { method: 'POST', body: JSON.stringify(data) });

export const updatePurchaseOrder = (id: string, data: Partial<POInput>): Promise<PurchaseOrder> =>
  fetchAPI<PurchaseOrder>(`/purchase-orders/${id}`, { method: 'PUT', body: JSON.stringify(data) });

export const deletePurchaseOrder = (id: string): Promise<void> =>
  fetchAPI(`/purchase-orders/${id}`, { method: 'DELETE' });

export const submitPurchaseOrder = (id: string): Promise<PurchaseOrder> =>
  fetchAPI<PurchaseOrder>(`/purchase-orders/${id}/submit`, { method: 'POST' });

export const approvePurchaseOrder = (id: string): Promise<PurchaseOrder> =>
  fetchAPI<PurchaseOrder>(`/purchase-orders/${id}/approve`, { method: 'POST' });

export const sendPurchaseOrder = (id: string): Promise<PurchaseOrder> =>
  fetchAPI<PurchaseOrder>(`/purchase-orders/${id}/send`, { method: 'POST' });

export const cancelPurchaseOrder = (id: string, reason: string): Promise<PurchaseOrder> =>
  fetchAPI<PurchaseOrder>(`/purchase-orders/${id}/cancel`, {
    method: 'POST', body: JSON.stringify({ reason }),
  });

export const duplicatePurchaseOrder = (id: string): Promise<PurchaseOrder> =>
  fetchAPI<PurchaseOrder>(`/purchase-orders/${id}/duplicate`, { method: 'POST' });

// ── GRN ───────────────────────────────────────────────────────────────────────

import type { GRN } from '../types';

export interface GRNItemInput {
  poItemIndex?:      number;
  productId?:        string;
  ingredientId?:     string;
  productName:       string;
  variantId?:        string;
  variantName?:      string;
  orderedQty:        number;
  receivedQty:       number;
  damagedQty?:       number;
  rejectedQty?:      number;
  unit:              string;
  purchasePrice?:    number;
  batchNumber?:      string;
  expiryDate?:       string;
  warehouse?:        string;
  notes?:            string;
}

export interface GRNInput {
  poId:         string;
  receiveDate?: string;
  notes?:       string;
  items:        GRNItemInput[];
}

export const getGRNs = (params?: {
  status?: string; poId?: string; vendorId?: string;
  from?: string; to?: string; limit?: number; skip?: number;
}): Promise<{ grns: GRN[]; total: number }> =>
  fetchAPI(`/grn${poQS(params as Record<string, string | number | undefined>)}`);

export const getGRN = (id: string): Promise<GRN> =>
  fetchAPI<GRN>(`/grn/${id}`);

export const createGRN = (data: GRNInput): Promise<GRN> =>
  fetchAPI<GRN>('/grn', { method: 'POST', body: JSON.stringify(data) });

export const cancelGRN = (id: string, reason: string): Promise<GRN> =>
  fetchAPI<GRN>(`/grn/${id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) });

// ── Vendor Payments & Ledger ──────────────────────────────────────────────────

import type { VendorPayment, VendorLedgerEntry, VendorLedgerStatement, VendorPaymentMethod } from '../types';

export interface VendorPaymentInput {
  vendorId:         string;
  paymentDate?:     string;
  paymentMethod:    VendorPaymentMethod;
  amount:           number;
  referenceNumber?: string;
  notes?:           string;
}

export const getVendorPayments = (params?: {
  vendorId?: string; from?: string; to?: string;
  method?: string; limit?: number;
}): Promise<{ payments: VendorPayment[]; total: number }> =>
  fetchAPI(`/vendor-payments${poQS(params as Record<string, string | number | undefined>)}`);

export const createVendorPayment = (data: VendorPaymentInput): Promise<VendorPayment> =>
  fetchAPI<VendorPayment>('/vendor-payments', { method: 'POST', body: JSON.stringify(data) });

export const reverseVendorPayment = (id: string, reason: string): Promise<VendorPayment> =>
  fetchAPI<VendorPayment>(`/vendor-payments/${id}/reverse`, { method: 'POST', body: JSON.stringify({ reason }) });

export const getVendorLedger = (
  vendorId: string,
  params?: { from?: string; to?: string; limit?: number },
): Promise<{ vendor: import('../types').Vendor; entries: VendorLedgerEntry[]; total: number; currentOutstanding: number }> =>
  fetchAPI(`/vendor-ledger/${vendorId}${poQS(params as Record<string, string | number | undefined>)}`);

export const getVendorStatement = (
  vendorId: string,
  params?: { from?: string; to?: string },
): Promise<VendorLedgerStatement> =>
  fetchAPI(`/vendor-ledger/${vendorId}/statement${poQS(params as Record<string, string | undefined>)}`);

// ── Finance / Food Cost Analytics ─────────────────────────────────────────────

import type { FinanceDashboard, MenuProfitabilityReport } from '../types';

export const getFinanceDashboard = (
  params?: { from?: string; to?: string },
): Promise<FinanceDashboard> =>
  fetchAPI(`/finance/dashboard${poQS(params as Record<string, string | undefined>)}`);

export const getMenuProfitability = (
  params?: { from?: string; to?: string; sort?: string; dir?: string; limit?: number },
): Promise<MenuProfitabilityReport> =>
  fetchAPI(`/finance/menu-profitability${poQS(params as Record<string, string | number | undefined>)}`);

export const getCogsTrend = (
  params?: { from?: string; to?: string; groupBy?: string },
): Promise<Array<{ period: string; revenue: number; cogs: number; grossProfit: number; grossMarginPct: number; orders: number }>> =>
  fetchAPI(`/finance/cogs-trend${poQS(params as Record<string, string | undefined>)}`);

// ── Inventory Intelligence ────────────────────────────────────────────────────

export const getWasteAnalysis = (params?: { from?: string; to?: string }) =>
  fetchAPI<{
    period:  { from: string; to: string; days: number };
    summary: { totalCost: number; itemCount: number; wastePct: number; avgDailyLoss: number };
    byReason: { reason: string; totalLoss: number; count: number }[];
    topItems: { productName: string; totalLoss: number; totalQty: number; count: number }[];
    trend:    { date: string; totalLoss: number; count: number }[];
  }>(`/inventory-intelligence/waste-analysis${poQS(params as Record<string, string | undefined>)}`);

export const getInventoryIntelCostVariance = () =>
  fetchAPI<{
    items: {
      ingredientId: string; name: string; unit: string;
      currentCost: number; avgPurchaseCost: number; lastPrice: number;
      variance: number; variancePct: number; trend: 'increased' | 'decreased' | 'stable'; purchaseCount: number;
    }[];
    summary: { increased: number; decreased: number; stable: number };
  }>('/inventory-intelligence/cost-variance');

export const getInventoryValue = () =>
  fetchAPI<{
    summary: { totalIngredients: number; currentStockValue: number; lowStockCount: number; lowStockValue: number; outOfStockCount: number; outOfStockValue: number };
    topByValue:      { _id: string; name: string; unit: string; currentStock: number; costPerUnit: number; value: number; lowStockThreshold: number }[];
    lowStockItems:   { _id: string; name: string; unit: string; currentStock: number; lowStockThreshold: number; costPerUnit: number; value: number }[];
    outOfStockItems: { _id: string; name: string; unit: string; costPerUnit: number; value: number }[];
  }>('/inventory-intelligence/inventory-value');

export const getStockMovement = (params?: { from?: string; to?: string }) =>
  fetchAPI<{
    period:  { from: string; to: string; days: number };
    summary: { fastMovingCount: number; slowMovingCount: number; deadStockCount: number; deadStockValue: number };
    fastMoving: { ingredientId: string; name: string; unit: string; currentStock: number; totalConsumed: number; avgDailyConsumption: number; value: number }[];
    slowMoving: { ingredientId: string; name: string; unit: string; currentStock: number; totalConsumed: number; avgDailyConsumption: number; value: number }[];
    deadStock:  { ingredientId: string; name: string; unit: string; currentStock: number; value: number }[];
  }>(`/inventory-intelligence/stock-movement${poQS(params as Record<string, string | undefined>)}`);

export const getPurchaseIntelligence = (params?: { from?: string; to?: string }) =>
  fetchAPI<{
    period:  { from: string; to: string };
    summary: { totalGRNs: number; totalSpend: number; uniqueVendors: number; uniqueIngredients: number };
    topIngredients:     { _id: string; name: string; unit: string; totalQty: number; totalValue: number; grnCount: number; avgPrice: number }[];
    vendorContribution: { _id: string; vendorName: string; vendorCode: string; totalSpend: number; grnCount: number; pct: number }[];
    monthlySpend:       { _id: string; totalSpend: number; grnCount: number }[];
  }>(`/inventory-intelligence/purchase-intelligence${poQS(params as Record<string, string | undefined>)}`);

export const getReorderSuggestions = () =>
  fetchAPI<{
    suggestions: {
      ingredientId: string; name: string; unit: string;
      currentStock: number; lowStockThreshold: number;
      avgDailyConsumption: number; daysOfStock: number;
      suggestedQty: number; estimatedCost: number;
      urgency: 'critical' | 'warning' | 'normal';
    }[];
    summary: { totalItems: number; criticalItems: number; estimatedTotal: number };
  }>('/inventory-intelligence/reorder-suggestions');

export const getExpiryAlerts = (days = 30) =>
  fetchAPI<{
    items: {
      grnId: string; grnNumber: string; ingredientId: string; ingredientName: string;
      batchNumber: string; expiryDate: string; daysUntilExpiry: number;
      quantity: number; unit: string; value: number;
      severity: 'critical' | 'warning' | 'notice';
    }[];
    summary: { total: number; critical: number; warning: number; notice: number; totalValue: number };
  }>(`/inventory-intelligence/expiry-alerts?days=${days}`);

// ── Purchase Invoices ─────────────────────────────────────────────────────────

export const getPurchaseInvoices = (params?: { page?: number; status?: string; vendorId?: string; from?: string; to?: string }) =>
  fetchAPI<{ invoices: Record<string, any>[]; total: number }>(
    `/purchase-invoices${poQS(params as Record<string, string | number | undefined>)}`
  );

export const createPurchaseInvoice = (data: Record<string, any>) =>
  fetchAPI<{ invoice: Record<string, any> }>('/purchase-invoices', { method: 'POST', body: JSON.stringify(data) });

export const getPurchaseInvoice = (id: string) =>
  fetchAPI<Record<string, any>>(`/purchase-invoices/${id}`);

export const verifyPurchaseInvoice = (id: string) =>
  fetchAPI<{ invoice: Record<string, any> }>(`/purchase-invoices/${id}/verify`, { method: 'POST', body: JSON.stringify({}) });

export const markPurchaseInvoicePaid = (id: string, paymentRef: string, paymentMethod?: 'cash' | 'upi' | 'bank_transfer' | 'cheque' | 'card') =>
  fetchAPI<{ invoice: Record<string, any> }>(`/purchase-invoices/${id}/mark-paid`, { method: 'POST', body: JSON.stringify({ paymentRef, paymentMethod }) });

export const cancelPurchaseInvoice = (id: string, reason?: string) =>
  fetchAPI<{ success: boolean }>(`/purchase-invoices/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: reason || '' }) });

// ── Payment Gateway & Transactions ───────────────────────────────────────────

export type MobileGatewayType = 'razorpay' | 'cashfree' | 'phonepe' | 'payu' | 'paytm' | 'bharatpe';
export type MobilePaymentStatus = 'pending' | 'processing' | 'success' | 'failed' | 'cancelled' | 'refunded' | 'partial_refunded';

export interface MobileGatewayConfig {
  _id:          string;
  gatewayType:  MobileGatewayType;
  displayName:  string;
  merchantId:   string;
  apiKey:       string;
  environment:  'sandbox' | 'live';
  isActive:     boolean;
  isIntegrated: boolean;
  testResult?: { lastTestedAt?: string; success?: boolean; message?: string };
  updatedAt: string;
  // Razorpay OAuth fields — safe metadata only, never token values
  isOAuthConnected?:        boolean;
  oauthConnectedAccountId?: string;
  oauthConnectedAt?:        string;
  oauthExpiresAt?:          string;
  oauthRefreshExpiresAt?:   string;
  refreshTokenWarning?:     boolean;
}

export interface MobileRazorpayOAuthStatus {
  connected:            boolean;
  accountId?:           string;
  connectedAt?:         string;
  expiresAt?:           string;
  refreshExpiresAt?:    string;
  environment?:         string;
  refreshTokenWarning?: boolean;
}

export interface MobilePaymentRecord {
  _id:                   string;
  internalTransactionId: string;
  gatewayTransactionId:  string;
  gatewayType:           string;
  status:                MobilePaymentStatus;
  amount:                number;
  currency:              string;
  paymentMethod:         string;
  refundStatus:          string;
  refundedAmount:        number;
  settlementStatus:      string;
  failureReason:         string;
  createdAt:             string;
}

export interface MobilePaymentReport {
  summary: {
    total: number; totalAmount: number; successAmount: number;
    successCount: number; failedCount: number; refundedAmount: number; successRate: number;
  };
  byGateway:  { gatewayType: string; count: number; amount: number; successRate: number }[];
  byMethod:   { method: string; count: number; amount: number }[];
  dailyTrend: { date: string; count: number; amount: number }[];
}

export const getGatewayConfigs = (): Promise<MobileGatewayConfig[]> =>
  fetchAPI('/payment-gateway-configs');

export const getPayments = (params?: {
  from?: string; to?: string; status?: string; gateway?: string; page?: number; limit?: number;
}): Promise<{ payments: MobilePaymentRecord[]; total: number }> =>
  fetchAPI(`/payments${poQS(params as Record<string, string | number | undefined>)}`);

export const getPaymentStats = (params?: { from?: string; to?: string }): Promise<MobilePaymentReport> =>
  fetchAPI(`/payments/reports/summary${poQS(params as Record<string, string | undefined>)}`);

// ── Razorpay Technology Partner OAuth ────────────────────────────────────────
// Mobile only receives safe connection metadata — never token values.
// Token storage, refresh, and revocation are handled entirely server-side.

export const getRazorpayOAuthStatus = (): Promise<MobileRazorpayOAuthStatus> =>
  fetchAPI('/razorpay/oauth/status');

// Returns { authorizeUrl } — the backend generates a CSRF-safe state and
// encodes platform=mobile so the callback redirects to the deep link.
export const getRazorpayOAuthConnectUrl = (): Promise<{ authorizeUrl: string }> =>
  fetchAPI('/razorpay/oauth/connect?platform=mobile');

export const disconnectRazorpayOAuth = (): Promise<{ message: string }> =>
  fetchAPI('/razorpay/oauth/disconnect', { method: 'DELETE' });

// ── Razorpay checkout — cashier billing (authenticated) ───────────────────────

export interface MobilePaymentIntentResult {
  payment: {
    internalTransactionId: string;
    gatewayType:           string;
    amount:                number;
    status:                string;
  };
  gatewayData: {
    gatewayTransactionId: string;
    gatewayOrderId:       string;
    metadata: {
      keyId:    string;
      orderId:  string;
      amount:   number;
      currency: string;
    };
  };
  gatewayError:      string | null;
  gatewayIntegrated: boolean;
}

export const createPaymentIntent = (
  orderId: string,
  amount:  number,
  opts?: { currency?: string; customerName?: string; description?: string },
): Promise<MobilePaymentIntentResult> =>
  fetchAPI('/payments/create', {
    method: 'POST',
    body:   JSON.stringify({ orderId, amount, ...opts }),
  });

export const verifyPaymentIntent = (
  internalTransactionId: string,
  gatewayTransactionId:  string,
  signature?:            string,
): Promise<{ verified: boolean; message?: string; payment: MobilePaymentRecord }> =>
  fetchAPI('/payments/verify', {
    method: 'POST',
    body:   JSON.stringify({ internalTransactionId, gatewayTransactionId, signature }),
  });

// ── Razorpay checkout — QR ordering (public, no auth) ────────────────────────

export interface PublicGatewayInfo {
  active:        boolean;
  gatewayType?:  string;
  isIntegrated?: boolean;
  displayName?:  string;
  upiId?:        string;
}

export const getPublicGateway = (hotelId: string): Promise<PublicGatewayInfo> =>
  fetchAPI(`/public/payments/gateway/${hotelId}`, undefined, true);

export interface PublicRazorpayOrder {
  keyId:                 string;
  razorpayOrderId:       string;
  internalTransactionId: string;
  amount:                number;   // paise
  currency:              string;
}

export const createPublicRazorpayOrder = (
  hotelId:  string,
  orderId:  string,
  amount:   number,
  opts?: { currency?: string; customerName?: string },
): Promise<PublicRazorpayOrder> =>
  fetchAPI('/public/payments/razorpay-order', {
    method: 'POST',
    body:   JSON.stringify({ hotelId, orderId, amount, ...opts }),
  }, true);

// ── SA Push Token Registration ────────────────────────────────────────────────

export const registerSAPushToken = (
  pushToken: string,
  platform: 'ios' | 'android' = 'android',
): Promise<{ message: string }> =>
  superAdminFetch('/superadmin/push-token', {
    method: 'POST',
    body: JSON.stringify({ pushToken, platform }),
  });

// ── AI Platform ───────────────────────────────────────────────────────────────

export const getAIDashboard = (): Promise<ExecutiveDashboard> =>
  fetchAPI('/ai/dashboard');

export const getLatestMorningBrief = (): Promise<MorningBrief> =>
  fetchAPI('/ai/morning-brief');

export const getMorningBriefByDate = (date: string): Promise<MorningBrief> =>
  fetchAPI(`/ai/morning-brief/${date}`);

export const getMorningBriefHistory = (limit = 30): Promise<BriefHistoryResponse> =>
  fetchAPI(`/ai/morning-brief-history?limit=${limit}`);

export const getAIReport = (date: string): Promise<AIDailyReport> =>
  fetchAPI(`/ai/report/${date}`);

export const getAISalesForecast = (): Promise<SalesForecast> =>
  fetchAPI('/ai/forecast');

export const getAIInventoryForecast = (): Promise<InventoryForecast> =>
  fetchAPI('/ai/forecast/inventory');

export const getAIAlerts = (): Promise<AIAlertResult> =>
  fetchAPI('/ai/alerts');

export const getAIAlertsByDate = (date: string): Promise<AIAlertResult> =>
  fetchAPI(`/ai/alerts/${date}`);

export const getAIRecommendations = (): Promise<AIRecommendationSet> =>
  fetchAPI('/ai/recommendations');

export const getAIRecommendationsByDate = (date: string): Promise<AIRecommendationSet> =>
  fetchAPI(`/ai/recommendations/${date}`);

export const getAIStaffAnalytics = (): Promise<AIStaffAnalyticsReport> =>
  fetchAPI('/ai/analytics/staff');

export const getAIKitchenAnalytics = (): Promise<AIKitchenAnalyticsReport> =>
  fetchAPI('/ai/analytics/kitchen');

export const sendAIChatMessage = (message: string): Promise<AIChatResponse> =>
  fetchAPI('/ai/chat', { method: 'POST', body: JSON.stringify({ message }) });

export const getAIChatHistory = (): Promise<AIChatHistoryResponse> =>
  fetchAPI('/ai/chat/history');

export const clearAIChatHistory = (): Promise<{ message: string }> =>
  fetchAPI('/ai/chat/history', { method: 'DELETE' });

export const getAIOcrJobs = (limit = 20): Promise<OcrJobsResponse> =>
  fetchAPI(`/ai/ocr/jobs?limit=${limit}`);

export const getAIOcrJobReview = (jobId: string): Promise<OcrReviewScreen> =>
  fetchAPI(`/ai/ocr/job/${jobId}/review`);

export const approveAIOcrJob = (jobId: string, vendorId?: string): Promise<{ message: string }> =>
  fetchAPI(`/ai/ocr/job/${jobId}/approve`, { method: 'POST', body: JSON.stringify({ vendorId }) });

export const rejectAIOcrJob = (jobId: string): Promise<{ message: string }> =>
  fetchAPI(`/ai/ocr/job/${jobId}/reject`, { method: 'POST' });

// ==================== AI MENU IMPORT ====================

export interface AIExtractedProduct {
  name:        string;
  price:       number | null;
  variant:     string;
  veg:         boolean;
  gst:         number | null;
  description: string;
  confidence:  number;
}

export interface AIExtractedCategory {
  name:     string;
  products: AIExtractedProduct[];
}

export interface AIMenuExtractionResult {
  restaurantName: string;
  categories:     AIExtractedCategory[];
}

export interface AIImportProduct extends AIExtractedProduct {
  duplicateAction?: 'skip' | 'overwrite' | 'copy';
}

export interface AIImportCategory {
  name:     string;
  products: AIImportProduct[];
}

export interface AIMenuImportResults {
  categoriesCreated:   number;
  productsCreated:     number;
  productsOverwritten: number;
  productsSkipped:     number;
  errors:              Array<{ name: string; reason: string }>;
}

export interface AIDuplicateCheckResult {
  duplicates: Array<{ productName: string; categoryName: string }>;
}

export const extractMenuFromFile = async (
  uri: string,
  mimeType: string,
  filename: string,
): Promise<AIMenuExtractionResult> => {
  const baseUrl = await getBaseUrl();
  const token = await getToken();

  const formData = new FormData();
  formData.append('menu', { uri, name: filename, type: mimeType } as any);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 120000); // 2 min for AI

  try {
    const response = await fetch(`${baseUrl}/ai-menu/extract`, {
      method: 'POST',
      headers: {
        'Content-Type': 'multipart/form-data',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: formData,
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      const error = await response.json().catch(() => ({})) as { message?: string };
      throw new Error(error.message || `HTTP ${response.status}`);
    }

    return response.json() as Promise<AIMenuExtractionResult>;
  } catch (error: any) {
    clearTimeout(timeoutId);
    if (error.name === 'AbortError') throw new Error('AI extraction timed out. Try a smaller file.');
    throw error;
  }
};

export const checkMenuDuplicates = (
  categories: AIExtractedCategory[],
): Promise<AIDuplicateCheckResult> =>
  fetchAPI('/ai-menu/check-duplicates', {
    method: 'POST',
    body: JSON.stringify({ categories }),
  });

export const importExtractedMenu = async (
  categories: AIImportCategory[],
): Promise<{ success: boolean; results: AIMenuImportResults }> => {
  const baseUrl = await getBaseUrl();
  const token = await getToken();

  const controller = new AbortController();
  // Import can be slow (60+ products ≈ 17–30 s on the server). The standard
  // fetchAPI 12 s timeout aborts before the server responds and then retries,
  // causing duplicate inserts. Use the same 120 s budget as extraction.
  const timeoutId = setTimeout(() => controller.abort(), 120000);

  try {
    const response = await fetch(`${baseUrl}/ai-menu/import`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ categories }),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      const errBody = await response.json().catch(() => ({})) as { message?: string };
      throw new Error(errBody.message || `HTTP ${response.status}`);
    }

    return response.json();
  } catch (error: any) {
    clearTimeout(timeoutId);
    if (error.name === 'AbortError') throw new Error('Import timed out after 2 minutes. Please try again.');
    throw error;
  }
};

// ==================== SHIFTS ====================

export interface ShiftMovement {
  _id: string;
  type: 'cash_in' | 'cash_out';
  amount: number;
  reason: string;
  cashierName: string;
  timestamp: string;
}

export interface Shift {
  _id: string;
  hotelId: string;
  cashierId: string;
  cashierName: string;
  openedAt: string;
  closedAt?: string;
  status: 'open' | 'closed';
  openingCash: number;
  openingNote?: string;
  closingNote?: string;
  actualCash?: number;
  expectedCash?: number;
  difference?: number;
  cashIn: number;
  cashOut: number;
  totalOrders: number;
  totalSales: number;
  cashSales: number;
  upiSales: number;
  cardSales: number;
  otherSales: number;
  movements: ShiftMovement[];
}

export interface ShiftStats {
  totalOrders: number;
  totalSales: number;
  cashSales: number;
  upiSales: number;
  cardSales: number;
  splitCashSales?: number;
}

/** Shift calls work for a signed-in hotel admin and for a cashier; each uses their own login. */
const shiftRequest = async <T>(path: string, failed: string, body?: unknown): Promise<T> => {
  const init: RequestInit = body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) };
  // No automatic retry when saving: a cash movement must never be recorded twice.
  if (await getToken()) return fetchAPI<T>(`/shifts${path}`, init, false, body === undefined ? 2 : 0);
  const [base, token] = await Promise.all([getBaseUrl(), getCashierToken()]);
  const res = await staffFetch(`${base}/shifts${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as any).message || failed);
  return data as T;
};

export const openShift = async (openingCash: number, openingNote?: string): Promise<Shift> =>
  (await shiftRequest<{ shift: Shift }>('/open', 'Failed to open shift', { openingCash, openingNote: openingNote ?? '' })).shift;

export const getActiveShift = async (): Promise<Shift | null> =>
  (await shiftRequest<{ shift?: Shift | null }>('/active', 'Failed to fetch shift')).shift ?? null;

export const getActiveShiftStats = (): Promise<ShiftStats> =>
  shiftRequest<ShiftStats>('/active/stats', 'Failed to fetch shift stats');

export const closeShift = async (shiftId: string, actualCash: number, closingNote?: string): Promise<Shift> =>
  (await shiftRequest<{ shift: Shift }>(`/${shiftId}/close`, 'Failed to close shift', { actualCash, closingNote: closingNote ?? '' })).shift;

export const getShiftHistory = (page = 1): Promise<{ shifts: Shift[]; total: number; pages: number }> =>
  shiftRequest(`?page=${page}`, 'Failed to fetch shift history');

export const addCashMovement = async (
  shiftId: string,
  type: 'cash_in' | 'cash_out',
  amount: number,
  reason: string,
): Promise<ShiftMovement> =>
  (await shiftRequest<{ movement: ShiftMovement }>(`/${shiftId}/movements`, 'Failed to record movement', { type, amount, reason })).movement;

// ── WhatsApp Auto-Receipts ────────────────────────────────────────────────────

export type WARStatus = 'queued' | 'sending' | 'sent' | 'delivered' | 'read' | 'failed' | 'skipped';

export interface WhatsAppReceiptRecord {
  _id:            string;
  orderId?:       string | null;
  guestId?:       string | null;
  maskedPhone:    string;
  status:         WARStatus;
  attemptCount:   number;
  maxAttempts:    number;
  sentAt?:        string | null;
  deliveredAt?:   string | null;
  readAt?:        string | null;
  failedAt?:      string | null;
  failureReason?: string | null;
  purpose:        string;
  createdAt:      string;
  updatedAt:      string;
}

export interface WhatsAppReceiptConfig {
  autoSend:         boolean;
  templateName:     string;
  templateLanguage: string;
  templateVars:     string[];
}

export const fetchWhatsAppReceiptSettings = async (): Promise<{
  config:   WhatsAppReceiptConfig;
  provider: { configured: boolean; providerType?: string; integratedNumber?: string };
}> => fetchAPI('/settings/whatsapp-receipts');

export const saveWhatsAppReceiptSettings = async (
  data: Partial<WhatsAppReceiptConfig>,
): Promise<{ config: WhatsAppReceiptConfig }> =>
  fetchAPI('/settings/whatsapp-receipts', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });

export const fetchWhatsAppReceipts = async (params?: {
  page?: number; limit?: number; status?: WARStatus; orderId?: string;
}): Promise<{ receipts: WhatsAppReceiptRecord[]; total: number; page: number; pages: number }> => {
  const qs = new URLSearchParams();
  if (params?.page)    qs.set('page',    String(params.page));
  if (params?.limit)   qs.set('limit',   String(params.limit));
  if (params?.status)  qs.set('status',  params.status);
  if (params?.orderId) qs.set('orderId', params.orderId);
  return fetchAPI(`/whatsapp-receipts?${qs}`);
};

export const retryWhatsAppReceipt = async (
  id: string,
): Promise<{ success: boolean; message: string }> =>
  fetchAPI(`/whatsapp-receipts/${id}/retry`, { method: 'POST' });

// ── Tally Direct Sync ─────────────────────────────────────────────────────────

export interface TallyLedgerMap {
  salesLedger:       string;
  cgstLedger:        string;
  sgstLedger:        string;
  cashLedger:        string;
  bankLedger:        string;
  discountLedger:    string;
  roundOffLedger:    string;
  expenseLedger:     string;
  purchaseLedger:    string;
  stockInHandLedger: string;
  walletLedger:      string;
}

export interface TallyConfig {
  _id?:                string;
  enabled:             boolean;
  companyName:         string;
  connectorTokenSet:   boolean;
  connectorLastSeenAt: string | null;
  ledgerMap:           Partial<TallyLedgerMap>;
  syncSales:           boolean;
  syncPurchases:       boolean;
  syncExpenses:        boolean;
  syncCancellations:   boolean;
}

export type TallySyncStatus = 'pending' | 'syncing' | 'synced' | 'failed' | 'skipped';
export type TallyEntityType = 'order' | 'cancellation' | 'purchase_invoice' | 'expense';

export interface TallySyncJob {
  _id:               string;
  entityType:        TallyEntityType;
  entityId:          string;
  operation:         string;
  status:            TallySyncStatus;
  idempotencyKey:    string;
  attemptCount:      number;
  lastAttemptAt:     string | null;
  nextAttemptAt:     string | null;
  syncedAt:          string | null;
  externalReference: string;
  voucherNumber:     string;
  errorCode:         string;
  errorReason:       string;
  createdAt:         string;
}

export const fetchTallyConfig = (): Promise<TallyConfig> =>
  fetchAPI('/integrations/tally/config');

export const saveTallyConfig = (
  data: Partial<Omit<TallyConfig, '_id' | 'connectorTokenSet' | 'connectorLastSeenAt'>>,
): Promise<TallyConfig> =>
  fetchAPI('/integrations/tally/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });

export const fetchTallyJobs = (params?: {
  status?:     TallySyncStatus;
  entityType?: TallyEntityType;
  page?:       number;
  limit?:      number;
}): Promise<{ jobs: TallySyncJob[]; total: number; page: number; pages: number }> => {
  const qs = new URLSearchParams();
  if (params?.status)     qs.set('status',     params.status);
  if (params?.entityType) qs.set('entityType', params.entityType);
  if (params?.page)       qs.set('page',       String(params.page));
  if (params?.limit)      qs.set('limit',      String(params.limit));
  return fetchAPI(`/integrations/tally/jobs?${qs}`);
};

export const retryTallyJob = (
  jobId: string,
): Promise<{ message: string }> =>
  fetchAPI(`/integrations/tally/jobs/${jobId}/retry`, { method: 'POST' });

export const fetchTallyStats = (): Promise<Record<TallySyncStatus, number>> =>
  fetchAPI('/integrations/tally/stats');

// ── Modifier Groups ───────────────────────────────────────────────────────────

export const getModifierGroups = (params?: { active?: boolean; search?: string; page?: number; limit?: number }): Promise<{
  groups: ModifierGroup[]; total: number; page: number; pages: number;
}> => {
  const qs = new URLSearchParams();
  if (params?.active !== undefined) qs.set('active', String(params.active));
  if (params?.search) qs.set('search', params.search);
  if (params?.page)  qs.set('page',   String(params.page));
  if (params?.limit) qs.set('limit',  String(params.limit));
  return fetchAPI(`/modifiers?${qs}`);
};

export const getModifierGroup = (id: string): Promise<ModifierGroup> =>
  fetchAPI(`/modifiers/${id}`);

export const createModifierGroup = (data: {
  name: string; description?: string; isRequired?: boolean;
  selectionType?: 'single' | 'multi'; minSelections?: number; maxSelections?: number;
}): Promise<ModifierGroup> =>
  fetchAPI('/modifiers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });

export const updateModifierGroup = (id: string, data: Partial<{
  name: string; description: string; isActive: boolean; isRequired: boolean;
  selectionType: 'single' | 'multi'; minSelections: number; maxSelections: number; displayOrder: number;
}>): Promise<ModifierGroup> =>
  fetchAPI(`/modifiers/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });

export const deleteModifierGroup = (id: string): Promise<{ message: string }> =>
  fetchAPI(`/modifiers/${id}`, { method: 'DELETE' });

export const addModifierOption = (groupId: string, data: {
  name: string; price: number; sku?: string;
}): Promise<ModifierGroup> =>
  fetchAPI(`/modifiers/${groupId}/options`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });

export const updateModifierOption = (groupId: string, optId: string, data: Partial<{
  name: string; price: number; sku: string; isActive: boolean; displayOrder: number;
}>): Promise<ModifierGroup> =>
  fetchAPI(`/modifiers/${groupId}/options/${optId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });

export const deleteModifierOption = (groupId: string, optId: string): Promise<ModifierGroup> =>
  fetchAPI(`/modifiers/${groupId}/options/${optId}`, { method: 'DELETE' });

// Link / unlink a modifier group to a product (server checks the group belongs to this hotel).
export const assignModifierGroupToProduct = (productId: string, modifierGroupId: string): Promise<Product> =>
  fetchAPI(`/products/${productId}/modifier-groups`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ modifierGroupId }) });

export const removeModifierGroupFromProduct = (productId: string, modifierGroupId: string): Promise<Product> =>
  fetchAPI(`/products/${productId}/modifier-groups/${modifierGroupId}`, { method: 'DELETE' });

// ── Campaigns ─────────────────────────────────────────────────────────────────

export type CampaignStatus = 'draft' | 'scheduled' | 'sending' | 'sent' | 'cancelled' | 'failed';
export type CampaignChannel = 'whatsapp' | 'sms';
export type AudienceSegment = 'all' | 'loyalty' | 'frequent' | 'inactive' | 'custom';

export interface Campaign {
  _id:            string;
  name:           string;
  channel:        CampaignChannel;
  status:         CampaignStatus;
  audience:       AudienceSegment;
  messageTemplate: string;
  waTemplateName?: string | null;
  scheduledAt?:   string | null;
  sentAt?:        string | null;
  recipientCount: number;
  sentCount:      number;
  failedCount:    number;
  createdAt:      string;
  updatedAt:      string;
}

export const fetchCampaigns = (params?: { status?: CampaignStatus; page?: number; limit?: number }): Promise<{
  campaigns: Campaign[]; total: number; page: number; pages: number;
}> => {
  const qs = new URLSearchParams();
  if (params?.status) qs.set('status', params.status);
  if (params?.page)   qs.set('page',   String(params.page));
  if (params?.limit)  qs.set('limit',  String(params.limit));
  return fetchAPI(`/campaigns?${qs}`);
};

export const createCampaign = (data: {
  name: string; channel: CampaignChannel; audience: AudienceSegment;
  // Backend field names: messageTemplate (required, any channel), waTemplateName (WhatsApp send).
  messageTemplate: string; waTemplateName?: string; scheduledAt?: string;
}): Promise<Campaign> =>
  fetchAPI('/campaigns', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });

export const updateCampaign = (id: string, data: Partial<Campaign>): Promise<Campaign> =>
  fetchAPI(`/campaigns/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });

export const deleteCampaign = (id: string): Promise<{ message: string }> =>
  fetchAPI(`/campaigns/${id}`, { method: 'DELETE' });

export const sendCampaign = (id: string): Promise<{ status?: string; message: string }> =>
  fetchAPI(`/campaigns/${id}/send`, { method: 'POST' });

export const testSendCampaign = (id: string, phone: string): Promise<{ message: string }> =>
  fetchAPI(`/campaigns/${id}/test-send`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone }) });

export const fetchCampaignMessages = (id: string, params?: { page?: number; limit?: number }): Promise<{
  messages: { _id: string; phone: string; status: string; sentAt?: string; deliveredAt?: string; failedAt?: string }[];
  total: number; page: number; pages: number;
}> => {
  const qs = new URLSearchParams();
  if (params?.page)  qs.set('page',  String(params.page));
  if (params?.limit) qs.set('limit', String(params.limit));
  return fetchAPI(`/campaigns/${id}/messages?${qs}`);
};

export const fetchCampaignAudienceCount = (audience: AudienceSegment): Promise<{ count: number }> =>
  fetchAPI(`/campaigns/audience-count?audience=${audience}`);

// ── Vendor Returns ────────────────────────────────────────────────────────────

export type VendorReturnStatus = 'draft' | 'approved' | 'completed' | 'cancelled';

export interface VendorReturn {
  _id:        string;
  vendorId:   string | { _id: string; name: string };
  grnId?:     string | null;
  status:     VendorReturnStatus;
  items:      { productName: string; quantity: number; unitCost: number; reason: string }[];
  totalValue: number;
  notes?:     string;
  createdAt:  string;
  updatedAt:  string;
}

export const fetchVendorReturns = (params?: {
  vendorId?: string; status?: VendorReturnStatus; from?: string; to?: string; page?: number; limit?: number;
}): Promise<{ returns: VendorReturn[]; total: number; page: number; pages: number }> => {
  const qs = new URLSearchParams();
  if (params?.vendorId) qs.set('vendorId', params.vendorId);
  if (params?.status)   qs.set('status',   params.status);
  if (params?.from)     qs.set('from',     params.from);
  if (params?.to)       qs.set('to',       params.to);
  if (params?.page)     qs.set('page',     String(params.page));
  if (params?.limit)    qs.set('limit',    String(params.limit));
  return fetchAPI(`/vendor-returns?${qs}`);
};

export const createVendorReturn = (data: {
  vendorId: string; grnId?: string; items: { productName: string; quantity: number; unitCost: number; reason: string }[]; notes?: string;
}): Promise<VendorReturn> =>
  fetchAPI('/vendor-returns', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });

export const approveVendorReturn  = (id: string): Promise<VendorReturn> => fetchAPI(`/vendor-returns/${id}/approve`,  { method: 'POST' });
export const completeVendorReturn = (id: string): Promise<VendorReturn> => fetchAPI(`/vendor-returns/${id}/complete`, { method: 'POST' });
export const cancelVendorReturn   = (id: string): Promise<VendorReturn> => fetchAPI(`/vendor-returns/${id}/cancel`,   { method: 'POST' });

// ── Audit Logs ────────────────────────────────────────────────────────────────

export interface AuditLogEntry {
  _id:        string;
  action:     string;
  actorId?:   string;
  actorName?: string;
  actorRole?: string;
  targetType?: string;
  targetId?:  string;
  details?:   Record<string, unknown>;
  ip?:        string;
  createdAt:  string;
}

export const fetchAuditLogs = (params?: {
  action?: string; actorRole?: string; targetType?: string; from?: string; to?: string; page?: number; limit?: number;
}): Promise<{ logs: AuditLogEntry[]; total: number; page: number; pages: number }> => {
  const qs = new URLSearchParams();
  if (params?.action)     qs.set('action',     params.action);
  if (params?.actorRole)  qs.set('actorRole',  params.actorRole);
  if (params?.targetType) qs.set('targetType', params.targetType);
  if (params?.from)       qs.set('from',       params.from);
  if (params?.to)         qs.set('to',         params.to);
  if (params?.page)       qs.set('page',       String(params.page));
  if (params?.limit)      qs.set('limit',      String(params.limit));
  return fetchAPI(`/audit?${qs}`);
};

// ── Branch Admin ──────────────────────────────────────────────────────────────

export type BranchStatus = 'active' | 'suspended' | 'pending';

export interface Branch {
  _id:        string;
  branchCode: string;
  name:       string;
  address?:   string;
  city?:      string;
  phone?:     string;
  timezone?:  string;
  status:     BranchStatus;
  isHQ:       boolean;
  orgLoyaltyEnabled: boolean;
  createdAt:  string;
}

export const fetchBranches = (): Promise<{ branches: Branch[]; total: number; maxBranches: number }> =>
  fetchAPI('/branches');

export const createBranch = (data: {
  name: string; branchCode: string; address?: string; city?: string; phone?: string; adminId?: string;
}): Promise<Branch> =>
  fetchAPI('/branches', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });

export const updateBranch = (id: string, data: Partial<{ name: string; address: string; city: string; phone: string; timezone: string }>): Promise<Branch> =>
  fetchAPI(`/branches/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });

export const deactivateBranch  = (id: string): Promise<{ message: string }> => fetchAPI(`/branches/${id}/deactivate`,  { method: 'POST' });
export const reactivateBranch  = (id: string): Promise<{ message: string }> => fetchAPI(`/branches/${id}/reactivate`,  { method: 'POST' });
export const switchBranchContext = (branchId: string): Promise<{ token: string }> =>
  fetchAPI('/branches/switch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ branchId }) });
export const toggleBranchOrgLoyalty = (id: string, enabled: boolean): Promise<{ message: string }> =>
  fetchAPI(`/branches/${id}/org-loyalty-enabled`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }) });

// Best-effort status update for print jobs.
// Uses raw fetch + silent token refresh so a 401 never triggers session-expired logout.
export const reportPrintJobStatus = async (
  jobId:   string,
  status:  'success' | 'failed',
  error?:  string,
): Promise<void> => {
  try {
    const [base, token] = await Promise.all([getBaseUrl(), getToken()]);
    const doReq = (tok: string | null) =>
      fetch(`${base}/print-jobs/${jobId}/status`, {
        method:  'PATCH',
        headers: {
          'Content-Type':  'application/json',
          ...(tok ? { Authorization: `Bearer ${tok}` } : {}),
        },
        body: JSON.stringify({ status, errorMessage: error }),
      });
    const res = await doReq(token);
    if (res.status === 401) {
      // Silently try one token refresh — never call emitSessionExpired here
      const refreshed = await tryRefreshTokens().catch(() => false);
      if (refreshed) await doReq(await getToken());
    }
  } catch {
    // Best-effort — never blocks the UI or triggers logout
  }
};

// ── SaaS Billing (unauthenticated — expired hotels can still subscribe) ────────

export const subscribeNow = async (hotelId: string): Promise<{ subscriptionId: string; checkoutUrl: string; status: string }> => {
  const base = await getBaseUrl();
  const res = await fetch(`${base}/saas/subscribe-public`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hotelId }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as any).message || 'Subscription failed. Please try again.');
  return data as { subscriptionId: string; checkoutUrl: string; status: string };
};
