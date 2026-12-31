import { apiFetch } from './client';

const SA_BASE = import.meta.env.VITE_API_URL
  ? `${import.meta.env.VITE_API_URL}/superadmin`
  : 'http://localhost:5000/api/superadmin';

interface SAFetchInit extends RequestInit {
  noRedirect?: boolean;
}

export async function saFetch<T>(path: string, init: SAFetchInit = {}): Promise<T> {
  const { noRedirect = false, ...fetchInit } = init;
  const token = localStorage.getItem('sa_token');

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 65_000);

  try {
    const res = await fetch(`${SA_BASE}${path}`, {
      ...fetchInit,
      signal: (fetchInit as any).signal ?? controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(fetchInit.headers as Record<string, string> | undefined),
      },
    });

    if (!res.ok) {
      if (res.status === 401 && token) {
        if (!noRedirect) {
          localStorage.removeItem('sa_token');
          localStorage.removeItem('pos_role');
          window.location.replace('/super-admin/login');
        }
        throw new Error('Session expired');
      }
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(body.message ?? `HTTP ${res.status}`);
    }

    return res.json() as Promise<T>;
  } finally {
    clearTimeout(timeoutId);
  }
}

export interface SALoginResponse {
  success: boolean;
  role:    'superadmin';
  token:   string;
}

export function saLogin(userId: string, password: string): Promise<SALoginResponse> {
  return saFetch<SALoginResponse>('/login', {
    method: 'POST',
    body:   JSON.stringify({ userId, password }),
  });
}

// ── Hotel types ───────────────────────────────────────────────────────────────

export interface Hotel {
  _id:                   string;
  hotelName:             string;
  ownerName:             string;
  phone:                 string;
  email:                 string;
  businessType:          string;
  address:               string;
  city:                  string;
  state:                 string;
  pincode:               string;
  status:                'pending' | 'trial' | 'active' | 'expired' | 'suspended' | 'rejected';
  adminId:               string;
  /** Login ID the owner chose; set only while waiting for approval. */
  requestedAdminId?:     string;
  trialStartDate:        string | null;
  trialEndDate:          string | null;
  approvedAt:            string | null;
  rejectionReason:       string;
  subscriptionType:      'trial' | 'starter' | 'professional' | 'enterprise';
  subscriptionStartDate: string | null;
  subscriptionEndDate:   string | null;
  saNote:                string;
  saNotedAt:             string | null;
  createdAt:             string;
  updatedAt:             string;
  features: {
    // Core flags (v1.0)
    payment:       boolean;
    reservations:  boolean;
    customerChat:  boolean;
    qrOrdering:    boolean;
    expenses:      boolean;
    reports:       boolean;
    tables:        boolean;
    ingredients:   boolean;
    waste:         boolean;
    aggregator:    boolean;
    // Table sessions & customer (v1.1)
    tableSessions:           boolean;
    customerIdentification:  'disabled' | 'name_only' | 'name_mobile';
    customerDatabase:        boolean;
    loyaltyProgram:          boolean;
    birthdayOffers:          boolean;
    whatsappNotifications:   boolean;
    smsNotifications:        boolean;
    digitalReceipts:         boolean;
    customerOrderHistory:    boolean;
    marketingCampaigns:      boolean;
    // Operations (v1.2)
    shift:  boolean;
    kiosk:  boolean;
    ai:     boolean;
    // Modules off by default (Phase 5 · Batch 7, P4-SA-06: switchable from Super Admin)
    supplyChain: boolean;
    tally:       boolean;
    multiBranch: boolean;
  };
}

export interface HotelListResponse {
  hotels: Hotel[];
  total:  number;
  page:   number;
  pages:  number;
}

export function getHotels(params?: {
  status?: string;
  search?: string;
  page?:   number;
}): Promise<HotelListResponse> {
  const q = new URLSearchParams();
  if (params?.status && params.status !== 'all') q.set('status', params.status);
  if (params?.search)  q.set('search', params.search);
  if (params?.page)    q.set('page', String(params.page));
  const qs = q.toString();
  return saFetch<HotelListResponse>(`/hotels${qs ? `?${qs}` : ''}`);
}

export function getHotel(id: string): Promise<Hotel> {
  return saFetch<Hotel>(`/hotels/${id}`);
}

/** What the owner has set up so far (their own Settings, tables, categories and items). */
export interface HotelSetup {
  details: { hotelName: string; phone: string; address: string };
  legal: {
    gstNumber: string; fssaiNumber: string; panNumber: string;
    bankName: string; bankAccountHolder: string; bankAccountLast4: string; bankIfscCode: string;
  };
  features: { tables: boolean; payment: boolean; kiosk: boolean };
  /** `orders` is missing on servers older than the delete option. */
  counts: { tables: number; categories: number; items: number; orders?: number };
}

export function getHotelSetup(id: string): Promise<HotelSetup> {
  return saFetch<HotelSetup>(`/hotels/${id}/setup`);
}

export interface ApprovePayload {
  trialDays?: number;
  features?:  Partial<Hotel['features']>;
}

export interface ApproveResponse {
  message:     string;
  hotel:       Hotel;
  /** password is '' when passwordSetByOwner: the owner chose it on the registration form. */
  credentials: { adminId: string; password: string; kitchenPin: string; passwordSetByOwner?: boolean };
}

export function approveHotel(id: string, payload: ApprovePayload): Promise<ApproveResponse> {
  return saFetch<ApproveResponse>(`/hotels/${id}/approve`, {
    method: 'PUT',
    body:   JSON.stringify(payload),
  });
}

/** The yearly price new hotels subscribe at (same source the billing routes use). */
export function getStandardPrice(): Promise<{ annualPrice: number; source: string }> {
  return saFetch<{ annualPrice: number; source: string }>('/saas/standard-price');
}

/**
 * Set a hotel's custom yearly price through the existing saas-price endpoint.
 * It reuses the hotel's Razorpay plan when the price is unchanged.
 */
export function setHotelSaasPrice(id: string, price: number): Promise<{ message: string; annualPrice: number }> {
  return saFetch<{ message: string; annualPrice: number }>(`/hotels/${id}/saas-price`, {
    method: 'PUT',
    body:   JSON.stringify({ price }),
  });
}

export interface RejectResponse {
  message: string;
  hotel:   Hotel;
}

export function rejectHotel(id: string, reason: string): Promise<RejectResponse> {
  return saFetch<RejectResponse>(`/hotels/${id}/reject`, {
    method: 'PUT',
    body:   JSON.stringify({ reason }),
  });
}

export interface SimpleHotelAction {
  message: string;
  hotel:   Hotel;
}

export interface DashboardSystemHealth {
  mongo:         string;
  redis:         string;
  api:           string;
  memory:        { usedMB: number; totalMB: number; rssMB: number; percentage: number };
  cpu:           { cores: number; usagePercent: number; loadAvg1m: number; loadAvg5m: number; loadAvg15m: number };
  uptimeSeconds:   number;
  loadAvg:         number;
  socketClients?:  number;
  liveOrders?:     number | null;
  activeSessions?: number | null;
}

export interface AppVersionPoint {
  version:    string;
  count:      number;
  percentage: number;
  isLatest:   boolean;
}

export interface DashboardData {
  hotelStats: {
    total:     number;
    pending:   number;
    trial:     number;
    active:    number;
    expired:   number;
    suspended: number;
    rejected:  number;
  };
  devices:        { total: number; online: number };
  todayRevenue:   number;
  monthlyRevenue: number;
  churnRisk:      number;
  openTickets:    number;
  latestRegistrations: {
    _id: string; hotelName: string; ownerName: string;
    phone: string; city: string; state: string;
    status: string; createdAt: string;
  }[];
  pendingRenewals: {
    _id: string; hotelName: string; ownerName: string;
    phone: string; status: string; subscriptionType: string;
    trialEndDate: string | null; subscriptionEndDate: string | null;
  }[];
  systemHealth?: DashboardSystemHealth;
  appVersions?: {
    latestVersion:       string;
    webVersion:          string;
    forceUpdateEnabled:  boolean;
    totalDevices:        number;
    outdatedDeviceCount: number;
    distribution:        AppVersionPoint[];
  };
  generatedAt:   string;
}

// ── System Health ─────────────────────────────────────────────────────────────

export interface HealthData {
  status:        string;
  mongo:         string;
  api:           string;
  totalHotels:   number;
  totalOrders:   number;
  totalDevices:  number;
  onlineDevices: number;
  cpu:           { cores: number; model: string; usagePercent: number; loadAvg1m: number; loadAvg5m: number; loadAvg15m: number } | null;
  disk:          { usedGB: number; totalGB: number; percentage: number } | null;
  serviceInfo:   { version: string; nodeVersion: string; environment: string; apiVersion: string } | null;
  checkedAt:     string;
}

export function getHealth(): Promise<HealthData> {
  return saFetch<HealthData>('/health');
}

// ── Hotel Settings + Note ─────────────────────────────────────────────────────

export interface HotelSettingsPayload {
  hotelName?:   string;
  ownerName?:   string;
  phone?:       string;
  email?:       string;
  address?:     string;
  city?:        string;
  state?:       string;
  pincode?:     string;
  businessType?: string;
}

export function updateHotelSettings(id: string, payload: HotelSettingsPayload): Promise<{ message: string; hotel: Hotel }> {
  return saFetch<{ message: string; hotel: Hotel }>(`/hotels/${id}/settings`, {
    method: 'PUT',
    body:   JSON.stringify(payload),
  });
}

export function updateHotelNote(id: string, note: string): Promise<{ saNote: string; saNotedAt: string | null }> {
  return saFetch<{ saNote: string; saNotedAt: string | null }>(`/hotels/${id}/note`, {
    method: 'PATCH',
    body:   JSON.stringify({ note }),
  });
}

// ── Revenue Analytics ─────────────────────────────────────────────────────────

export interface RevenuePoint {
  date:    string;
  revenue: number;
  orders:  number;
}

export interface RevenueAnalyticsData {
  period:            string;
  points:            RevenuePoint[];
  totalRevenue:      number;
  totalOrders:       number;
  avgOrderBill:      number;
  avgOrdersPerHotel: number;
  activeHotels:      number;
}

export function getRevenueAnalytics(period: '7d' | '30d' | '90d'): Promise<RevenueAnalyticsData> {
  return saFetch<RevenueAnalyticsData>(`/analytics/revenue?period=${period}`);
}

// ── Completed-Order Daily Trends ──────────────────────────────────────────────

export interface CompletedTrendsPoint {
  date:    string; // YYYY-MM-DD (UTC)
  revenue: number;
  orders:  number;
}

export interface CompletedTrendsData {
  points:       CompletedTrendsPoint[];
  totalRevenue: number;
  totalOrders:  number;
}

export function getCompletedTrends(): Promise<CompletedTrendsData> {
  return saFetch<CompletedTrendsData>('/analytics/completed-trends');
}

export function getDashboard(opts?: { noRedirect?: boolean }): Promise<DashboardData> {
  return saFetch<DashboardData>('/dashboard', { noRedirect: opts?.noRedirect });
}

/** Deletes the hotel and all its data for good. `confirmName` must be the hotel's exact name. */
export function deleteHotel(id: string, confirmName: string): Promise<{ message: string }> {
  return saFetch<{ message: string }>(`/hotels/${id}`, { method: 'DELETE', body: JSON.stringify({ confirmName }) });
}

export function suspendHotel(id: string): Promise<SimpleHotelAction> {
  return saFetch<SimpleHotelAction>(`/hotels/${id}/suspend`, { method: 'PUT' });
}

/** New admin password for a hotel that forgot theirs (shown once). */
export function resetHotelPassword(id: string): Promise<{ hotelName: string; adminId: string; password: string }> {
  return saFetch(`/hotels/${id}/reset-password`, { method: 'POST' });
}

export function activateHotel(id: string): Promise<SimpleHotelAction> {
  return saFetch<SimpleHotelAction>(`/hotels/${id}/activate`, { method: 'PUT' });
}

export function extendTrial(id: string, days: number): Promise<SimpleHotelAction> {
  return saFetch<SimpleHotelAction>(`/hotels/${id}/extend-trial`, {
    method: 'PUT',
    body:   JSON.stringify({ days }),
  });
}

export function setTrial(id: string, trialDays: number): Promise<SimpleHotelAction> {
  return saFetch<SimpleHotelAction>(`/hotels/${id}/trial`, {
    method: 'PUT',
    body:   JSON.stringify({ trialDays }),
  });
}

export interface UpdateFeaturesResponse {
  message:  string;
  features: Hotel['features'];
}

export function updateFeatures(id: string, features: Partial<Hotel['features']>): Promise<UpdateFeaturesResponse> {
  return saFetch<UpdateFeaturesResponse>(`/hotels/${id}/features`, {
    method: 'PUT',
    body:   JSON.stringify(features),
  });
}

export function setPlan(
  id:           string,
  plan:         'starter' | 'professional' | 'enterprise',
  durationDays: number,
): Promise<SimpleHotelAction> {
  return saFetch<SimpleHotelAction>(`/hotels/${id}/plan`, {
    method: 'PUT',
    body:   JSON.stringify({ plan, durationDays }),
  });
}

// ── Subscription Revenue ──────────────────────────────────────────────────────

export interface SubscriptionRevenueData {
  mrr:                    number;
  arr:                    number;
  expectedRenewalRevenue: number;
  renewingCount:          number;
  breakdown: { plan: string; count: number; monthlyPrice: number; contribution: number }[];
  recentSubscriptions:    unknown[];
}

export function getSubscriptionRevenue(): Promise<SubscriptionRevenueData> {
  return saFetch<SubscriptionRevenueData>('/dashboard/subscription-revenue');
}

// ── Hotel Growth ──────────────────────────────────────────────────────────────

export interface HotelGrowthPoint {
  _id:      { year: number; month: number; day?: number };
  total:    number;
  approved: number;
  trial:    number;
  active:   number;
}

export interface HotelGrowthData {
  period:        '7d' | '30d' | '12m';
  data:          HotelGrowthPoint[];
  totalInPeriod: number;
}

export function getHotelGrowth(period: '7d' | '30d' | '12m'): Promise<HotelGrowthData> {
  return saFetch<HotelGrowthData>(`/dashboard/hotel-growth?period=${period}`);
}

// ── Top Hotels ────────────────────────────────────────────────────────────────

export interface TopHotel {
  hotelId:     string;
  hotelName:   string;
  city:        string;
  plan:        string;
  value?:      number;
  lastSeen?:   string;
  deviceCount?: number;
}

export interface TopHotelsData {
  by:     'revenue' | 'orders' | 'activity';
  period: 'today' | 'week' | 'month';
  hotels: TopHotel[];
}

export function getTopHotels(
  by:     'revenue' | 'orders' | 'activity',
  period: 'today' | 'week' | 'month',
): Promise<TopHotelsData> {
  return saFetch<TopHotelsData>(`/dashboard/top-hotels?by=${by}&period=${period}&limit=10`);
}

// ── Failed Payments ───────────────────────────────────────────────────────────

export interface FailedPaymentsData {
  pending: number;
  failed:  number;
  overdue: number;
  total:   number;
  recent:  { _id: string; status: string; updatedAt: string }[];
}

export function getFailedPayments(): Promise<FailedPaymentsData> {
  return saFetch<FailedPaymentsData>('/dashboard/failed-payments');
}

// ── Device Licensing ──────────────────────────────────────────────────────────

export interface DeviceLicensingByPlan {
  plan:            string;
  allowedPerHotel: number;
  hotelCount:      number;
  totalAllowed:    number;
  activeDevices:   number;
}

export interface DeviceLicensingData {
  total:   number;
  active:  number;
  blocked: number;
  byPlan:  DeviceLicensingByPlan[];
}

export function getDeviceLicensing(): Promise<DeviceLicensingData> {
  return saFetch<DeviceLicensingData>('/dashboard/device-licensing');
}

// ── Notifications ─────────────────────────────────────────────────────────────

export interface SANotification {
  _id:          string;
  title:        string;
  message:      string;
  type:         'info' | 'warning' | 'maintenance' | 'update' | 'success';
  targetHotels: string[];
  createdBy:    string;
  expiresAt:    string | null;
  isActive:     boolean;
  createdAt:    string;
  updatedAt:    string;
}

export interface CreateNotificationPayload {
  title:          string;
  message:        string;
  type?:          SANotification['type'];
  targetHotels?:  string[];
  expiresInDays?: number;
}

export interface CreateNotificationResponse {
  message:      string;
  notification: SANotification;
}

export function getNotifications(opts?: { noRedirect?: boolean }): Promise<SANotification[]> {
  return saFetch<SANotification[]>('/notifications', { noRedirect: opts?.noRedirect });
}

export function createNotification(payload: CreateNotificationPayload): Promise<CreateNotificationResponse> {
  return saFetch<CreateNotificationResponse>('/notifications', {
    method: 'POST',
    body:   JSON.stringify(payload),
  });
}

export function deleteNotification(id: string): Promise<{ message: string }> {
  return saFetch<{ message: string }>(`/notifications/${id}`, { method: 'DELETE' });
}

// ── Remote Config ─────────────────────────────────────────────────────────────

export interface RemoteConfig {
  _id:                  string;
  maintenanceMode:      boolean;
  maintenanceMessage:   string;
  minimumAppVersion:    string;
  minimumAppVersionIos: string;
  forceUpdate:          boolean;
  forceUpdateMessage:   string;
  trialDays:            number;
  paymentEnabled:       boolean;
  broadcastMessage:     string;
  broadcastMessageType: 'info' | 'warning' | 'success';
  createdAt:            string;
  updatedAt:            string;
}

export interface RemoteConfigPatch {
  maintenanceMode?:      boolean;
  maintenanceMessage?:   string;
  minimumAppVersion?:    string;
  minimumAppVersionIos?: string;
  forceUpdate?:          boolean;
  forceUpdateMessage?:   string;
  trialDays?:            number;
  paymentEnabled?:       boolean;
  broadcastMessage?:     string;
  broadcastMessageType?: 'info' | 'warning' | 'success';
}

export interface UpdateRemoteConfigResponse {
  message: string;
  config:  RemoteConfig;
}

export function getRemoteConfig(): Promise<RemoteConfig> {
  return saFetch<RemoteConfig>('/remote-config');
}

export function updateRemoteConfig(patch: RemoteConfigPatch): Promise<UpdateRemoteConfigResponse> {
  return saFetch<UpdateRemoteConfigResponse>('/remote-config', {
    method: 'PUT',
    body:   JSON.stringify(patch),
  });
}

// Re-export apiFetch for non-SA paths that need the standard client
export { apiFetch };
